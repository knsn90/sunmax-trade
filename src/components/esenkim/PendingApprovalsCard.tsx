/**
 * Esenkim (export_container profili) — Onay Bekleyenler.
 * Dosyadaki tüm taslakları (Commercial Invoice, Packing List, kalite sertifikası, tahsilat) tek listede toplar;
 * Claude Code'un açtıklarını işaretler, onay öncesi eksikleri yazar ve onayı buradan verdirir.
 * Taslak yoksa hiç görünmez. SUNPLUS'ta render edilmez.
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { TradeFile, Transaction } from '@/types/database';
import { useEsenkimPaymentPlan } from '@/hooks/useEsenkimPaymentPlan';
import { useCanApprove } from '@/hooks/useApproval';
import { qualityCertService } from '@/services/qualityCertService';
import { ApprovalActions } from '@/components/ui/ApprovalActions';
import { fCurrency, fDate } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { HugeiconsIcon } from '@hugeicons/react';
import { CheckmarkBadge02Icon, Alert02Icon } from '@hugeicons/core-free-icons';
import { toast } from 'sonner';
import type { CurrencyCode } from '@/types/enums';

interface Item {
  key: string;
  kind: string;
  title: string;
  sub: string;
  warnings: string[];
  claude: boolean;
  action: React.ReactNode;
}

export function PendingApprovalsCard({ file, writable }: { file: TradeFile; writable: boolean }) {
  const qc = useQueryClient();
  const canApprove = useCanApprove();
  const { receipts } = useEsenkimPaymentPlan(file);
  const { data: certs = [] } = useQuery({ queryKey: ['quality-certs', file.id], queryFn: () => qualityCertService.listByFile(file.id) });

  const approveCert = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'approved' | 'draft' }) => qualityCertService.update(id, { doc_status: status }),
    onSuccess: (_, v) => {
      qc.invalidateQueries({ queryKey: ['quality-certs', file.id] });
      if (v.status === 'approved') {
        toast.success('Sertifika onaylandı', { action: { label: 'Geri al', onClick: () => approveCert.mutate({ id: v.id, status: 'draft' }) } });
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const items: Item[] = [];

  for (const inv of (file.invoices ?? []).filter(i => i.invoice_type === 'commercial' && i.doc_status !== 'approved')) {
    const w: string[] = [];
    if (inv.export_meta && !inv.export_meta.bank) w.push('banka bloğu boş');
    if (!(Number(inv.total) > 0)) w.push('tutar yok');
    items.push({
      key: inv.id, kind: 'Ticari fatura', title: inv.invoice_no,
      sub: `${fDate(inv.invoice_date)} · ${fCurrency(Number(inv.total) || 0, (inv.currency ?? 'USD') as CurrencyCode)}`,
      warnings: w, claude: inv.created_via === 'claude_code',
      action: <ApprovalActions table="invoices" id={inv.id} currentStatus={inv.doc_status ?? 'draft'} />,
    });
  }
  for (const pl of (file.packing_lists ?? []).filter(p => p.doc_status !== 'approved')) {
    items.push({
      key: pl.id, kind: 'Ambalaj listesi', title: pl.packing_list_no,
      sub: `${fDate(pl.pl_date)} · ${pl.total_reels ?? 0} kap · brüt ${(Number(pl.total_gross_kg) || 0).toLocaleString('tr-TR')} kg`,
      warnings: [], claude: pl.created_via === 'claude_code',
      action: <ApprovalActions table="packing_lists" id={pl.id} currentStatus={pl.doc_status ?? 'draft'} />,
    });
  }
  for (const c of certs.filter(c => c.doc_status !== 'approved')) {
    const empty = (c.parameters ?? []).filter(p => !String(p.actual ?? '').trim()).length;
    const w: string[] = [];
    if (empty) w.push(`${empty} parametrede gerçek değer yok`);
    if (!c.batch_no) w.push('parti no yok');
    items.push({
      key: c.id, kind: 'Kalite sertifikası', title: `No. ${c.cert_no}`,
      sub: `${fDate(c.cert_date)}${c.batch_no ? ` · parti ${c.batch_no}` : ''}`,
      warnings: w, claude: c.created_via === 'claude_code',
      action: writable ? (
        <button type="button" disabled={approveCert.isPending} onClick={() => approveCert.mutate({ id: c.id, status: 'approved' })}
          className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50">
          Onayla
        </button>
      ) : null,
    });
  }
  for (const t of receipts.filter((t: Transaction) => t.doc_status !== 'approved')) {
    items.push({
      key: t.id, kind: 'Tahsilat', title: t.description ?? 'Tahsilat',
      sub: `${fDate(t.transaction_date)} · ${fCurrency(Number(t.amount) || 0, t.currency as CurrencyCode)}${t.reference_no ? ` · ${t.reference_no}` : ''}`,
      warnings: [], claude: t.created_via === 'claude_code',
      action: <ApprovalActions table="transactions" id={t.id} currentStatus={t.doc_status ?? 'draft'} />,
    });
  }

  if (items.length === 0) return null;

  return (
    <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      <div className="px-6 py-3.5 border-b border-[#F4F2EE] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={CheckmarkBadge02Icon} size={16} className="text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Onay Bekleyenler</span>
          <span className="text-[11px] text-amber-600">· {items.length} taslak</span>
        </div>
        {!canApprove && <span className="text-[11px] text-gray-400">Onay yönetici / müdür yetkisi ister</span>}
      </div>
      <div className="divide-y divide-gray-50">
        {items.map(it => (
          <div key={it.key} className="flex items-center gap-3 px-6 py-2.5">
            <span className="w-28 shrink-0 text-[10px] font-semibold uppercase tracking-wider text-gray-400">{it.kind}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-gray-900 truncate">{it.title}</span>
                {it.claude && <span className="rounded-full bg-violet-50 px-1.5 text-[9px] font-bold uppercase tracking-wider text-violet-600 shrink-0">Claude Code</span>}
              </div>
              <div className="text-[11px] text-gray-400 truncate">{it.sub}</div>
              {it.warnings.length > 0 && (
                <div className={cn('mt-0.5 flex items-center gap-1 text-[11px] text-amber-700')}>
                  <HugeiconsIcon icon={Alert02Icon} size={11} className="shrink-0" /> Onaydan önce: {it.warnings.join(' · ')}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">{it.action}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
