-- Migration 086: Panelden elle eklenmiş, hiçbir migration'da tanımlı olmayan kolonlar
-- ─────────────────────────────────────────────────────────────────────────────
-- Uygulama bu kolonları okuyup yazıyor ama migration geçmişinde yoklardı
-- (production'a Supabase Dashboard üzerinden elle eklenmişler).
-- Tanımlar production'daki mevcut hâlleriyle birebir aynıdır → production'da
-- çalıştırmak hiçbir şey değiştirmez (IF NOT EXISTS), yalnızca geçmişi kayda geçirir.
--
-- NOT: 060_trade_file_suppliers.sql purchase_currency'ye zaten başvurduğu için
-- sıfırdan kurulumda bu dosya 060'tan ÖNCE çalışmadığı sürece tam çözüm değildir.

-- trade_files: ayrı alış / satış para birimi
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS purchase_currency TEXT DEFAULT 'USD';
ALTER TABLE trade_files ADD COLUMN IF NOT EXISTS sale_currency     TEXT DEFAULT 'USD';

-- Belge onay durumu (taslak / onaylı)
ALTER TABLE invoices      ADD COLUMN IF NOT EXISTS doc_status TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE proformas     ADD COLUMN IF NOT EXISTS doc_status TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE packing_lists ADD COLUMN IF NOT EXISTS doc_status TEXT NOT NULL DEFAULT 'draft';

-- Fatura türü (commercial / sale ...)
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS invoice_type TEXT NOT NULL DEFAULT 'commercial';
