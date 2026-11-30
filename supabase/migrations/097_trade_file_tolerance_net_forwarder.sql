-- Migration 097: Sipariş dosyası — miktar toleransı, net ağırlık, forwarder
-- ─────────────────────────────────────────────────────────────────────────────
-- Değerlendirme raporu "eksik ticari alanlar" maddesi.
--   • quantity_tolerance_pct: sözleşmedeki ± miktar toleransı (ör. %5 → sipariş ±%5)
--   • net_weight_kg: dosya düzeyinde net ağırlık (brüt zaten var: gross_weight_kg)
--   • forwarder_name: nakliye organizatörü / forwarder (taşıyıcı hattan ayrı)
--
-- SUNPLUS KORUMA: yalnızca nullable kolon + boş değerlere izin veren kısıt eklenir.
-- Mevcut hiçbir kolon, trigger, fonksiyon veya politika değişmez; belgeler etkilenmez.
-- Canlı veride bu kolonlar yeni olduğu için kısıtları ihlal eden kayıt olamaz.

ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS quantity_tolerance_pct numeric(5,2);
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS net_weight_kg          numeric(14,3);
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS forwarder_name         text;

COMMENT ON COLUMN trade_files.quantity_tolerance_pct IS 'Sözleşme miktar toleransı (±%), örn. 5 = sipariş miktarı ±%5';
COMMENT ON COLUMN trade_files.net_weight_kg          IS 'Dosya düzeyinde net ağırlık (kg)';
COMMENT ON COLUMN trade_files.forwarder_name         IS 'Forwarder / nakliye organizatörü';

DO $$ BEGIN
  ALTER TABLE trade_files ADD CONSTRAINT trade_files_tolerance_pct_check
    CHECK (quantity_tolerance_pct IS NULL OR (quantity_tolerance_pct >= 0 AND quantity_tolerance_pct <= 50));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE trade_files ADD CONSTRAINT trade_files_net_weight_check
    CHECK (net_weight_kg IS NULL OR net_weight_kg >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Net, brütten büyük olamaz (ikisi de girilmişse)
DO $$ BEGIN
  ALTER TABLE trade_files ADD CONSTRAINT trade_files_net_le_gross_check
    CHECK (net_weight_kg IS NULL OR gross_weight_kg IS NULL OR gross_weight_kg = 0 OR net_weight_kg <= gross_weight_kg);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
