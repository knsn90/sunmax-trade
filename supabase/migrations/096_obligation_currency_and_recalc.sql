-- Migration 096: Ödeme yükümlülükleri — doğru para birimi ve değişince yeniden hesap
-- ─────────────────────────────────────────────────────────────────────────────
-- Değerlendirme raporu B / Ticari finansman maddesi:
--   • Avans ve kesin yükümlülükler dosyanın genel `currency` alanıyla yazılıyordu.
--     Müşteri tarafı satış para birimi (sale_currency), tedarikçi tarafı alış
--     para birimi (purchase_currency) ile yazılmalı (ör. EUR satış / USD alış).
--   • Yükümlülükler yalnızca bir kez oluşuyordu: fiyat, tonaj, avans oranı ya da
--     teslim miktarı sonradan değişince güncellenmiyordu.
--
-- Kapsam (kullanıcı kararı, 2026-11-30): YALNIZ İLERİYE DÖNÜK. Mevcut kayıtlar
-- bu migration ile değiştirilmez. Bir kayıt ancak dosyasında ilgili bir alan
-- değiştiğinde ve henüz ödeme eşlenmemişse (paid_amount = 0) yeniden hesaplanır.
-- Ödeme eşlenmiş yükümlülüğe hiçbir durumda dokunulmaz.
--
-- Değişmeyen kurallar (089/090): partili ana dosyada yükümlülük yok; avans
-- yalnızca 'sale' durumunda ilk kez oluşur; kesin yükümlülük teslim miktarıyla.

-- Metin para birimini enum'a güvenle çevirir; geçersiz/boş ise yedeği döner
-- (dosya kaydını hatalı bir değer yüzünden engellemesin diye).
CREATE OR REPLACE FUNCTION fn_currency_or(p_value text, p_fallback currency_code)
RETURNS currency_code
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_value IS NOT NULL
     AND p_value IN (SELECT enumlabel FROM pg_enum WHERE enumtypid = 'currency_code'::regtype)
    THEN p_value::currency_code
    ELSE COALESCE(p_fallback, 'USD'::currency_code)
  END;
$$;

-- ── Avans ────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_create_advance_obligations()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_advance_sale     numeric(18,4);
  v_advance_purchase numeric(18,4);
  v_sale_ccy         currency_code;
  v_purchase_ccy     currency_code;
BEGIN
  IF NEW.status = 'cancelled'
  OR NEW.advance_rate IS NULL OR NEW.advance_rate = 0
  OR NEW.selling_price IS NULL OR NEW.purchase_price IS NULL
  OR COALESCE(NEW.tonnage_mt, 0) = 0 OR NEW.supplier_id IS NULL
  THEN RETURN NEW; END IF;

  -- Partili ana dosya: yükümlülükler partilerde
  IF EXISTS (SELECT 1 FROM trade_files b WHERE b.parent_file_id = NEW.id AND b.deleted_at IS NULL) THEN
    RETURN NEW;
  END IF;

  v_advance_sale     := ROUND(NEW.selling_price  * NEW.tonnage_mt * NEW.advance_rate / 100, 4);
  v_advance_purchase := ROUND(NEW.purchase_price * NEW.tonnage_mt * NEW.advance_rate / 100, 4);
  v_sale_ccy         := fn_currency_or(NEW.sale_currency, NEW.currency);
  v_purchase_ccy     := fn_currency_or(NEW.purchase_currency, NEW.currency);

  IF EXISTS (SELECT 1 FROM trade_obligations WHERE trade_file_id = NEW.id AND type = 'advance') THEN
    -- Var olan avans: yalnız hesaba giren bir alan değiştiyse ve ödenmemişse güncelle
    IF (OLD.selling_price, OLD.purchase_price, OLD.tonnage_mt, OLD.advance_rate,
        OLD.currency, OLD.sale_currency, OLD.purchase_currency, OLD.customer_id, OLD.supplier_id)
       IS NOT DISTINCT FROM
       (NEW.selling_price, NEW.purchase_price, NEW.tonnage_mt, NEW.advance_rate,
        NEW.currency, NEW.sale_currency, NEW.purchase_currency, NEW.customer_id, NEW.supplier_id)
    THEN RETURN NEW; END IF;

    UPDATE trade_obligations
       SET amount = v_advance_sale, currency = v_sale_ccy, customer_id = NEW.customer_id
     WHERE trade_file_id = NEW.id AND party = 'customer' AND type = 'advance' AND paid_amount = 0;
    UPDATE trade_obligations
       SET amount = v_advance_purchase, currency = v_purchase_ccy, supplier_id = NEW.supplier_id
     WHERE trade_file_id = NEW.id AND party = 'supplier' AND type = 'advance' AND paid_amount = 0;
    RETURN NEW;
  END IF;

  -- İlk oluşturma yalnız Satış durumunda (değişmeyen kural)
  IF NEW.status <> 'sale' THEN RETURN NEW; END IF;

  INSERT INTO trade_obligations
    (trade_file_id, party, customer_id, type, amount, currency, created_by, tenant_id)
  VALUES
    (NEW.id, 'customer', NEW.customer_id, 'advance', v_advance_sale, v_sale_ccy, auth.uid(), NEW.tenant_id)
  ON CONFLICT (trade_file_id, party, type) DO NOTHING;

  INSERT INTO trade_obligations
    (trade_file_id, party, supplier_id, type, amount, currency, created_by, tenant_id)
  VALUES
    (NEW.id, 'supplier', NEW.supplier_id, 'advance', v_advance_purchase, v_purchase_ccy, auth.uid(), NEW.tenant_id)
  ON CONFLICT (trade_file_id, party, type) DO NOTHING;

  RETURN NEW;
