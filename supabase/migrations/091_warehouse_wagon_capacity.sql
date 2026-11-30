-- ============================================================================
-- 091_warehouse_wagon_capacity.sql
-- Depo bazında vagon kapasitesi (vagon planı için).
--
--   wagon_first_count : plandaki ilk N vagon (ör. eldeki eski tip vagonlar)
--   wagon_first_units : bu ilk N vagonun her birine sığan unit (ör. 24)
--   wagon_units       : sonraki vagonların her birine sığan unit (ör. 20)
--
-- Varsayılan (0 / 24 / 24) eski davranışla aynıdır: her vagon 24 unit.
-- Geriye dönük güvenli: yalnızca varsayılanlı kolon eklenir.
-- ============================================================================

ALTER TABLE warehouses
  ADD COLUMN IF NOT EXISTS wagon_units       integer NOT NULL DEFAULT 24 CHECK (wagon_units BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS wagon_first_count integer NOT NULL DEFAULT 0  CHECK (wagon_first_count BETWEEN 0 AND 1000),
  ADD COLUMN IF NOT EXISTS wagon_first_units integer NOT NULL DEFAULT 24 CHECK (wagon_first_units BETWEEN 1 AND 200);

COMMENT ON COLUMN warehouses.wagon_units       IS 'Vagon planı: ilk N vagondan sonraki vagonların kapasitesi (unit)';
COMMENT ON COLUMN warehouses.wagon_first_count IS 'Vagon planı: farklı kapasiteli ilk vagon sayısı';
COMMENT ON COLUMN warehouses.wagon_first_units IS 'Vagon planı: ilk N vagonun kapasitesi (unit)';
