-- ============================================================================
-- 093_stock_order_sequence.sql
-- Stok dağıtım sırası (elle) + ajanla oluşturulan stok girişlerinin etiketi.
--
--   warehouses.order_sequence : depodaki siparişlerin elle belirlenen sırası (trade_files.id listesi).
--       Stok ve vagon planı bu sırayla dağıtılır; listede olmayan siparişler sonra, dosya tarihine göre gelir.
--       Sıra depoda tutulur: trade_files güncellenmez (yükümlülük tetikleyicileri çalışmaz).
--   stock_receipts.created_via : 'claude_code' = Claude Code CLI ile girildi (NULL = ekrandan).
--
-- Geriye dönük güvenli: yalnızca varsayılanlı / boş olabilen kolonlar eklenir.
-- ============================================================================

ALTER TABLE warehouses
  ADD COLUMN IF NOT EXISTS order_sequence uuid[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN warehouses.order_sequence IS
  'Stok dağıtım sırası: trade_files.id listesi; listede olmayanlar sonra, dosya tarihine göre';

ALTER TABLE stock_receipts
  ADD COLUMN IF NOT EXISTS created_via text;

COMMENT ON COLUMN stock_receipts.created_via IS 'claude_code = Claude Code CLI ile girildi; NULL = ekrandan';
