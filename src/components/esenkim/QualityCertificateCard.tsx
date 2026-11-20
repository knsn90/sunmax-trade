/**
 * Esenkim (export_container profili) — Kalite Sertifikası kartı (Faz 3).
 * YALNIZ bu profilde gösterilir; SUNPLUS'ta render edilmez.
 *
 * Ürün şablonundan (products.coa_template) norm listesi otomatik gelir; kullanıcı yalnız gerçek
 * değerleri, partiyi ve üretim tarihini girer. Net ağırlık / HS / norm dışı değerler için uyarı verir.
 */
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { TradeFile } from '@/types/database';
import { useSettings } from '@/hooks/useSettings';
import { useTransportPlan } from '@/hooks/useTransportPlan';
import { qualityCertService, type QualityCertPatch } from '@/services/qualityCertService';
import { certWarnings, checkParameter, type QcParameter, type QualityCertificate } from '@/lib/esenkim/qualityCert';
import { printQualityCert } from '@/lib/print/esenkimQualityCert';
import { PRIMARY_ACTION } from '@/lib/colors';
import { cn } from '@/lib/utils';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Add01Icon, Alert02Icon, Cancel01Icon, Certificate01Icon, PrinterIcon, Tick02Icon,
} from '@hugeicons/core-free-icons';
import { toast } from 'sonner';

const certKey = (fileId: string) => ['quality-certs', fileId] as const;

/** Blur'da kaydeden giriş */
function Cell({ value, onCommit, placeholder, className, disabled, numeric, multiline }: {
  value: string | number | null | undefined;
  onCommit: (v: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  numeric?: boolean;
  multiline?: boolean;
}) {
  const base = value == null ? '' : String(value);
  const [draft, setDraft] = useState<string | null>(null);
  const cls = cn(
    'w-full min-w-0 bg-gray-50 hover:bg-gray-100 focus:bg-white rounded-md px-2 text-[12px] font-semibold text-gray-900 outline-none focus:ring-1 focus:ring-gray-300 placeholder:text-gray-300 placeholder:font-normal disabled:opacity-70 disabled:hover:bg-gray-50',
    multiline ? 'py-1.5 resize-none leading-snug' : 'h-7',
    numeric && 'text-right',
    className,
  );
  const common = {
    value: draft ?? base,
    disabled,
    placeholder,
    onFocus: () => setDraft(base),
    onBlur: () => { const d = draft; setDraft(null); if (d != null && d.trim() !== base.trim()) onCommit(d.trim()); },
  };
  if (multiline) {
    return (
      <textarea
        {...common}
        rows={2}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur(); } }}
        className={cls}
      />
    );
  }
  return (
    <input
      {...common}
      inputMode={numeric ? 'decimal' : undefined}
      onChange={e => setDraft(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur(); } }}
      className={cls}
    />
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col md:flex-row md:items-center gap-1 md:gap-3 py-1.5 border-b border-dashed border-gray-100">
      <span className="text-[11px] md:text-[12px] text-gray-500 md:w-40 shrink-0">{label}</span>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

function CheckIcon({ p }: { p: QcParameter }) {
  const r = checkParameter(p);
  if (r === 'ok') return <span title="Norma uygun"><HugeiconsIcon icon={Tick02Icon} size={13} className="text-green-600" /></span>;
  if (r === 'fail') return <span title="Norm dışı"><HugeiconsIcon icon={Alert02Icon} size={13} className="text-amber-500" /></span>;
  return <span className="inline-block w-[13px]" />;
}

