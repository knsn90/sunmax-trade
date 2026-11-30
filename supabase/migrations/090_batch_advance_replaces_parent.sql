-- Migration 090: Partide avans oluşunca ana dosyadaki avans kaldırılır
-- ─────────────────────────────────────────────────────────────────────────────
-- 089 ile partili ana dosyada yeni yükümlülük oluşmuyor; ama avans, satışa çevirme
-- anında (henüz parti yokken) ana dosyada oluşuyor ve dosya sonradan partilere
-- bölündüğünde partilerde de oluşup mükerrer kalıyordu.
--
-- Kural: bir partide avans yükümlülüğü OLUŞTUĞUNDA, ana dosyadaki aynı taraf
-- (customer / supplier) avansı silinir — yalnızca şu şartların hepsi sağlanırsa:
--   • ödenmemiş (paid_amount = 0) ve ödeme eşleştirmesi yok (payment_allocations)
--   • 2026-11-30 veya sonrasında oluşmuş (kullanıcı kararı: mevcut kayıtlara dokunma)
-- Ödenmiş ana dosya avansı korunur (para hareketi kaybolmasın).

CREATE OR REPLACE FUNCTION fn_remove_parent_advance_on_batch()
RETURNS trigger AS $$
DECLARE
  v_parent uuid;
BEGIN
  IF NEW.type <> 'advance' THEN RETURN NULL; END IF;

  SELECT parent_file_id INTO v_parent FROM public.trade_files WHERE id = NEW.trade_file_id;
  IF v_parent IS NULL THEN RETURN NULL; END IF;

  DELETE FROM public.trade_obligations o
   WHERE o.trade_file_id = v_parent
     AND o.type  = 'advance'
     AND o.party = NEW.party
     AND COALESCE(o.paid_amount, 0) = 0
     AND o.created_at >= '2026-11-30 00:00:00+00'
     AND NOT EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.obligation_id = o.id);

  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE TRIGGER trg_remove_parent_advance_on_batch
  AFTER INSERT ON trade_obligations
  FOR EACH ROW
  EXECUTE FUNCTION fn_remove_parent_advance_on_batch();