END;
$$;

-- ── Kesin (bakiye) ───────────────────────────────────────────────────────────
-- Avans tetikleyicisinden SONRA çalışır (ad sırası: trg_create_advance… < trg_create_final…),
-- bu yüzden aynı güncellemede değişen avansı okur.
CREATE OR REPLACE FUNCTION fn_create_final_obligations()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_sale_total     numeric(18,4);
  v_purchase_total numeric(18,4);
  v_adv_customer   numeric(18,4) := 0;
  v_adv_supplier   numeric(18,4) := 0;
  v_final_customer numeric(18,4);
  v_final_supplier numeric(18,4);
  v_first_delivery boolean;
BEGIN
  IF NEW.status = 'cancelled'
  OR NEW.delivered_admt IS NULL OR NEW.delivered_admt = 0
  OR NEW.selling_price IS NULL OR NEW.purchase_price IS NULL
  THEN RETURN NEW; END IF;

  v_first_delivery := OLD.delivered_admt IS NULL OR OLD.delivered_admt = 0;

  -- Teslim zaten girilmişse: yalnız hesaba giren bir alan değiştiyse yeniden hesapla
  IF NOT v_first_delivery
     AND (OLD.delivered_admt, OLD.selling_price, OLD.purchase_price, OLD.tonnage_mt, OLD.advance_rate,
          OLD.currency, OLD.sale_currency, OLD.purchase_currency, OLD.customer_id, OLD.supplier_id)
         IS NOT DISTINCT FROM
         (NEW.delivered_admt, NEW.selling_price, NEW.purchase_price, NEW.tonnage_mt, NEW.advance_rate,
          NEW.currency, NEW.sale_currency, NEW.purchase_currency, NEW.customer_id, NEW.supplier_id)
  THEN RETURN NEW; END IF;

  -- Partili ana dosya: yükümlülükler partilerde
  IF EXISTS (SELECT 1 FROM trade_files b WHERE b.parent_file_id = NEW.id AND b.deleted_at IS NULL) THEN
    RETURN NEW;
  END IF;

  v_sale_total     := ROUND(NEW.selling_price  * NEW.delivered_admt, 4);
  v_purchase_total := ROUND(NEW.purchase_price * NEW.delivered_admt, 4);

  SELECT COALESCE(amount, 0) INTO v_adv_customer FROM trade_obligations
   WHERE trade_file_id = NEW.id AND party = 'customer' AND type = 'advance';
  SELECT COALESCE(amount, 0) INTO v_adv_supplier FROM trade_obligations
   WHERE trade_file_id = NEW.id AND party = 'supplier' AND type = 'advance';

  v_final_customer := GREATEST(v_sale_total     - COALESCE(v_adv_customer, 0), 0);
  v_final_supplier := GREATEST(v_purchase_total - COALESCE(v_adv_supplier, 0), 0);

  IF v_final_customer > 0 THEN
    INSERT INTO trade_obligations
      (trade_file_id, party, customer_id, type, amount, currency, created_by, tenant_id)
    VALUES
      (NEW.id, 'customer', NEW.customer_id, 'final', v_final_customer,
       fn_currency_or(NEW.sale_currency, NEW.currency), auth.uid(), NEW.tenant_id)
    ON CONFLICT (trade_file_id, party, type)
      DO UPDATE SET amount = EXCLUDED.amount, currency = EXCLUDED.currency, customer_id = EXCLUDED.customer_id
      WHERE trade_obligations.paid_amount = 0;
  END IF;

  IF v_final_supplier > 0 THEN
    INSERT INTO trade_obligations
      (trade_file_id, party, supplier_id, type, amount, currency, created_by, tenant_id)
    VALUES
      (NEW.id, 'supplier', NEW.supplier_id, 'final', v_final_supplier,
       fn_currency_or(NEW.purchase_currency, NEW.currency), auth.uid(), NEW.tenant_id)
    ON CONFLICT (trade_file_id, party, type)
      DO UPDATE SET amount = EXCLUDED.amount, currency = EXCLUDED.currency, supplier_id = EXCLUDED.supplier_id
      WHERE trade_obligations.paid_amount = 0;
  END IF;

  RETURN NEW;
END;
$$;
