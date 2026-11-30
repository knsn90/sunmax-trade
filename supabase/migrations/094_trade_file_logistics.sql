-- Migration 094: Sipariş dosyası lojistik takibi — akreditif, belge/gümrük, demuraj
-- ─────────────────────────────────────────────────────────────────────────────
-- Değerlendirme raporunun orta öncelikli lojistik maddeleri.
--
-- SUNPLUS KORUMA: yalnızca nullable kolon eklenir. Mevcut hiçbir kolon, trigger,
-- fonksiyon veya politika değişmez; boş bırakılan alanlar belgeleri etkilemez.
--
-- Konteynerler için AYRI tablo açılmadı: konteyner/araç satırları zaten
-- transport_plates tablosunda (Esenkim: plate_no = konteyner no, mühür, tip,
-- ağırlıklar) ve ihracat belgeleri oradan basılıyor. Çift kayıt olmaması için
-- takip tarihleri o tabloya eklendi.

-- ── Akreditif (L/C) ──────────────────────────────────────────────────────────
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS lc_number               text;
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS lc_issuing_bank         text;
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS lc_amount               numeric(18,2);
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS lc_expiry_date          date;
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS lc_latest_shipment_date date;

-- ── Belge ve gümrük ──────────────────────────────────────────────────────────
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS origin_cert_no           text;  -- menşe şahadetnamesi
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS origin_cert_date         date;
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS inspection_company       text;  -- gözetim (SGS, Bureau Veritas…)
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS inspection_cert_no       text;
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS customs_declaration_no   text;  -- gümrük beyannamesi
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS customs_declaration_date date;
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS notify_party             text;

-- ── Demuraj / serbest süre ───────────────────────────────────────────────────
-- free_days: hattın verdiği serbest gün; demurrage_rate: konteyner başına günlük ücret (USD)
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS free_days      integer;
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS demurrage_rate numeric(12,2);

DO $$ BEGIN
  ALTER TABLE trade_files ADD CONSTRAINT trade_files_free_days_check CHECK (free_days IS NULL OR free_days >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE trade_files ADD CONSTRAINT trade_files_demurrage_rate_check CHECK (demurrage_rate IS NULL OR demurrage_rate >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Konteyner bazında takip tarihleri ────────────────────────────────────────
-- discharge_date: varış limanında gemiden indirildiği gün (boşsa dosyanın varış tarihi)
-- empty_return_date: boş konteynerin hatta iade edildiği gün (demuraj sayacı durur)
ALTER TABLE transport_plates ADD COLUMN IF NOT EXISTS discharge_date    date;
ALTER TABLE transport_plates ADD COLUMN IF NOT EXISTS empty_return_date date;
