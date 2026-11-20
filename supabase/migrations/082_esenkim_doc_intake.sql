-- ============================================================================
-- 082_esenkim_doc_intake.sql
--
-- Esenkim Faz 5 — Gelen belge girişi: ek kayıtlarına belge türü + AI ile okunan alanlar.
--
-- SUNPLUS KORUMA: Yalnız nullable kolonlar. Mevcut ek akışı (AttachmentsSection) bu
-- kolonları hiç yazmaz/okumaz; davranışı değişmez.
-- ============================================================================

ALTER TABLE trade_file_attachments
  ADD COLUMN IF NOT EXISTS doc_kind     text,
  ADD COLUMN IF NOT EXISTS extracted    jsonb,
  ADD COLUMN IF NOT EXISTS extracted_at timestamptz,
  ADD COLUMN IF NOT EXISTS applied_at   timestamptz;

ALTER TABLE trade_file_attachments DROP CONSTRAINT IF EXISTS chk_tfa_doc_kind;
ALTER TABLE trade_file_attachments ADD CONSTRAINT chk_tfa_doc_kind CHECK (
  doc_kind IS NULL OR doc_kind IN (
    'bill_of_lading', 'seaway_bill', 'payment_receipt', 'loading_photo', 'supplier_coa',
    'customs_declaration', 'freight_invoice', 'insurance_policy', 'certificate_of_origin',
    'weighbridge_ticket', 'other'
  )
);

CREATE INDEX IF NOT EXISTS idx_tfa_doc_kind ON trade_file_attachments (trade_file_id, doc_kind) WHERE doc_kind IS NOT NULL;
