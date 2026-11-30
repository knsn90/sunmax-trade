-- ============================================================================
-- 092_warehouse_wagon_groups.sql
-- Vagon kapasitesini genelleştirir: sabit "ilk N vagon" yerine sıralı vagon grupları.
--
--   wagon_groups : [{"count": 4, "units": 24}, {"count": 6, "units": 22}, ...]
--                  Plan sırasıyla önce bu gruplar doldurulur.
--   wagon_units  : gruplardan sonraki tüm vagonların kapasitesi (unit).
--
-- 091'deki wagon_first_count / wagon_first_units grup olarak taşınır ve kaldırılır.
-- ============================================================================

ALTER TABLE warehouses
  ADD COLUMN IF NOT EXISTS wagon_groups jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(wagon_groups) = 'array');

COMMENT ON COLUMN warehouses.wagon_groups IS
  'Vagon planı: sıralı vagon grupları [{count, units}]; sonrası wagon_units kapasiteli';

-- Eski "ilk N vagon" ayarını gruba taşı
UPDATE warehouses
   SET wagon_groups = jsonb_build_array(jsonb_build_object('count', wagon_first_count, 'units', wagon_first_units))
 WHERE wagon_first_count > 0
   AND wagon_groups = '[]'::jsonb;

ALTER TABLE warehouses
  DROP COLUMN IF EXISTS wagon_first_count,
  DROP COLUMN IF EXISTS wagon_first_units;
