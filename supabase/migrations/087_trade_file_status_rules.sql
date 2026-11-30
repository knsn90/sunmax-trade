-- Migration 087: Sipariş dosyası durum geçişlerini veritabanında zorunlu kıl
-- ─────────────────────────────────────────────────────────────────────────────
-- 003_allow_reverse_status.sql fonksiyonun sonunda koşulsuz RETURN NEW yaptığı için
-- her geçişe izin veriliyordu (iptal edilmiş dosya bile "tamamlandı"ya çekilebiliyordu).
--
-- İzin verilen geçişler (audit_logs'taki gerçek kullanım + uygulama akışı):
--   request   → sale, cancelled
--   sale      → delivery, completed (partili ana dosya), request (geri al), cancelled
--   delivery  → completed, sale (geri al), cancelled
--   completed → delivery (geri al — eksik belge tamamlama)
--   cancelled → request (yeniden aç)
-- Geriye dönüşler tek adım; iki adım geri (ör. completed → request) önce ara duruma alınmalı.
-- Bu listenin aynısı istemcide src/lib/tradeFileStatus.ts içinde tutulur.

CREATE OR REPLACE FUNCTION validate_trade_file_status()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status IS NULL OR OLD.status = NEW.status THEN RETURN NEW; END IF;

  IF (OLD.status = 'request'   AND NEW.status IN ('sale', 'cancelled'))
  OR (OLD.status = 'sale'      AND NEW.status IN ('delivery', 'completed', 'request', 'cancelled'))
  OR (OLD.status = 'delivery'  AND NEW.status IN ('completed', 'sale', 'cancelled'))
  OR (OLD.status = 'completed' AND NEW.status = 'delivery')
  OR (OLD.status = 'cancelled' AND NEW.status = 'request')
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Geçersiz durum geçişi: % → %', OLD.status, NEW.status
    USING ERRCODE = 'check_violation',
          HINT = 'Geri alma tek adımda yapılır; iptal edilen dosya yalnızca Talep olarak yeniden açılabilir.';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER validate_status_transition
  BEFORE UPDATE ON trade_files
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION validate_trade_file_status();
