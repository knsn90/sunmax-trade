-- ============================================================================
-- 081_esenkim_quality_certificates.sql
--
-- Esenkim Faz 3 — Kalite sertifikası (Quality Certificate / CoA).
--
-- SUNPLUS KORUMA: Yeni tablo + products'a nullable bir kolon. Mevcut hiçbir
-- tablo/akış değişmez. UI yalnız doc_profile = 'export_container' iken görünür.
-- ============================================================================

-- ── Ürün bazında sertifika şablonu ───────────────────────────────────────────
-- { "standard": "GOST 2210-73", "packing": "...", "conclusion": "...",
--   "parameters": [ { "name": "...", "norm": "..." } ] }
ALTER TABLE products ADD COLUMN IF NOT EXISTS coa_template jsonb;

-- ── Sertifikalar ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS quality_certificates (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trade_file_id       uuid        NOT NULL REFERENCES trade_files(id) ON DELETE CASCADE,
  product_id          uuid        REFERENCES products(id) ON DELETE SET NULL,
  cert_no             integer     NOT NULL CHECK (cert_no > 0),
  cert_date           date        NOT NULL DEFAULT current_date,
  importer            text        NOT NULL DEFAULT '',
  product_name        text        NOT NULL DEFAULT '',
  standard            text        NOT NULL DEFAULT '',
  hs_code             text        NOT NULL DEFAULT '',
  net_weight_kg       numeric(14,3),
  batch_no            text        NOT NULL DEFAULT '',
  packing             text        NOT NULL DEFAULT '',
  manufacturing_date  text        NOT NULL DEFAULT '',   -- serbest metin: "July 2026"
  -- [ { "name": "...", "norm": "...", "actual": "..." } ]
  parameters          jsonb       NOT NULL DEFAULT '[]'::jsonb,
  conclusion          text        NOT NULL DEFAULT '',
  doc_status          text        NOT NULL DEFAULT 'draft' CHECK (doc_status IN ('draft','approved')),
  created_by          uuid        REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, cert_no)
);

CREATE INDEX IF NOT EXISTS idx_qc_trade_file ON quality_certificates (trade_file_id);
CREATE INDEX IF NOT EXISTS idx_qc_tenant     ON quality_certificates (tenant_id);

DROP TRIGGER IF EXISTS trg_qc_updated_at ON quality_certificates;
CREATE TRIGGER trg_qc_updated_at
  BEFORE UPDATE ON quality_certificates
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS trg_qc_tenant_id ON quality_certificates;
CREATE TRIGGER trg_qc_tenant_id
  BEFORE INSERT ON quality_certificates
  FOR EACH ROW EXECUTE FUNCTION fn_set_entity_tenant_id();

-- ── RLS (packing_lists ile aynı desen) ───────────────────────────────────────
ALTER TABLE quality_certificates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS qc_tenant_select ON quality_certificates;
CREATE POLICY qc_tenant_select ON quality_certificates
  FOR SELECT TO authenticated
  USING (is_super_admin_global() OR tenant_id = current_tenant_id());

DROP POLICY IF EXISTS qc_tenant_insert ON quality_certificates;
CREATE POLICY qc_tenant_insert ON quality_certificates
  FOR INSERT TO authenticated
  WITH CHECK ((is_super_admin() OR is_manager_or_admin()) AND (is_super_admin() OR tenant_id = current_tenant_id()));

DROP POLICY IF EXISTS qc_tenant_update ON quality_certificates;
CREATE POLICY qc_tenant_update ON quality_certificates
  FOR UPDATE TO authenticated
  USING (is_super_admin() OR (is_manager_or_admin() AND tenant_id = current_tenant_id()));

DROP POLICY IF EXISTS qc_tenant_delete ON quality_certificates;
CREATE POLICY qc_tenant_delete ON quality_certificates
  FOR DELETE TO authenticated
  USING (is_super_admin() OR (is_manager_or_admin() AND tenant_id = current_tenant_id()));

-- ── Esenkim: Amonyum Klorür şablonu (GOST 2210-73, sertifika No. 137'den) ────
UPDATE products
SET coa_template = jsonb_build_object(
      'standard',   'GOST 2210-73',
      'product_name', 'Technical Ammonium Chloride',
      'packing',    '25 kg PP bags in big bags',
      'conclusion', 'The product listed above complies with the requirements of GOST 2210-73.',
      'parameters', jsonb_build_array(
        jsonb_build_object('name', 'Appearance', 'norm', 'White powder or granules. A yellow or pinkish shade is allowed'),
        jsonb_build_object('name', 'Mass fraction of ammonium chloride, %, not less than', 'norm', '99.6'),
        jsonb_build_object('name', 'Mass fraction of moisture, %, not more than', 'norm', '0.2'),
        jsonb_build_object('name', 'Mass fraction of sodium chloride, %, not more than', 'norm', '0.05'),
        jsonb_build_object('name', 'Mass fraction of carbon dioxide salts in terms of (NH4)2CO3, %, not more than', 'norm', '0.01'),
        jsonb_build_object('name', 'Mass fraction of iron, %, not more than', 'norm', '0.003'),
        jsonb_build_object('name', 'Mass fraction of heavy metals of the hydrogen sulfide group (Pb), %, not more than', 'norm', '0.0005'),
        jsonb_build_object('name', 'Mass fraction of arsenic, %, not more than', 'norm', '0.0005'),
        jsonb_build_object('name', 'Mass fraction of free acid', 'norm', 'Must pass the test according to clause 3.12'),
        jsonb_build_object('name', 'Mass fraction of substances insoluble in water, %, not more than', 'norm', '0.02'),
        jsonb_build_object('name', 'Mass fraction of sulfates in terms of Na2SO4, %, not more than', 'norm', '0.05')
      )
    ),
    hs_code = CASE WHEN coalesce(hs_code, '') = '' THEN '2827.10' ELSE hs_code END
WHERE id = 'a1a53196-7209-4fcb-ade1-c32c201b7409'
  AND tenant_id = '6cb82c55-ddce-4ac8-b0fc-533029a6a244'
  AND coa_template IS NULL;
