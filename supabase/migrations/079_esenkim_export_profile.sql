-- ─── Esenkim ihracat profili: konteyner bazlı sevkiyat alanları ───────────────
--
-- Plan: docs/plans/2026-11-20-esenkim-ihracat-belge-entegrasyonu.md (Faz 1)
--
-- SUNPLUS KORUMA: Bu migration yalnızca YENİ ve NULLABLE kolonlar ekler.
--  - company_settings.doc_profile varsayılanı 'standard' → SUNPLUS bugünkü davranışta kalır.
--  - Hiçbir mevcut kolon, trigger, policy veya fonksiyon değiştirilmez.
--  - Yalnızca Esenkim tenant'ının doc_profile değeri 'export_container' yapılır.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1) Firma belge profili
ALTER TABLE company_settings
  ADD COLUMN IF NOT EXISTS doc_profile TEXT NOT NULL DEFAULT 'standard'
    CHECK (doc_profile IN ('standard', 'export_container'));

COMMENT ON COLUMN company_settings.doc_profile IS
  'Belge/ekran profili: standard (SUNPLUS: tır/vagon, ADMT) | export_container (Esenkim: konteyner ihracatı)';

-- 2) Dosya düzeyinde deniz/konteyner sevkiyat bilgileri
ALTER TABLE trade_files
  ADD COLUMN IF NOT EXISTS booking_no            TEXT,
  ADD COLUMN IF NOT EXISTS voyage_no             TEXT,
  ADD COLUMN IF NOT EXISTS etd                   DATE,
  ADD COLUMN IF NOT EXISTS shipped_on_board_date DATE,
  ADD COLUMN IF NOT EXISTS transshipment         TEXT,
  ADD COLUMN IF NOT EXISTS final_delivery        TEXT,
  ADD COLUMN IF NOT EXISTS equipment             TEXT,
  ADD COLUMN IF NOT EXISTS carrier_name          TEXT;

COMMENT ON COLUMN trade_files.booking_no IS 'Navlun booking no (örn. GEZGMACJED9060)';
COMMENT ON COLUMN trade_files.voyage_no IS 'Sefer no (gemi adı vessel_name kolonunda)';
COMMENT ON COLUMN trade_files.etd IS 'Tahmini kalkış (ETD)';
COMMENT ON COLUMN trade_files.shipped_on_board_date IS 'Gemiye yükleme tarihi (B/L / Seaway Bill)';
COMMENT ON COLUMN trade_files.equipment IS 'Ekipman özeti (örn. 2 x 40'' HC)';
COMMENT ON COLUMN trade_files.carrier_name IS 'Taşıyıcı hat (örn. Emkay Line)';

-- 3) Araç/konteyner kartı satırı (transport_plates): plate_no = konteyner no
ALTER TABLE transport_plates
  ADD COLUMN IF NOT EXISTS seal_no        TEXT,
  ADD COLUMN IF NOT EXISTS container_type TEXT,
  ADD COLUMN IF NOT EXISTS truck_plate    TEXT,
  ADD COLUMN IF NOT EXISTS net_weight_kg  NUMERIC(12,3),
  ADD COLUMN IF NOT EXISTS tare_kg        NUMERIC(12,3);

COMMENT ON COLUMN transport_plates.truck_plate IS 'Konteyneri taşıyan çekici plakası (depo çıkışıyla eşleşme)';

-- 4) Ambalaj listesi satırı: konteyner detayları
ALTER TABLE packing_list_items
  ADD COLUMN IF NOT EXISTS container_no   TEXT,
  ADD COLUMN IF NOT EXISTS seal_no        TEXT,
  ADD COLUMN IF NOT EXISTS container_type TEXT,
  ADD COLUMN IF NOT EXISTS truck_plate    TEXT,
  ADD COLUMN IF NOT EXISTS net_weight_kg  NUMERIC(12,3),
  ADD COLUMN IF NOT EXISTS tare_kg        NUMERIC(12,3);

-- 5) Esenkim tenant'ı ihracat profiline geçer (SUNPLUS 'standard' kalır)
UPDATE company_settings
   SET doc_profile = 'export_container'
 WHERE tenant_id = '6cb82c55-ddce-4ac8-b0fc-533029a6a244';
