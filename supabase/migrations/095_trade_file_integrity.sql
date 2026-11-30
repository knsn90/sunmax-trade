-- Migration 095: Sipariş dosyası veri bütünlüğü
-- ─────────────────────────────────────────────────────────────────────────────
-- Değerlendirme raporu C bölümünün açık kalan maddeleri:
--   1. Kalıcı silme belgeleri de siliyordu (proforma / fatura / ambalaj listesi CASCADE)
--   2. Çok adımlı işlemler (tedarikçi senkronu, belge seçimli silme) arada yarım kalabiliyordu
--   3. Eksik kısıtlar: kendi üst dosyası, aynı partide tekrarlanan parti no, ETD > ETA
--
-- Canlı veride bu kısıtları ihlal eden kayıt yok (kontrol edildi); kısıtlar
-- doğrudan doğrulanarak eklenir. SUNPLUS / Esenkim ayrımı yok — iki profil için de geçerli.

-- ── 1. Belgeler dosya kalıcı silinince silinmesin, "Eşlenmedi" olarak kalsın ──
-- transactions zaten ON DELETE SET NULL (061). Belge tabloları da aynı davranışa geçer.
DO $$ BEGIN
  ALTER TABLE proformas DROP CONSTRAINT IF EXISTS proformas_trade_file_id_fkey;
  ALTER TABLE proformas ADD CONSTRAINT proformas_trade_file_id_fkey
    FOREIGN KEY (trade_file_id) REFERENCES trade_files(id) ON DELETE SET NULL;

  ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_trade_file_id_fkey;
  ALTER TABLE invoices ADD CONSTRAINT invoices_trade_file_id_fkey
    FOREIGN KEY (trade_file_id) REFERENCES trade_files(id) ON DELETE SET NULL;

  ALTER TABLE packing_lists DROP CONSTRAINT IF EXISTS packing_lists_trade_file_id_fkey;
  ALTER TABLE packing_lists ADD CONSTRAINT packing_lists_trade_file_id_fkey
    FOREIGN KEY (trade_file_id) REFERENCES trade_files(id) ON DELETE SET NULL;
END $$;

-- Kalıcı silmeden önce çöpte olmayan belge ve işlemleri "Eşlenmedi" işaretle
-- (deleteWithChoice'ın "belgeleri koru" seçeneğiyle aynı sonuç). Çöpteki belgelere
-- dokunulmaz; bağlantıları SET NULL ile kopar, çöp kutusunda kalırlar.
CREATE OR REPLACE FUNCTION fn_orphan_documents_before_file_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  UPDATE invoices      SET is_orphaned = true WHERE trade_file_id = OLD.id AND deleted_at IS NULL;
  UPDATE proformas     SET is_orphaned = true WHERE trade_file_id = OLD.id AND deleted_at IS NULL;
  UPDATE packing_lists SET is_orphaned = true WHERE trade_file_id = OLD.id AND deleted_at IS NULL;
  UPDATE transactions  SET is_orphaned = true WHERE trade_file_id = OLD.id AND deleted_at IS NULL;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER trg_orphan_documents_before_file_delete
  BEFORE DELETE ON trade_files
  FOR EACH ROW EXECUTE FUNCTION fn_orphan_documents_before_file_delete();

-- ── 3. Eksik kısıtlar ─────────────────────────────────────────────────────────
DO $$ BEGIN
  ALTER TABLE trade_files ADD CONSTRAINT trade_files_not_own_parent_check
    CHECK (parent_file_id IS NULL OR parent_file_id <> id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE trade_files ADD CONSTRAINT trade_files_etd_before_eta_check
    CHECK (etd IS NULL OR eta IS NULL OR etd <= eta);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Aynı ana dosyada aynı parti no iki canlı partide olamaz. Çöpteki partiler hariç:
-- silinen P2'nin yerine yeni P2 açılabilsin.
CREATE UNIQUE INDEX IF NOT EXISTS trade_files_parent_batch_no_uniq
  ON trade_files (parent_file_id, batch_no)
  WHERE parent_file_id IS NOT NULL AND batch_no IS NOT NULL AND deleted_at IS NULL;

-- ── 2. Tek işlemde çalışan RPC'ler ────────────────────────────────────────────
-- SECURITY INVOKER: çağıranın RLS politikaları aynen geçerli kalır. Bir adım
-- hata verirse tüm fonksiyon geri alınır (PostgREST her RPC'yi tek işlemde çalıştırır).

-- Tedarikçi listesini değiştir (önce sil, sonra ekle — artık bölünmez)
CREATE OR REPLACE FUNCTION sync_trade_file_suppliers(p_trade_file_id uuid, p_rows jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  DELETE FROM trade_file_suppliers WHERE trade_file_id = p_trade_file_id;

  INSERT INTO trade_file_suppliers
    (trade_file_id, supplier_id, position, quantity_mt, purchase_price, currency, fx_rate, freight_cost, notes)
  SELECT
    p_trade_file_id,
    (r->>'supplier_id')::uuid,
    ord::smallint,
    (r->>'quantity_mt')::numeric,
    (r->>'purchase_price')::numeric,
    COALESCE(r->>'currency', 'USD')::currency_code,
    CASE WHEN COALESCE(r->>'currency', 'USD') = 'USD' THEN 1
         ELSE COALESCE((r->>'fx_rate')::numeric, 1) END,
    COALESCE((r->>'freight_cost')::numeric, 0),
    COALESCE(r->>'notes', '')
  FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) WITH ORDINALITY AS t(r, ord);
END;
$$;

-- Dosyayı çöp kutusuna at; belgeler ya dosyayla birlikte çöpe gider ya da
-- "Eşlenmedi" olarak bağımsız kalır (deleteWithChoice'ın tek işlem hâli)
CREATE OR REPLACE FUNCTION delete_trade_file_with_choice(p_id uuid, p_keep_documents boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
BEGIN
  IF p_keep_documents THEN
    UPDATE invoices      SET is_orphaned = true, trade_file_id = NULL WHERE trade_file_id = p_id;
    UPDATE proformas     SET is_orphaned = true, trade_file_id = NULL WHERE trade_file_id = p_id;
    UPDATE packing_lists SET is_orphaned = true, trade_file_id = NULL WHERE trade_file_id = p_id;
    UPDATE transactions  SET is_orphaned = true WHERE trade_file_id = p_id;
  ELSE
    UPDATE invoices      SET deleted_at = v_now WHERE trade_file_id = p_id;
    UPDATE proformas     SET deleted_at = v_now WHERE trade_file_id = p_id;
    UPDATE packing_lists SET deleted_at = v_now WHERE trade_file_id = p_id;
    UPDATE transactions  SET deleted_at = v_now WHERE trade_file_id = p_id;
  END IF;

  UPDATE trade_files SET deleted_at = v_now WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dosya bulunamadı veya silme yetkiniz yok' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION sync_trade_file_suppliers(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION delete_trade_file_with_choice(uuid, boolean) TO authenticated;
