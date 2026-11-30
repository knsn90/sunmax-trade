/**
 * Ayarlar → API Anahtarları (Claude Code). Esenkim (export_container) satış işleme, SUNPLUS stok işlemleri için.
 * Kişiye + tenant'a özel, iptal edilebilir anahtar. Anahtar YALNIZ bir kez gösterilir; veritabanında
 * SHA-256 hash'i durur. Kullanıcı anahtarı kendi ortam değişkenine koyar (Esenkim: ESENKIM_API_KEY, diğer: SUNMAX_API_KEY).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/services/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useDocProfile } from '@/hooks/useDocProfile';
import { fDate } from '@/lib/formatters';
import { PRIMARY_ACTION } from '@/lib/colors';
import { cn } from '@/lib/utils';
import { HugeiconsIcon } from '@hugeicons/react';
import { Key01Icon, Copy01Icon, Alert02Icon } from '@hugeicons/core-free-icons';
import { toast } from 'sonner';

interface ApiKeyRow { id: string; name: string; key_prefix: string; user_id: string; created_at: string; last_used_at: string | null; revoked_at: string | null }
interface AuditRow { id: string; action: string; target: string | null; ok: boolean; created_at: string; detail: { error?: string } | null }

/** CLI eylemlerinin Türkçe karşılığı; `write` = veri değiştiren işlem */
const ACTION_LABEL: Record<string, { label: string; write?: boolean }> = {
  session: { label: 'Oturum açıldı' },
  whoami: { label: 'Kimlik kontrolü' },
  'find-customer': { label: 'Müşteri arandı' },
  'create-customer': { label: 'Müşteri oluşturuldu', write: true },
  'find-supplier': { label: 'Tedarikçi arandı' },
  'find-product': { label: 'Ürün arandı' },
  'find-file': { label: 'Dosya arandı' },
  'get-file': { label: 'Dosya okundu' },
  'create-file': { label: 'Dosya açıldı', write: true },
  'convert-to-sale': { label: 'Satışa çevrildi', write: true },
  'update-file': { label: 'Sipariş bilgileri güncellendi', write: true },
  'link-folder': { label: 'Dropbox klasörü bağlandı', write: true },
  'upsert-containers': { label: 'Konteynerler yazıldı', write: true },
  'generate-docs': { label: 'Taslak CI / PL oluşturuldu', write: true },
  'refresh-docs': { label: 'Taslak belgeler yenilendi', write: true },
  'set-doc-date': { label: 'Belge tarihi değiştirildi', write: true },
  'create-coa': { label: 'Kalite sertifikası oluşturuldu', write: true },
  attach: { label: 'Belge eklendi (Dropbox)', write: true },
  diff: { label: 'Belge sistemle karşılaştırıldı' },
  apply: { label: 'Belgeden bilgiler uygulandı', write: true },
  'payment-plan': { label: 'Ödeme planı okundu' },
  'propose-payment': { label: 'Taslak tahsilat oluşturuldu', write: true },
  'set-receipt-description': { label: 'Tahsilat açıklaması düzeltildi', write: true },
  'stock-warehouses': { label: 'Depolar okundu' },
  'stock-view': { label: 'Stok durumu okundu' },
  'stock-receipts': { label: 'Stok girişleri okundu' },
  'stock-add-receipt': { label: 'Stok girişi eklendi', write: true },
  'stock-update-receipt': { label: 'Stok girişi düzeltildi', write: true },
  'stock-delete-receipt': { label: 'Stok girişi silindi', write: true },
  'stock-set-order-warehouse': { label: 'Sipariş depoya bağlandı', write: true },
  'stock-set-sequence': { label: 'Stok dağıtım sırası değiştirildi', write: true },
  'stock-set-plate-status': { label: 'Vagon yükleme durumu değiştirildi', write: true },
  'stock-set-capacity': { label: 'Vagon kapasitesi değiştirildi', write: true },
};