const num = (v: string): number | null => {
  const t = v.trim();
  if (t === '') return null;
  // "50.350" / "50,35" / "50350" → kg; 1000'den küçükse ton kabul edilir
  const n = Number(t.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return null;
  return n < 1000 ? Math.round(n * 1000 * 1000) / 1000 : n;
};

function CertEditor({ cert, writable, refNetKg, productHs, canSaveTemplate, onPrint }: {
  cert: QualityCertificate;
  writable: boolean;
  refNetKg: number;
  productHs: string;
  canSaveTemplate: boolean;
  onPrint: () => void;
}) {
  const qc = useQueryClient();
  const locked = !writable || cert.doc_status === 'approved';

  const save = useMutation({
    mutationFn: (patch: QualityCertPatch) => qualityCertService.update(cert.id, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: certKey(cert.trade_file_id) }),
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => qualityCertService.remove(cert.id),
    onSuccess: () => { toast.success(`Sertifika No. ${cert.cert_no} silindi`); qc.invalidateQueries({ queryKey: certKey(cert.trade_file_id) }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const saveTemplate = useMutation({
    mutationFn: () => qualityCertService.saveAsTemplate(cert.product_id!, cert),
    onSuccess: () => toast.success('Parametre ve normlar ürün şablonu olarak kaydedildi'),
    onError: (e: Error) => toast.error(e.message),
  });

  const params = cert.parameters ?? [];
  const setParam = (i: number, key: keyof QcParameter, v: string) =>
    save.mutate({ parameters: params.map((p, j) => (j === i ? { ...p, [key]: v } : p)) });
  const warnings = certWarnings(cert, { invoiceNetKg: refNetKg, hsCode: productHs });

  const th = 'px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-gray-400';

  return (
    <div className="border border-[#F0EEEA] rounded-xl overflow-hidden">
      {/* Başlık satırı */}
      <div className="px-4 py-2.5 bg-gray-50/70 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-bold text-gray-900">No.</span>
          <div className="w-20">
            <Cell
              value={cert.cert_no}
              disabled={locked}
              numeric
              onCommit={v => { const n = parseInt(v, 10); if (n > 0) save.mutate({ cert_no: n }); else toast.error('Geçersiz numara'); }}
            />
          </div>
          <div className="w-32">
            <input
              type="date"
              value={cert.cert_date}
              disabled={locked}
              onChange={e => e.target.value && save.mutate({ cert_date: e.target.value })}
              className="w-full bg-gray-50 rounded-md px-2 h-7 text-[12px] font-semibold text-gray-900 outline-none focus:ring-1 focus:ring-gray-300 disabled:opacity-70"
            />
          </div>
          <span className={cn(
            'px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider',
            cert.doc_status === 'approved' ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500',
          )}>
            {cert.doc_status === 'approved' ? 'Onaylı' : 'Taslak'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={onPrint} className="h-7 px-2.5 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 text-[11px] font-semibold text-gray-700 flex items-center gap-1.5">
            <HugeiconsIcon icon={PrinterIcon} size={13} /> Yazdır
          </button>
          {writable && (
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate({ doc_status: cert.doc_status === 'approved' ? 'draft' : 'approved' })}
              className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
              style={{ background: cert.doc_status === 'approved' ? '#6b7280' : PRIMARY_ACTION }}
            >
              {cert.doc_status === 'approved' ? 'Taslağa Al' : 'Onayla'}
            </button>
          )}
          {writable && !locked && canSaveTemplate && (
            <button
              type="button"
              disabled={saveTemplate.isPending}
              onClick={() => saveTemplate.mutate()}
              title="Standart, ürün adı, ambalaj ve parametre/norm listesini bu ürünün şablonu yapar (gerçek değerler kaydedilmez)"
              className="text-[11px] font-semibold text-gray-500 hover:text-gray-700 transition-colors px-2 py-1 rounded-lg hover:bg-gray-100"
            >
              Şablon olarak kaydet
            </button>
          )}
          {writable && !locked && (
            <button
              type="button"
              disabled={remove.isPending}
              onClick={() => { if (confirm(`Sertifika No. ${cert.cert_no} silinsin mi?`)) remove.mutate(); }}
              className="text-[11px] text-gray-400 hover:text-red-500 transition-colors px-2 py-1 rounded-lg hover:bg-red-50"
            >
              Sil
            </button>
          )}
        </div>
      </div>

      {/* Uyarılar */}
      {warnings.length > 0 && (
        <div className="mx-4 mt-3 rounded-lg bg-amber-50 border border-amber-100 px-3 py-2 space-y-0.5">
          {warnings.map(w => (
            <div key={w} className="flex items-start gap-1.5 text-[11px] text-amber-800">
              <HugeiconsIcon icon={Alert02Icon} size={12} className="mt-0.5 shrink-0" /> {w}
            </div>
          ))}
        </div>
      )}

      {/* Bilgi alanları */}
      <div className="px-4 py-2 grid grid-cols-1 md:grid-cols-2 md:gap-x-8">
        <Field label="Importer"><Cell value={cert.importer} disabled={locked} onCommit={v => save.mutate({ importer: v })} /></Field>
        <Field label="Product Name"><Cell value={cert.product_name} disabled={locked} onCommit={v => save.mutate({ product_name: v })} /></Field>
        <Field label="Standard"><Cell value={cert.standard} disabled={locked} placeholder="GOST 2210-73" onCommit={v => save.mutate({ standard: v })} /></Field>
        <Field label="HS Code"><Cell value={cert.hs_code} disabled={locked} onCommit={v => save.mutate({ hs_code: v })} /></Field>
        <Field label="Net Weight (kg)">
          <div className="flex items-center gap-1.5">
            <Cell value={cert.net_weight_kg} disabled={locked} numeric placeholder="kg veya ton" onCommit={v => save.mutate({ net_weight_kg: num(v) })} />
            {!locked && refNetKg > 0 && Number(cert.net_weight_kg) !== refNetKg && (
              <button
                type="button"
                onClick={() => save.mutate({ net_weight_kg: refNetKg })}
                title="Fatura / konteyner toplamından al"
                className="shrink-0 text-[10px] font-semibold text-gray-400 hover:text-gray-700 px-1"
              >
                ← {refNetKg.toLocaleString('tr-TR')}
              </button>
            )}
          </div>
        </Field>
        <Field label="Batch No."><Cell value={cert.batch_no} disabled={locked} placeholder="ACL126G001" onCommit={v => save.mutate({ batch_no: v })} /></Field>
        <Field label="Packing"><Cell value={cert.packing} disabled={locked} onCommit={v => save.mutate({ packing: v })} /></Field>
        <Field label="Manufacturing Date"><Cell value={cert.manufacturing_date} disabled={locked} placeholder="July 2026" onCommit={v => save.mutate({ manufacturing_date: v })} /></Field>
      </div>

      {/* Parametreler */}
      <div className="px-4 pb-3">
        {/* Mobil: parametre başına bir satır, yalnız gerçek değer girilir (ad / norm şablondan gelir) */}
        <div className="md:hidden divide-y divide-gray-50 rounded-lg border border-[#F0EEEA]">
          {params.map((p, i) => (
            <div key={i} className={cn('px-3 py-2.5 space-y-1.5', checkParameter(p) === 'fail' && 'bg-amber-50/50')}>
              <div className="flex items-start gap-2">
                <span className="text-[11px] text-gray-400 w-4 shrink-0">{i + 1}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold text-gray-900 leading-snug">{p.name || '—'}</div>
                  <div className="text-[11px] text-gray-400">Norm: {p.norm || '—'}</div>
                </div>
                <CheckIcon p={p} />
              </div>
              <Cell value={p.actual} disabled={locked} placeholder="Gerçek değer" className="h-10 text-[14px]" onCommit={v => setParam(i, 'actual', v)} />
            </div>
          ))}
          {params.length === 0 && <div className="px-3 py-4 text-center text-[11px] text-gray-400">Parametre yok — masaüstünden ekleyin.</div>}
        </div>
        <div className="hidden md:block overflow-x-auto rounded-lg border border-[#F0EEEA]">
          <table className="w-full min-w-[720px] text-[12px]">
            <thead>
              <tr className="bg-gray-50/70">
                <th className={cn(th, 'w-8 text-left')}>#</th>
                <th className={cn(th, 'text-left')}>Parametre</th>
                <th className={cn(th, 'text-left w-[26%]')}>Norm</th>
                <th className={cn(th, 'text-left w-[18%]')}>Gerçek Değer</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {params.map((p, i) => (
                <tr key={i} className={cn('border-t border-gray-50', checkParameter(p) === 'fail' && 'bg-amber-50/50')}>
                  <td className="px-2 py-1 text-[11px] text-gray-400">{i + 1}</td>
                  <td className="px-1 py-1"><Cell value={p.name} disabled={locked} multiline={p.name.length > 50} className="font-medium" onCommit={v => setParam(i, 'name', v)} /></td>
                  <td className="px-1 py-1"><Cell value={p.norm} disabled={locked} multiline={p.norm.length > 30} className="font-medium" onCommit={v => setParam(i, 'norm', v)} /></td>
                  <td className="px-1 py-1"><Cell value={p.actual} disabled={locked} placeholder="—" onCommit={v => setParam(i, 'actual', v)} /></td>
                  <td className="px-1 py-1">
                    <div className="flex items-center justify-end gap-1">
                      <CheckIcon p={p} />
                      {!locked && (
                        <button
                          type="button"
                          onClick={() => save.mutate({ parameters: params.filter((_, j) => j !== i) })}
                          className="p-0.5 rounded text-gray-300 hover:text-red-500"
                          title="Satırı sil"
                        >
                          <HugeiconsIcon icon={Cancel01Icon} size={12} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {params.length === 0 && (
                <tr><td colSpan={5} className="px-3 py-4 text-center text-[11px] text-gray-400">Parametre yok — satır ekleyin; sonra "Şablon olarak kaydet" ile bu ürün için saklayın.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {!locked && (
          <button
            type="button"
            onClick={() => save.mutate({ parameters: [...params, { name: '', norm: '', actual: '' }] })}
            className="hidden md:flex mt-2 text-[11px] font-semibold text-gray-500 hover:text-gray-700 px-2 py-1 rounded-lg hover:bg-gray-50 items-center gap-1"
          >
            <HugeiconsIcon icon={Add01Icon} size={12} /> Parametre ekle
          </button>
        )}
        <div className="mt-2">
          <Field label="Sonuç cümlesi">
            <Cell value={cert.conclusion} disabled={locked} multiline onCommit={v => save.mutate({ conclusion: v })} />
          </Field>
        </div>
      </div>
    </div>
  );
}

export function QualityCertificateCard({ file, writable }: { file: TradeFile; writable: boolean }) {
  const qc = useQueryClient();
  const { data: settings } = useSettings();
  const { data: plan } = useTransportPlan(file.id);
  const { data: certs = [] } = useQuery({ queryKey: certKey(file.id), queryFn: () => qualityCertService.listByFile(file.id) });
  const { data: product } = useQuery({
    queryKey: ['product-coa', file.product_id],
    queryFn: () => qualityCertService.loadProduct(file.product_id),
    enabled: !!file.product_id,
  });

  // Karşılaştırma için net ağırlık: ticari fatura → konteyner toplamı → dosya tonajı
  const inv = (file.invoices ?? []).find(i => i.invoice_type === 'commercial');
  const containerNet = (plan?.transport_plates ?? [])
    .filter(p => p.plate_status !== 'cancelled')
    .reduce((s, p) => s + (Number(p.net_weight_kg) || 0), 0);
  const refNetKg = Math.round(
    (Number(inv?.quantity_admt) || 0) * 1000 || containerNet || (Number(file.tonnage_mt) || 0) * 1000,
  );

  const create = useMutation({
    mutationFn: () => qualityCertService.createForFile(file, settings, { netWeightKg: refNetKg || null }),
    onSuccess: c => {
      toast.success(`Sertifika No. ${c.cert_no} oluşturuldu${c.parameters.length ? '' : ' — bu ürün için şablon yok, parametreleri girin'}`);
      qc.invalidateQueries({ queryKey: certKey(file.id) });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const hasTemplate = (product?.coa_template?.parameters?.length ?? 0) > 0;

  return (
    <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      <div className="px-6 py-3.5 border-b border-[#F4F2EE] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={Certificate01Icon} size={16} className="text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Kalite Sertifikası</span>
          {certs.length > 0 && <span className="text-[11px] text-gray-300">· {certs.length}</span>}
        </div>
        {writable && (
          <button
            type="button"
            disabled={create.isPending}
            onClick={() => create.mutate()}
            className="h-8 px-3.5 rounded-lg text-white text-[12px] font-semibold flex items-center gap-1.5 hover:opacity-90 transition-opacity disabled:opacity-50"
            style={{ background: PRIMARY_ACTION }}
          >
            <HugeiconsIcon icon={Add01Icon} size={13} /> {create.isPending ? 'Oluşturuluyor…' : 'Yeni Sertifika'}
          </button>
        )}
      </div>

      <div className="px-6 py-4 space-y-4">
        {certs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-6 text-gray-400">
            <HugeiconsIcon icon={Certificate01Icon} size={28} className="mb-2 opacity-30" />
            <p className="text-sm font-medium text-gray-500">Henüz kalite sertifikası yok</p>
            <p className="text-xs mt-1">
              {hasTemplate
                ? `"Yeni Sertifika" — ${product?.coa_template?.standard ?? ''} normları otomatik gelir, yalnız gerçek değerleri girin.`
                : 'Bu ürün için şablon yok; ilk sertifikada parametreleri girip "Şablon olarak kaydet" deyin.'}
            </p>
          </div>
        ) : (
          certs.map(c => (
            <CertEditor
              key={c.id}
              cert={c}
              writable={writable}
              refNetKg={refNetKg}
              productHs={product?.hs_code ?? ''}
              canSaveTemplate={!!c.product_id}
              onPrint={() => settings && printQualityCert(c, settings, { customerName: file.customer?.name ?? '', fileNo: file.file_no })}
            />
          ))
        )}
      </div>
    </div>
  );
}
