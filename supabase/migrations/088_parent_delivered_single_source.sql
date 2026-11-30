-- Migration 088: Ana dosyanın teslim miktarı (delivered_admt) tek kaynaktan
-- ─────────────────────────────────────────────────────────────────────────────
-- Önceden iki farklı formül vardı:
--   • 045 trigger'ı: yalnızca 'completed' partilerin tonnage_mt toplamı
--   • İstemci (tradeFileService.changeStatus / updateOrderInfo): iptal edilmemiş
--     partilerin delivered_admt'si (yoksa tonnage_mt) toplamı
-- İstemci sonradan yazdığı için çoğu zaman o kazanıyordu; ama partiye teslimat
-- girildiğinde (convertToDelivery) istemci yeniden hesaplamadığı için 045 kazanıyor
-- ve ana dosya 0 görünüyordu (ör. PB-14, ASJ-05).
--
-- Yeni kural (uygulamanın detay sayfasındaki kuralla aynı):
--   ana dosya delivered_admt = Σ (silinmemiş, iptal edilmemiş partiler)
--                                 delivered_admt > 0 ise delivered_admt, değilse tonnage_mt
--   Toplam 0 ise NULL. Hiç canlı (silinmemiş) partisi yoksa ana dosyaya DOKUNULMAZ
--   (partileri silinen dosya kendi tekil teslim değerini korur).
-- Hesap artık yalnızca veritabanında yapılır; istemci bu alanı ana dosya için yazmaz.

CREATE OR REPLACE FUNCTION fn_recalc_parent_delivered(p_parent uuid)
RETURNS void AS $$
DECLARE
  v_live  integer;
  v_total numeric;
BEGIN
  IF p_parent IS NULL THEN RETURN; END IF;

  SELECT COUNT(*),
         COALESCE(SUM(CASE WHEN b.status <> 'cancelled'
                           THEN CASE WHEN b.delivered_admt > 0 THEN b.delivered_admt
                                     ELSE COALESCE(b.tonnage_mt, 0) END
                           ELSE 0 END), 0)
    INTO v_live, v_total
    FROM trade_files b
   WHERE b.parent_file_id = p_parent
     AND b.deleted_at IS NULL;

  IF v_live = 0 THEN RETURN; END IF;

  UPDATE trade_files
     SET delivered_admt = NULLIF(v_total, 0)
   WHERE id = p_parent
     AND delivered_admt IS DISTINCT FROM NULLIF(v_total, 0);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION fn_update_parent_delivered_admt()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.parent_file_id IS NOT NULL THEN
    PERFORM fn_recalc_parent_delivered(OLD.parent_file_id);
  END IF;

  IF TG_OP = 'INSERT'
  OR (TG_OP = 'UPDATE' AND NEW.parent_file_id IS DISTINCT FROM OLD.parent_file_id) THEN
    PERFORM fn_recalc_parent_delivered(NEW.parent_file_id);
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE TRIGGER trg_update_parent_delivered_admt
  AFTER INSERT OR DELETE OR UPDATE OF status, delivered_admt, tonnage_mt, deleted_at, parent_file_id
  ON trade_files
  FOR EACH ROW
  EXECUTE FUNCTION fn_update_parent_delivered_admt();

-- Mevcut veriler için toplu düzeltme YAPILMIYOR; ama trigger, ilgili partilerden birinde
-- sonraki değişiklikte değeri zaten düzeltecek. 2026-11-30 itibarıyla farklı olan 2 ana dosya:
--   PB-14 26-09 UPM EUCA (0 → 95.554), ASJ-05 26-09 UPM EUCA (0 → 14.036)
-- DİKKAT: ana dosyada delivered_admt'nin 0/NULL'dan dolu değere geçmesi
-- fn_create_final_obligations'ı tetikler (Muhasebe → yükümlülükler). Bu iki dosyanın
-- partilerinde kesin yükümlülük zaten var → ana dosyada da oluşursa mükerrer görünür.
-- Bu, eski istemci kuralında da olan bir davranıştır (bkz. diğer 4 partili ana dosya).
-- Yeni parti eklendiği anda (INSERT) da ana dosya toplamına dahil olur.
-- Hemen düzeltmek için (yükümlülük etkisini kabul ettikten sonra):
--   SELECT fn_recalc_parent_delivered(id) FROM trade_files
--    WHERE file_no IN ('PB-14 26-09 UPM EUCA', 'ASJ-05 26-09 UPM EUCA');
