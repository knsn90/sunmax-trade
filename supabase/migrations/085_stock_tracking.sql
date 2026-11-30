-- ============================================================================
-- 085_stock_tracking.sql — Stok takibi katmanı (depo → giriş → yükleme)
--
-- Yeni sipariş/yükleme tablosu AÇILMAZ; mevcut yapı kullanılır:
--   • Sipariş   = trade_files (ana dosya + partiler)
--   • Yükleme   = transport_plates (vagon no / plaka satırı)
--   • Ortak vagon = aynı vagon no'nun iki siparişin planında ayrı satır olması (mevcut düzen)
--
-- Eklenenler:
--   1) warehouses          : depolar (ör. Çağlayan Genel Antrepoları)
--   2) stock_receipts      : depoya gelen partiler (part adı, unit, balya, brüt kg, ADMT)
--   3) trade_files.warehouse_id : siparişin hangi depodan karşılandığı (NULL = stok takibi yok)
--   4) transport_plates    : warehouse_id, load_status (planned/pending/loaded), loaded_date, bales
--
-- Birimler: ADMT ve brüt, mevcut kolonlarla aynı (admt = TON, brüt = KG). 1 unit = 8 balya.
-- Geriye dönük güvenli: tüm yeni kolonlar nullable / varsayılanlı; depo bağlantısı olmayan
-- mevcut plaka satırları stok hesabına girmez. Mevcut trigger/fonksiyonlara dokunulmaz.
-- ============================================================================

-- 1) Depolar ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS warehouses (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        text        NOT NULL CHECK (length(trim(name)) > 0),
  notes       text        NOT NULL DEFAULT '',
  is_active   boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE INDEX IF NOT EXISTS idx_warehouses_tenant ON warehouses (tenant_id);

-- 2) Stok girişleri (gelen partiler) --------------------------------------------
CREATE TABLE IF NOT EXISTS stock_receipts (
  id               uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  warehouse_id     uuid          NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  product_id       uuid          NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  part_name        text          NOT NULL DEFAULT '',
  receipt_date     date,
  units            integer       NOT NULL DEFAULT 0 CHECK (units >= 0),
  bales            integer       CHECK (bales IS NULL OR bales >= 0),
  gross_weight_kg  numeric(14,3) NOT NULL DEFAULT 0 CHECK (gross_weight_kg >= 0),
  admt             numeric(12,3) NOT NULL DEFAULT 0 CHECK (admt >= 0),
  notes            text          NOT NULL DEFAULT '',
  created_at       timestamptz   NOT NULL DEFAULT now(),
  updated_at       timestamptz   NOT NULL DEFAULT now()
);
COMMENT ON COLUMN stock_receipts.admt  IS 'Net ADMT — TON (transport_plates.admt ile aynı birim)';
COMMENT ON COLUMN stock_receipts.bales IS 'Balya adedi; NULL ise units × 8';
CREATE INDEX IF NOT EXISTS idx_stock_receipts_wh     ON stock_receipts (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_stock_receipts_tenant ON stock_receipts (tenant_id);
CREATE INDEX IF NOT EXISTS idx_stock_receipts_prod   ON stock_receipts (product_id);

-- 3) Sipariş → depo -----------------------------------------------------------
ALTER TABLE trade_files
  ADD COLUMN IF NOT EXISTS warehouse_id uuid REFERENCES warehouses(id) ON DELETE SET NULL;
COMMENT ON COLUMN trade_files.warehouse_id IS 'Siparişin karşılandığı depo (NULL = stok takibi yok)';
CREATE INDEX IF NOT EXISTS idx_trade_files_warehouse ON trade_files (warehouse_id) WHERE warehouse_id IS NOT NULL;

