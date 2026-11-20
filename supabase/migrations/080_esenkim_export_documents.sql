-- ─── Esenkim ihracat belgeleri (Commercial Invoice / Packing List) ─────────────
--
-- Plan: docs/plans/2026-11-20-esenkim-ihracat-belge-entegrasyonu.md (Faz 2)
--
-- SUNPLUS KORUMA: yalnızca YENİ ve NULLABLE kolonlar. Mevcut kolon/trigger/policy değişmez.
-- export_meta yalnız export_container profilinde üretilen belgelerde dolar; SUNPLUS belgelerinde
-- NULL kalır ve SUNPLUS şablonu hiç değişmeden kullanılmaya devam eder.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1) Belge anlık kopyası (sevkiyat/taraf/banka/not bilgileri — belge oluşturulduğu andaki hali)
ALTER TABLE invoices      ADD COLUMN IF NOT EXISTS export_meta JSONB;
ALTER TABLE packing_lists ADD COLUMN IF NOT EXISTS export_meta JSONB;

COMMENT ON COLUMN invoices.export_meta IS
  'export_container profili: belge anlık kopyası (taraflar, sevkiyat, konteynerler, banka, notlar). NULL = standart şablon';
COMMENT ON COLUMN packing_lists.export_meta IS
  'export_container profili: belge anlık kopyası. NULL = standart şablon';

-- 2) Dosya düzeyinde ihracat belge bilgileri (Konteyner & Sevkiyat kartından düzenlenir)
ALTER TABLE trade_files
  ADD COLUMN IF NOT EXISTS goods_description   TEXT,  -- örn. AMMONIUM CHLORIDE 99.5% - POWDER
  ADD COLUMN IF NOT EXISTS packing_description TEXT,  -- örn. 25 kg bags packed in 1 MT jumbo bags (big bags)
  ADD COLUMN IF NOT EXISTS country_of_origin   TEXT,
  ADD COLUMN IF NOT EXISTS insurance_terms     TEXT,  -- örn. Included – arranged by Seller (CIF)
  ADD COLUMN IF NOT EXISTS partial_shipment    TEXT CHECK (partial_shipment IS NULL OR partial_shipment IN ('allowed', 'not')),
  ADD COLUMN IF NOT EXISTS place_of_payment    TEXT,
  ADD COLUMN IF NOT EXISTS buyer_commercial_id TEXT;

-- 3) Banka adresleri (fatura banka bloğu) — opsiyonel
ALTER TABLE bank_accounts
  ADD COLUMN IF NOT EXISTS bank_address   TEXT,
  ADD COLUMN IF NOT EXISTS branch_address TEXT;

-- 4) Müşteri yetkilisi (consignee "Attn:" satırı) ve firma web sitesi — opsiyonel
ALTER TABLE customers        ADD COLUMN IF NOT EXISTS contact_person TEXT;
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS website        TEXT;
