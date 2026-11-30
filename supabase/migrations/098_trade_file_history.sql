-- Migration 098: Sipariş dosyası olay geçmişi
-- ─────────────────────────────────────────────────────────────────────────────
-- Değerlendirme raporu "olay geçmişi" maddesi. audit_logs (001/065) zaten her
-- değişikliği tam satır olarak tutuyor; eksik olan:
--   • yalnız yöneticiler okuyabiliyordu (audit_select: is_admin) → diğer kullanıcılar
--     dosyanın geçmişini göremiyordu
--   • kayıtlar tam satır (new_values = tüm satır) — hangi alanın neyden neye
--     değiştiği istemcide çıkarılamıyordu (ör. her güncelleme "Satışa çevirdi" görünüyordu)
--   • dosyaya bağlı belgelerin (fatura, proforma, ambalaj listesi, mali işlem) olayları yoktu
--
-- Çözüm: tek okuma fonksiyonu. SECURITY DEFINER, ama yalnızca çağıranın şirketine
-- ait (ya da süper yönetici) dosya için sonuç döner — bu tabloların okuma kuralıyla
-- aynı kapsam (trade_files / invoices / proformas / packing_lists / transactions:
-- tenant_id = current_tenant_id()). audit_logs politikası DEĞİŞMEZ; ham log yine
-- yalnız yöneticilere açık. Hiçbir tablo, trigger veya veri değişmez.
--
-- Dönen değerler:
--   entity   : trade_files | invoices | proformas | packing_lists | transactions
--   doc_no   : belge numarası (dosya olayında boş)
--   changes  : yalnız dosya güncellemelerinde {alan: [eski, yeni]} — teknik alanlar
--              (updated_at, created_at, tenant_id, id) hariç; JSON alanlar "…" olarak
--   Hiçbir alanı değişmemiş dosya güncellemeleri (yalnız updated_at) atlanır.

CREATE OR REPLACE FUNCTION trade_file_history(p_file_id uuid, p_limit integer DEFAULT 200)
RETURNS TABLE (
  id         uuid,
  created_at timestamptz,
  action     text,
  entity     text,
  doc_no     text,
  user_name  text,
  changes    jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH allowed AS (
    SELECT t.id
      FROM trade_files t
     WHERE t.id = p_file_id
       AND (is_super_admin_global() OR t.tenant_id = current_tenant_id())
  ),
  src AS (
    SELECT a.* FROM audit_logs a, allowed
     WHERE a.table_name = 'trade_files' AND a.record_id = allowed.id
    UNION ALL
    SELECT a.* FROM audit_logs a, allowed
     WHERE a.table_name IN ('invoices', 'proformas', 'packing_lists', 'transactions')
       AND (a.new_values ->> 'trade_file_id' = allowed.id::text
            OR a.old_values ->> 'trade_file_id' = allowed.id::text)
  ),
  diffed AS (
    SELECT s.*,
      CASE WHEN s.table_name = 'trade_files' AND s.action = 'update' THEN (
        SELECT jsonb_object_agg(k, jsonb_build_array(
                 CASE WHEN jsonb_typeof(s.old_values -> k) IN ('object', 'array') THEN to_jsonb('…'::text) ELSE s.old_values -> k END,
                 CASE WHEN jsonb_typeof(s.new_values -> k) IN ('object', 'array') THEN to_jsonb('…'::text) ELSE s.new_values -> k END))
          FROM jsonb_object_keys(s.new_values) AS k
         WHERE k NOT IN ('updated_at', 'created_at', 'tenant_id', 'id')
           AND (s.new_values -> k) IS DISTINCT FROM (s.old_values -> k)
      ) END AS ch
    FROM src s
  )
  SELECT d.id,
         d.created_at,
         d.action,
         d.table_name,
         CASE d.table_name
           WHEN 'invoices'      THEN COALESCE(d.new_values ->> 'invoice_no',      d.old_values ->> 'invoice_no')
           WHEN 'proformas'     THEN COALESCE(d.new_values ->> 'proforma_no',     d.old_values ->> 'proforma_no')
           WHEN 'packing_lists' THEN COALESCE(d.new_values ->> 'packing_list_no', d.old_values ->> 'packing_list_no')
           WHEN 'transactions'  THEN COALESCE(NULLIF(d.new_values ->> 'reference_no', ''), NULLIF(d.old_values ->> 'reference_no', ''),
                                              d.new_values ->> 'description', d.old_values ->> 'description')
         END,
         p.full_name,
         d.ch
    FROM diffed d
    LEFT JOIN profiles p ON p.id = d.user_id
   WHERE NOT (d.table_name = 'trade_files' AND d.action = 'update' AND d.ch IS NULL)
   ORDER BY d.created_at DESC
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500);
$$;

REVOKE ALL ON FUNCTION trade_file_history(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION trade_file_history(uuid, integer) TO authenticated;