-- 4) Yükleme satırı: depo, durum, tarih, balya -----------------------------------
ALTER TABLE transport_plates
  ADD COLUMN IF NOT EXISTS warehouse_id uuid REFERENCES warehouses(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS load_status  text NOT NULL DEFAULT 'loaded'
                                        CHECK (load_status IN ('planned','pending','loaded')),
  ADD COLUMN IF NOT EXISTS loaded_date  date,
  ADD COLUMN IF NOT EXISTS bales        integer CHECK (bales IS NULL OR bales >= 0);
COMMENT ON COLUMN transport_plates.load_status IS 'planned = Planlandı (depodan düşmez), pending = Beklemede, loaded = Yüklendi';
COMMENT ON COLUMN transport_plates.warehouse_id IS 'Malın çıktığı depo; boşsa siparişin (veya ana dosyanın) deposu yazılır';
CREATE INDEX IF NOT EXISTS idx_transport_plates_wh ON transport_plates (warehouse_id) WHERE warehouse_id IS NOT NULL;

-- Yeni plaka satırı: depo boşsa siparişin (parti ise ana dosyanın) deposunu al
CREATE OR REPLACE FUNCTION fn_transport_plate_default_warehouse()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.warehouse_id IS NULL THEN
    SELECT COALESCE(t.warehouse_id, p.warehouse_id) INTO NEW.warehouse_id
    FROM transport_plans tp
    JOIN trade_files t ON t.id = tp.trade_file_id
    LEFT JOIN trade_files p ON p.id = t.parent_file_id
    WHERE tp.id = NEW.transport_plan_id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_transport_plate_default_wh ON transport_plates;
CREATE TRIGGER trg_transport_plate_default_wh
  BEFORE INSERT ON transport_plates
  FOR EACH ROW EXECUTE FUNCTION fn_transport_plate_default_warehouse();

-- updated_at + tenant_id tetikleyicileri (standart desen) -------------------------
DROP TRIGGER IF EXISTS trg_warehouses_updated_at ON warehouses;
CREATE TRIGGER trg_warehouses_updated_at BEFORE UPDATE ON warehouses
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
DROP TRIGGER IF EXISTS trg_stock_receipts_updated_at ON stock_receipts;
CREATE TRIGGER trg_stock_receipts_updated_at BEFORE UPDATE ON stock_receipts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_warehouses_tenant_id ON warehouses;
CREATE TRIGGER trg_warehouses_tenant_id BEFORE INSERT ON warehouses
  FOR EACH ROW EXECUTE FUNCTION fn_set_entity_tenant_id();
DROP TRIGGER IF EXISTS trg_stock_receipts_tenant_id ON stock_receipts;
CREATE TRIGGER trg_stock_receipts_tenant_id BEFORE INSERT ON stock_receipts
  FOR EACH ROW EXECUTE FUNCTION fn_set_entity_tenant_id();

-- RLS (072 tenant deseni) ---------------------------------------------------------
ALTER TABLE warehouses     ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_receipts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wh_tenant_select ON warehouses;
CREATE POLICY wh_tenant_select ON warehouses FOR SELECT TO authenticated
  USING ((select is_super_admin_global()) OR (tenant_id = current_tenant_id()));
DROP POLICY IF EXISTS wh_tenant_write ON warehouses;
CREATE POLICY wh_tenant_write ON warehouses FOR ALL TO authenticated
  USING ((select is_super_admin()) OR (can_write_transactions() AND tenant_id = current_tenant_id()))
  WITH CHECK ((select is_super_admin()) OR (can_write_transactions() AND tenant_id = current_tenant_id()));

DROP POLICY IF EXISTS sr_tenant_select ON stock_receipts;
CREATE POLICY sr_tenant_select ON stock_receipts FOR SELECT TO authenticated
  USING ((select is_super_admin_global()) OR (tenant_id = current_tenant_id()));
DROP POLICY IF EXISTS sr_tenant_write ON stock_receipts;
CREATE POLICY sr_tenant_write ON stock_receipts FOR ALL TO authenticated
  USING ((select is_super_admin()) OR (can_write_transactions() AND tenant_id = current_tenant_id()))
  WITH CHECK ((select is_super_admin()) OR (can_write_transactions() AND tenant_id = current_tenant_id()));
