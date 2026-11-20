-- ============================================================================
-- 083_esenkim_api_keys.sql
--
-- Esenkim Faz 6 — Claude Code entegrasyonu.
--  * api_keys: kişiye + tenant'a özel, iptal edilebilir anahtar. Yalnız SHA-256 hash saklanır.
--    doc-intake edge function anahtarı doğrular ve o kullanıcı adına normal (RLS'li) oturum açar;
--    böylece Claude Code uygulamanın aynı servislerini aynı yetkilerle kullanır.
--  * api_audit_log: anahtarla yapılan her işlem.
--  * created_via: Claude Code'un oluşturduğu kayıtlara etiket ('claude_code').
--
-- SUNPLUS KORUMA: Yeni tablolar + nullable kolonlar. Mevcut akışlar created_via yazmaz/okumaz.
-- ============================================================================

CREATE TABLE IF NOT EXISTS api_keys (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name          text        NOT NULL,
  key_prefix    text        NOT NULL,
  key_hash      text        NOT NULL UNIQUE,
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_api_keys_tenant ON api_keys (tenant_id);

DROP TRIGGER IF EXISTS trg_api_keys_tenant_id ON api_keys;
CREATE TRIGGER trg_api_keys_tenant_id
  BEFORE INSERT ON api_keys
  FOR EACH ROW EXECUTE FUNCTION fn_set_entity_tenant_id();

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;

-- Kişi kendi anahtarlarını görür/yönetir; yönetici tenant'ın tüm anahtarlarını görür ve iptal edebilir.
DROP POLICY IF EXISTS api_keys_select ON api_keys;
CREATE POLICY api_keys_select ON api_keys FOR SELECT TO authenticated
  USING (is_super_admin() OR (tenant_id = current_tenant_id() AND (user_id = auth.uid() OR is_manager_or_admin())));

DROP POLICY IF EXISTS api_keys_insert ON api_keys;
CREATE POLICY api_keys_insert ON api_keys FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND is_manager_or_admin() AND tenant_id = current_tenant_id());

DROP POLICY IF EXISTS api_keys_update ON api_keys;
CREATE POLICY api_keys_update ON api_keys FOR UPDATE TO authenticated
  USING (is_super_admin() OR (tenant_id = current_tenant_id() AND (user_id = auth.uid() OR is_manager_or_admin())));

-- Hash değiştirilemez: yalnız ad / iptal güncellenir
REVOKE UPDATE ON api_keys FROM authenticated;
GRANT UPDATE (name, revoked_at) ON api_keys TO authenticated;

CREATE TABLE IF NOT EXISTS api_audit_log (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid        NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  api_key_id  uuid        REFERENCES api_keys(id) ON DELETE SET NULL,
  user_id     uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  action      text        NOT NULL,
  target      text,
  detail      jsonb,
  ok          boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_api_audit_tenant ON api_audit_log (tenant_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_api_audit_tenant_id ON api_audit_log;
CREATE TRIGGER trg_api_audit_tenant_id
  BEFORE INSERT ON api_audit_log
  FOR EACH ROW EXECUTE FUNCTION fn_set_entity_tenant_id();

ALTER TABLE api_audit_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS api_audit_select ON api_audit_log;
CREATE POLICY api_audit_select ON api_audit_log FOR SELECT TO authenticated
  USING (is_super_admin_global() OR tenant_id = current_tenant_id());

-- Yalnız ekleme (kendi adına); güncelleme/silme yok
DROP POLICY IF EXISTS api_audit_insert ON api_audit_log;
CREATE POLICY api_audit_insert ON api_audit_log FOR INSERT TO authenticated
  WITH CHECK (tenant_id = current_tenant_id() AND user_id = auth.uid());

-- Claude Code etiketi
ALTER TABLE trade_files            ADD COLUMN IF NOT EXISTS created_via text;
ALTER TABLE invoices               ADD COLUMN IF NOT EXISTS created_via text;
ALTER TABLE packing_lists          ADD COLUMN IF NOT EXISTS created_via text;
ALTER TABLE quality_certificates   ADD COLUMN IF NOT EXISTS created_via text;
ALTER TABLE transactions           ADD COLUMN IF NOT EXISTS created_via text;
ALTER TABLE trade_file_attachments ADD COLUMN IF NOT EXISTS created_via text;
ALTER TABLE customers              ADD COLUMN IF NOT EXISTS created_via text;
