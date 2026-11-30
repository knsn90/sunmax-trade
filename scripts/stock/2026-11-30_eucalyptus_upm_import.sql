-- ============================================================================
-- Eucalyptus UPM — stok verisi aktarımı (SUNPLUS)
-- Kaynak: "Eucalyptus UPM — Stok ve Yükleme Takibi.xlsx" (30.11.2026)
-- ÖNCE 085_stock_tracking.sql çalıştırılmış olmalı. İdempotent: tekrar çalıştırmak çift kayıt yapmaz.
--
-- Yapılanlar:
--   1) Depo: Çağlayan Genel Antrepoları
--   2) Stok girişleri: Part 1–4 (UPM Eucalyptus Kraft Pulp)
--   3) Siparişler depoya bağlanır: PB-15 (Hesan), PB-14 (Pish Bin), ASJ-03 (Arya Sivan 1),
--      ASJ-05 (Arya Sivan 2 / Bokai), GPI-03 (Abbasi / Golpouneh)
--   4) Bu siparişlerin (ve partilerinin) mevcut vagon/plaka satırları → depo + "Yüklendi"
--
-- PB-14 talebi (270.813,64 kg) BURADA güncellenmez: trade_files güncellemesi yükümlülük
-- tetikleyicilerini ve tedarikçi miktarını etkiler → uygulamadan (sipariş düzenle) değiştirin.
--
-- Yapılmayanlar (kullanıcı kararı):
--   • Arya Sivan vagonları (ASJ-03 5 satır + ASJ-05 ortak vagon 7 unit) uygulamadan elle girilecek
--   • Siparişe atanmamış "Beklemede" yükler (7 tır + 12 unit vagon) vagona yüklenene kadar depoda sayılır
-- ============================================================================
BEGIN;

-- Kiracı: PB-15 siparişinin kiracısı (SUNPLUS)
CREATE TEMP TABLE _ctx ON COMMIT DROP AS
SELECT t.tenant_id,
       (SELECT p.id FROM products p WHERE p.tenant_id = t.tenant_id AND p.name = 'UPM Eucalyptus Kraft Pulp' LIMIT 1) AS product_id
FROM trade_files t WHERE t.file_no = 'PB-15 26-10 UPM EUCA' AND t.deleted_at IS NULL;

DO $$ BEGIN
  IF (SELECT count(*) FROM _ctx WHERE product_id IS NOT NULL) <> 1 THEN
    RAISE EXCEPTION 'Kiracı veya ürün bulunamadı (PB-15 / UPM Eucalyptus Kraft Pulp)';
  END IF;
END $$;

-- 1) Depo
INSERT INTO warehouses (tenant_id, name)
SELECT tenant_id, 'Çağlayan Genel Antrepoları' FROM _ctx
ON CONFLICT (tenant_id, name) DO NOTHING;

-- 2) Stok girişleri (ADMT ton cinsinden)
INSERT INTO stock_receipts (tenant_id, warehouse_id, product_id, part_name, units, bales, gross_weight_kg, admt, notes)
SELECT c.tenant_id, w.id, c.product_id, v.part, v.units, v.bales, v.gross, v.admt, 'Excel aktarımı 30.11.2026'
FROM _ctx c
JOIN warehouses w ON w.tenant_id = c.tenant_id AND w.name = 'Çağlayan Genel Antrepoları'
CROSS JOIN (VALUES
  ('Part 1', 124,  992, 248025::numeric, 246.521::numeric),
  ('Part 2', 368, 2944, 736346, 733.010),
  ('Part 3', 251, 2008, 502329, 500.000),
  ('Part 4', 250, 2000, 500825, 495.589)
) AS v(part, units, bales, gross, admt)
WHERE NOT EXISTS (
  SELECT 1 FROM stock_receipts r WHERE r.warehouse_id = w.id AND r.part_name = v.part
);

-- 3) Siparişleri depoya bağla
UPDATE trade_files t SET warehouse_id = w.id
FROM _ctx c JOIN warehouses w ON w.tenant_id = c.tenant_id AND w.name = 'Çağlayan Genel Antrepoları'
WHERE t.tenant_id = c.tenant_id AND t.deleted_at IS NULL AND t.parent_file_id IS NULL
  AND t.file_no IN ('PB-15 26-10 UPM EUCA', 'PB-14 26-09 UPM EUCA', 'ASJ-03 26-09 UPM EUCA',
                    'ASJ-05 26-09 UPM EUCA', 'GPI-03 26-09 UPM EUCA');

-- 4) Mevcut yükleme satırları (sipariş + partileri) → depo, Yüklendi
UPDATE transport_plates pl SET warehouse_id = root.warehouse_id, load_status = 'loaded'
FROM transport_plans tp
JOIN trade_files f    ON f.id = tp.trade_file_id
JOIN trade_files root ON root.id = COALESCE(f.parent_file_id, f.id)
WHERE pl.transport_plan_id = tp.id
  AND root.warehouse_id IS NOT NULL
  AND pl.warehouse_id IS NULL
  AND pl.plate_status <> 'cancelled';

COMMIT;

-- Kontrol
SELECT t.file_no, t.tonnage_mt,
       count(pl.id) FILTER (WHERE pl.load_status = 'loaded') AS yuklenen_satir,
       coalesce(sum(pl.reels) FILTER (WHERE pl.load_status = 'loaded'), 0) AS yuklenen_unit,
       coalesce(sum(pl.admt)  FILTER (WHERE pl.load_status = 'loaded'), 0) AS yuklenen_admt_t
FROM trade_files t
LEFT JOIN trade_files b    ON (b.id = t.id OR b.parent_file_id = t.id) AND b.deleted_at IS NULL
LEFT JOIN transport_plans tp ON tp.trade_file_id = b.id
LEFT JOIN transport_plates pl ON pl.transport_plan_id = tp.id AND pl.warehouse_id IS NOT NULL
WHERE t.warehouse_id IS NOT NULL AND t.parent_file_id IS NULL
GROUP BY t.file_no, t.tonnage_mt ORDER BY t.file_no;