async function sha256(s: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

const KEY = ['api-keys'] as const;

export function ApiKeysSection() {
  const qc = useQueryClient();
  const { profile } = useAuth();
  const { isExport } = useDocProfile();
  const [name, setName] = useState('Claude Code');
  const [fresh, setFresh] = useState<string | null>(null);

  const { data: keys = [] } = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const { data, error } = await supabase.from('api_keys').select('id, name, key_prefix, user_id, created_at, last_used_at, revoked_at').order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return data as ApiKeyRow[];
    },
  });
  const { data: log = [] } = useQuery({
    queryKey: ['api-audit-log'],
    queryFn: async () => {
      const { data, error } = await supabase.from('api_audit_log').select('id, action, target, ok, created_at, detail')
        .neq('action', 'session').order('created_at', { ascending: false }).limit(40);
      if (error) throw new Error(error.message);
      const rows = data as AuditRow[];
      // Hedef dosya kimliklerini dosya numarasına çevir
      const ids = [...new Set(rows.map(r => r.target).filter((t): t is string => !!t && /^[0-9a-f-]{36}$/.test(t)))];
      const names: Record<string, string> = {};
      if (ids.length) {
        const { data: files } = await supabase.from('trade_files').select('id, file_no').in('id', ids);
        for (const f of (files ?? []) as { id: string; file_no: string }[]) names[f.id] = f.file_no;
      }
      return rows.map(r => ({ ...r, target: r.target ? (names[r.target] ?? (ids.includes(r.target) ? '' : r.target)) : null }));
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      if (!profile?.id) throw new Error('Oturum yok');
      const bytes = crypto.getRandomValues(new Uint8Array(24));
      const key = 'esk_' + Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
      const { error } = await supabase.from('api_keys').insert({
        name: name.trim() || 'Claude Code', key_prefix: key.slice(0, 10), key_hash: await sha256(key), user_id: profile.id,
      });
      if (error) throw new Error(error.message);
      return key;
    },
    onSuccess: key => { setFresh(key); qc.invalidateQueries({ queryKey: KEY }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { toast.success('Anahtar iptal edildi'); qc.invalidateQueries({ queryKey: KEY }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const [showReads, setShowReads] = useState(false);
  const shownLog = showReads ? log : log.filter(l => ACTION_LABEL[l.action]?.write || !l.ok || !ACTION_LABEL[l.action]);
  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => toast.success('Kopyalandı'));
  const envLine = fresh ? `export ${isExport ? 'ESENKIM_API_KEY' : 'SUNMAX_API_KEY'}=${fresh}` : '';

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
      <div className="px-6 py-4 flex items-center justify-between border-b border-gray-50">
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={Key01Icon} size={16} className="text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-gray-500">API Anahtarları · Claude Code</span>
        </div>
      </div>

      <div className="px-6 py-4 space-y-3">
        <p className="text-[12px] text-gray-500">
          {isExport ? (<>
          Claude Code bu anahtarla <b>sizin adınıza ve sizin yetkilerinizle</b> çalışır: satış dosyası açar/günceller, konteyner
          yazar, taslak CI / PL / kalite sertifikası ve taslak tahsilat oluşturur, belgeleri Dropbox'a ek olarak yükler.
          Onay ve final PDF her zaman uygulamada sizdedir. Tüm işlemler aşağıdaki kayda düşer.
          </>) : (<>
          Claude Code bu anahtarla <b>sizin adınıza ve sizin yetkilerinizle</b> stok işlemlerini yapar: depoya giriş ekler/düzeltir,
          siparişi depoya bağlar, dağıtım sırasını, vagon yükleme durumunu ve vagon kapasitesini değiştirir. Ekranda elle yapılan
          işlemlerin aynısıdır; tüm işlemler aşağıdaki kayda düşer.
          </>)}
        </p>

        {fresh ? (
          <div className="rounded-xl bg-amber-50 p-3.5 space-y-2">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-800">
              <HugeiconsIcon icon={Alert02Icon} size={14} /> Anahtar yalnız şimdi gösteriliyor — kopyalayıp saklayın.
            </div>
            <div className="text-[11px] text-amber-800">Terminalde <code>~/.zshrc</code> dosyanıza şu satırı ekleyin, sonra yeni terminal açın:</div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-mono text-gray-800 ring-1 ring-amber-100">{envLine}</code>
              <button type="button" onClick={() => copy(envLine)} className="h-8 px-3 rounded-lg bg-white text-[11px] font-semibold text-gray-700 ring-1 ring-amber-200 flex items-center gap-1.5">
                <HugeiconsIcon icon={Copy01Icon} size={12} /> Kopyala
              </button>
            </div>
            <button type="button" onClick={() => setFresh(null)} className="text-[11px] font-semibold text-amber-700 hover:underline">Sakladım, gizle</button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <input value={name} onChange={e => setName(e.target.value)} placeholder="Anahtar adı (örn. Kaan MacBook)"
              className="flex-1 max-w-xs h-9 rounded-xl px-3 text-[13px] outline-none ring-1 ring-gray-200 focus:ring-gray-400" />
            <button type="button" disabled={create.isPending} onClick={() => create.mutate()}
              className="h-9 px-4 rounded-xl text-white text-[13px] font-semibold shadow-sm hover:opacity-90 disabled:opacity-50"
              style={{ background: PRIMARY_ACTION }}>
              Anahtar oluştur
            </button>
          </div>
        )}

        {keys.length > 0 && (
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-100">
                {['Ad', 'Anahtar', 'Oluşturma', 'Son kullanım', ''].map(h => (
                  <th key={h} className="px-2 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-400">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {keys.map(k => (
                <tr key={k.id} className={cn('border-b border-gray-50', k.revoked_at && 'opacity-50')}>
                  <td className="px-2 py-2 text-[12px] font-semibold text-gray-900">{k.name}{k.user_id !== profile?.id && <span className="ml-1 text-[10px] text-gray-400">(başka kullanıcı)</span>}</td>
                  <td className="px-2 py-2 text-[10px] font-mono text-gray-400">{k.key_prefix}…</td>
                  <td className="px-2 py-2 text-[12px] text-gray-600">{fDate(k.created_at)}</td>
                  <td className="px-2 py-2 text-[12px] text-gray-600">{k.last_used_at ? fDate(k.last_used_at) : '—'}</td>
                  <td className="px-2 py-2 text-right">
                    {k.revoked_at
                      ? <span className="text-[10px] font-semibold text-gray-400">İptal edildi</span>
                      : <button type="button" onClick={() => revoke.mutate(k.id)} className="text-[11px] text-gray-400 hover:text-red-500 transition-colors px-2 py-1 rounded-lg hover:bg-red-50">İptal et</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {log.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-1.5 mt-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Son işlemler{showReads ? '' : ' · yalnız değişiklikler'}</span>
              <button type="button" onClick={() => setShowReads(v => !v)} className="text-[11px] font-semibold text-gray-400 hover:text-gray-700">
                {showReads ? 'Yalnız değişiklikler' : 'Okumaları da göster'}
              </button>
            </div>
            <div className="max-h-56 overflow-y-auto divide-y divide-gray-50 rounded-xl ring-1 ring-gray-100">
              {shownLog.length === 0 && <div className="px-3 py-3 text-[11px] text-gray-400">Kayıt yok.</div>}
              {shownLog.map(l => (
                <div key={l.id} className="flex items-center gap-3 px-3 py-1.5 text-[11px]" title={l.detail?.error ?? l.action}>
                  <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', l.ok ? 'bg-green-400' : 'bg-red-400')} />
                  <span className={cn(ACTION_LABEL[l.action]?.write ? 'font-semibold text-gray-800' : 'text-gray-500')}>
                    {ACTION_LABEL[l.action]?.label ?? l.action}
                  </span>
                  <span className="text-gray-400 truncate flex-1">
                    {l.target ?? ''}{!l.ok && l.detail?.error ? <span className="text-red-500"> · {l.detail.error}</span> : null}
                  </span>
                  <span className="text-gray-400">{new Date(l.created_at).toLocaleString('tr-TR')}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
