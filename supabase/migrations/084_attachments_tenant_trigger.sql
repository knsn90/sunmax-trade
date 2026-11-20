-- ============================================================================
-- 084_attachments_tenant_trigger.sql
--
-- HATA DÜZELTMESİ: trade_file_attachments.tenant_id NOT NULL ama varsayılanı /
-- tetikleyicisi yoktu → istemci tenant_id göndermediği için her ek kaydı RLS'e
-- takılıyordu (tablo hiç kayıt almamış). Diğer tenant tablolarındaki standart
-- tetikleyici eklenir: tenant_id boşsa oturumdaki kullanıcının tenant'ı yazılır.
-- Her iki tenant (SUNPLUS / Esenkim) için aynı davranış; mevcut veri yok.
-- ============================================================================
DROP TRIGGER IF EXISTS trg_tfa_tenant_id ON trade_file_attachments;
CREATE TRIGGER trg_tfa_tenant_id
  BEFORE INSERT ON trade_file_attachments
  FOR EACH ROW EXECUTE FUNCTION fn_set_entity_tenant_id();
