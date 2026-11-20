/**
 * Esenkim (export_container profili) — Belge Girişi kartı (Faz 5).
 * YALNIZ bu profilde gösterilir; SUNPLUS'ta render edilmez.
 *
 *  Belge yükle (SWB/B/L, dekont, yükleme fotoğrafı…) → dosyanın Dropbox klasörüne → Claude okur →
 *  "Sistemde / Belgede / Uygula?" tablosu → seçilenler sisteme yazılır. Dekontta taslak tahsilat.
 *  Altta beklenen belge seti (eksik belge listesi).
 */
import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TradeFile, TradeFileAttachment } from '@/types/database';
import { useTradeFileAttachments } from '@/hooks/useTradeFileAttachments';
import { useTransportPlan } from '@/hooks/useTransportPlan';
import { useExchangeRates } from '@/hooks/useExchangeRate';
import { useBankAccounts } from '@/hooks/useSettings';
import { useEsenkimPaymentPlan } from '@/hooks/useEsenkimPaymentPlan';
import { tradeFileKeys } from '@/hooks/useTradeFiles';
import { qualityCertService } from '@/services/qualityCertService';
import { uploadIntakeFile, extractDocument, saveExtraction, setDocKind, applyDiff, type ExtractContext } from '@/services/docIntakeService';
import { createDraftReceipt } from '@/services/esenkimReceiptService';
import {
  DOC_KINDS, DOC_KIND_LABEL, buildDiff, expectedDocs, type DocExtraction, type DocKind, type DiffRow,
} from '@/lib/esenkim/docIntake';
import { matchReceipt } from '@/lib/esenkim/paymentPlan';
import { formatContainerNo } from '@/lib/esenkim/containerNo';
import { fCurrency, fDate } from '@/lib/formatters';
import { PRIMARY_ACTION } from '@/lib/colors';
import { cn } from '@/lib/utils';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Alert02Icon, CheckmarkCircle02Icon, FileUploadIcon, AiMagicIcon, Tick02Icon, Cancel01Icon, LinkSquare02Icon,
} from '@hugeicons/core-free-icons';
import { toast } from 'sonner';

type JobStatus = 'upload' | 'read' | 'done' | 'error';
interface Job { key: string; name: string; status: JobStatus; error?: string }

const JOB_LABEL: Record<JobStatus, string> = { upload: 'Yükleniyor…', read: 'AI okuyor…', done: 'Okundu', error: 'Hata' };

export function DocumentIntakeCard({ file, writable, onLinkFolder }: { file: TradeFile; writable: boolean; onLinkFolder?: () => void }) {
  const qc = useQueryClient();
  const { data: attachments = [] } = useTradeFileAttachments(file.id);
  const { data: tplan } = useTransportPlan(file.id);
  const { data: certs = [] } = useQuery({ queryKey: ['quality-certs', file.id], queryFn: () => qualityCertService.listByFile(file.id) });
  const { data: rates } = useExchangeRates();
  const { data: banks = [] } = useBankAccounts();
  const { plan, rate: advRate, proforma, invoice, receipts } = useEsenkimPaymentPlan(file);

  const plates = (tplan?.transport_plates ?? []).filter(p => p.plate_status !== 'cancelled');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['trade-file-attachments', file.id] });

  const ctx: ExtractContext = {
    fileNo: file.file_no,
    customer: file.customer?.name ?? '',
    containers: plates.map(p => p.plate_no),
    expectedAmount: [plan.advance, plan.balance].filter(s => s && s.open > 0).map(s => `${s!.key} ${s!.open} ${plan.currency}`).join('; ') || undefined,
  };

  const setJob = (key: string, v: Partial<Job>) => setJobs(js => js.map(j => (j.key === key ? { ...j, ...v } : j)));

  async function processOne(f: File, key: string) {
    try {
      const att = await uploadIntakeFile(file, f);
      await invalidate();
      const canRead = f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || f.type.startsWith('image/');
      if (!canRead) { setJob(key, { status: 'done' }); return; }
      setJob(key, { status: 'read' });
      const x = await extractDocument(f, ctx);
      await saveExtraction(att.id, x);
      await invalidate();
      setJob(key, { status: 'done' });
      setReviewId(att.id);
    } catch (e) {
      setJob(key, { status: 'error', error: (e as Error).message });
    }
  }

  function handleFiles(list: FileList | null) {
    if (!list?.length) return;
    if (!file.dropbox_folder_path) { toast.error('Önce dosyaya Dropbox klasörü bağlayın'); onLinkFolder?.(); return; }
    const arr = Array.from(list);
    const newJobs = arr.map((f, i) => ({ key: `${Date.now()}-${i}`, name: f.name, status: 'upload' as JobStatus }));
    setJobs(js => [...newJobs, ...js].slice(0, 12));
    // Sırayla işle (AI çağrılarını paralel yığmamak için)
    (async () => { for (let i = 0; i < arr.length; i++) await processOne(arr[i], newJobs[i].key); })();
  }

  // Yeniden oku: dosyayı Dropbox'tan indirmek yerine kullanıcıdan tekrar seçmesini iste
  const rereadRef = useRef<HTMLInputElement>(null);
  const [rereadId, setRereadId] = useState<string | null>(null);
  async function reread(f: File) {
    if (!rereadId) return;
    const id = rereadId;
    setRereadId(null);
    const t = toast.loading('AI okuyor…');
    try {
      const x = await extractDocument(f, ctx);
      await saveExtraction(id, x);
      await invalidate();
      setReviewId(id);
      toast.success('Okundu', { id: t });
    } catch (e) {
      toast.error((e as Error).message, { id: t });
    }
  }

  const intake = attachments.filter(a => a.doc_kind || a.extracted);
  const others = attachments.filter(a => !a.doc_kind && !a.extracted);
  const kinds = new Set(attachments.map(a => a.doc_kind).filter(Boolean) as string[]);

  const docs = expectedDocs({
    incoterms: file.incoterms,
    transportMode: file.transport_mode,
    hasProforma: (file.proformas ?? []).length > 0,
    hasCommercialInvoice: (file.invoices ?? []).some(i => i.invoice_type === 'commercial'),
    hasPackingList: (file.packing_lists ?? []).length > 0,
    hasQualityCert: certs.length > 0,
    advanceDue: !!plan.advance,
    advancePaid: plan.advance?.status === 'paid',
    balancePaid: plan.balance?.status === 'paid',
    kinds,
  });
  const missing = docs.filter(d => !d.done).length;

  const reviewAtt = attachments.find(a => a.id === reviewId) ?? null;

  return (
    <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      <div className="px-6 py-3.5 border-b border-[#F4F2EE] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={FileUploadIcon} size={16} className="text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Belge Girişi</span>
          <span className={cn('text-[11px]', missing ? 'text-amber-600' : 'text-green-600')}>
            · {missing ? `${missing} eksik belge` : 'belge seti tamam'}
          </span>
        </div>
      </div>

      {/* Yükleme alanı */}
      {writable && (
        <div className="px-6 pt-4">
          {!file.dropbox_folder_path ? (
            <div className="flex items-center gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-[12px] text-amber-800">
              <HugeiconsIcon icon={Alert02Icon} size={14} className="shrink-0" />
              <span className="flex-1">Belgeler bu satışın Dropbox klasörüne kaydedilir — önce klasörü bağlayın.</span>
              {onLinkFolder && (
                <button type="button" onClick={onLinkFolder}
                  className="h-7 px-3 rounded-lg bg-white text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100 shrink-0">
                  Klasör bağla
                </button>
              )}
            </div>
          ) : (
            <div
              onDragOver={e => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={e => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files); }}
              onClick={() => inputRef.current?.click()}
              className={cn(
                'cursor-pointer rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors',
                dragOver ? 'border-blue-300 bg-blue-50/40' : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50/60',
              )}
            >
              <div className="flex items-center justify-center gap-2 text-[13px] font-semibold text-gray-700">
                <HugeiconsIcon icon={AiMagicIcon} size={16} className="text-gray-400" />
                Belge yükle — SWB / B/L, dekont, yükleme fotoğrafı…
              </div>
              <div className="mt-1 text-[11px] text-gray-400">PDF ve fotoğraflar AI ile okunur, farklar onayınıza sunulur. Dosyalar Dropbox klasörüne kaydedilir.</div>
              <input ref={inputRef} type="file" multiple accept="application/pdf,image/*,.xlsx,.xls,.doc,.docx" className="hidden"
                onChange={e => { handleFiles(e.target.files); e.target.value = ''; }} />
            </div>
          )}
          {jobs.length > 0 && (
            <div className="mt-2 space-y-1">
              {jobs.map(j => (
                <div key={j.key} className="flex items-center gap-2 text-[11px]">
                  {j.status === 'upload' || j.status === 'read'
                    ? <div className="w-3 h-3 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
                    : j.status === 'done'
                      ? <HugeiconsIcon icon={Tick02Icon} size={12} className="text-green-600" />
                      : <HugeiconsIcon icon={Cancel01Icon} size={12} className="text-red-500" />}
                  <span className="font-semibold text-gray-700 truncate max-w-[260px]">{j.name}</span>
                  <span className={cn(j.status === 'error' ? 'text-red-500' : 'text-gray-400')}>{j.error ?? JOB_LABEL[j.status]}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* İnceleme */}
      {reviewAtt?.extracted && (
        <ReviewPanel
          key={reviewAtt.id + (reviewAtt.extracted_at ?? '')}
          att={reviewAtt}
          file={file}
          plates={plates}
          writable={writable}
          onClose={() => setReviewId(null)}
          onApplied={async () => {
            await Promise.all([
              invalidate(),
              qc.invalidateQueries({ queryKey: tradeFileKeys.all }),
              qc.invalidateQueries({ queryKey: ['transport_plan', file.id] }),
            ]);
          }}
          receiptCtx={{
            plan, advRate, proformaNo: proforma?.proforma_no, invoiceNo: invoice?.invoice_no,
            existing: receipts.map(r => ({ amount: Number(r.amount) || 0, reference: r.reference_no ?? '', date: r.transaction_date })),
            rateOf: (c: string) => (c === 'USD' ? 1 : Number(rates?.rates?.[c]) || 0),
            banks,
            onCreated: () => qc.invalidateQueries({ queryKey: ['transactions'] }),
          }}
        />
      )}

      {/* Belgeler */}
      {intake.length > 0 && (
        <div className="px-6 pt-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">Gelen belgeler</div>
          <div className="divide-y divide-gray-50 rounded-xl ring-1 ring-gray-100 overflow-hidden">
            {intake.map(a => (
              <IntakeRow key={a.id} a={a} writable={writable} active={a.id === reviewId}
                onReview={() => setReviewId(a.id)}
                onReread={() => { setRereadId(a.id); toast.info(`"${a.name}" dosyasını bilgisayarınızdan seçin — yalnız AI okuması yenilenir, Dropbox'a tekrar yüklenmez.`); rereadRef.current?.click(); }}
                onKind={async k => { await setDocKind(a.id, k); await invalidate(); }} />
            ))}
          </div>
        </div>
      )}
      {writable && others.length > 0 && (
        <div className="px-6 pt-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1.5">
            Türü işaretlenmemiş ekler · eksik belge listesine sayılması için türünü seçin
          </div>
          <div className="divide-y divide-gray-50 rounded-xl ring-1 ring-gray-100 overflow-hidden">
            {others.map(o => (
              <div key={o.id} className="flex items-center gap-3 px-3.5 py-2">
                <span className="flex-1 min-w-0 truncate text-[12px] text-gray-700">{o.name}</span>
                <select value="" aria-label={`${o.name} belge türü`}
                  onChange={async e => { if (e.target.value) { await setDocKind(o.id, e.target.value as DocKind); await invalidate(); } }}
                  className="h-7 rounded-lg bg-gray-50 px-2 text-[11px] font-semibold text-gray-500 outline-none ring-1 ring-gray-100">
                  <option value="">Tür seç…</option>
                  {DOC_KINDS.map(k => <option key={k} value={k}>{DOC_KIND_LABEL[k]}</option>)}
                </select>
              </div>
            ))}
          </div>
        </div>
      )}
      <input ref={rereadRef} type="file" accept="application/pdf,image/*" className="hidden"
        onChange={e => { const f = e.target.files?.[0]; if (f) reread(f); e.target.value = ''; }} />

      {/* Beklenen belge seti */}
      <div className="px-6 py-4">
        <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-2">
          Belge seti · {(file.incoterms ?? '').toUpperCase() || '—'}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {docs.map(d => (
            <span key={d.key} className={cn(
              'inline-flex items-center gap-1 rounded-full px-2.5 h-6 text-[10px] font-semibold',
              d.done ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700',
            )}>
              <span className={cn('w-1.5 h-1.5 rounded-full', d.done ? 'bg-green-400' : 'bg-amber-400')} />
              {d.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function IntakeRow({ a, writable, active, onReview, onReread, onKind }: {
  a: TradeFileAttachment; writable: boolean; active: boolean;
  onReview: () => void; onReread: () => void; onKind: (k: DocKind | null) => void;
}) {
  const x = a.extracted as unknown as DocExtraction | null;
  return (
    <div className={cn('flex items-center gap-3 px-3.5 py-2.5', active && 'bg-gray-50/80')}>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-semibold text-gray-900 truncate">{a.name}</span>
          {a.dropbox_url && (
            <a href={a.dropbox_url} target="_blank" rel="noreferrer" className="text-gray-300 hover:text-gray-500" title="Dropbox'ta aç">
              <HugeiconsIcon icon={LinkSquare02Icon} size={12} />
            </a>
          )}
          {a.created_via === 'claude_code' && (
            <span className="rounded-full bg-violet-50 px-1.5 text-[9px] font-bold uppercase tracking-wider text-violet-600">Claude Code</span>
          )}
          {a.applied_at && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-green-700">
              <HugeiconsIcon icon={CheckmarkCircle02Icon} size={11} /> Uygulandı
            </span>
          )}
        </div>
        <div className="text-[11px] text-gray-400 truncate">{x?.summary || fDate(a.created_at)}</div>
      </div>
      {writable ? (
        <select value={a.doc_kind ?? ''} onChange={e => onKind((e.target.value || null) as DocKind | null)}
          className="h-7 rounded-lg bg-gray-50 px-2 text-[11px] font-semibold text-gray-600 outline-none ring-1 ring-gray-100">
          <option value="">—</option>
          {DOC_KINDS.map(k => <option key={k} value={k}>{DOC_KIND_LABEL[k]}</option>)}
        </select>
      ) : (
        <span className="text-[10px] font-semibold text-gray-500">{a.doc_kind ? DOC_KIND_LABEL[a.doc_kind as DocKind] : '—'}</span>
      )}
      {x && <button type="button" onClick={onReview} className="text-[11px] font-semibold text-gray-500 hover:text-gray-800 px-2 py-1 rounded-lg hover:bg-gray-100">İncele</button>}
      {writable && <button type="button" onClick={onReread} className="text-[11px] font-semibold text-gray-400 hover:text-gray-700 px-2 py-1 rounded-lg hover:bg-gray-100" title="Dosyayı seçip AI ile yeniden okut">Yeniden oku</button>}
    </div>
  );
}

interface ReceiptCtx {
  plan: ReturnType<typeof useEsenkimPaymentPlan>['plan'];
  advRate: number;
  proformaNo?: string | null;
  invoiceNo?: string | null;
  existing: { amount: number; reference: string; date: string }[];
  rateOf: (c: string) => number;
  banks: ReturnType<typeof useBankAccounts>['data'] & object;
  onCreated: () => void;
}

function ReviewPanel({ att, file, plates, writable, onClose, onApplied, receiptCtx }: {
  att: TradeFileAttachment;
  file: TradeFile;
  plates: { id: string; plate_no: string; seal_no?: string | null; gross_weight_kg?: number | null; truck_plate?: string | null; container_type?: string | null }[];
  writable: boolean;
  onClose: () => void;
  onApplied: () => Promise<void>;
  receiptCtx: ReceiptCtx;
}) {
  const x = att.extracted as unknown as DocExtraction;
  const { rows, notes } = useMemo(() => buildDiff({
    bl_number: file.bl_number, shipped_on_board_date: file.shipped_on_board_date, vessel_name: file.vessel_name,
    voyage_no: file.voyage_no, booking_no: file.booking_no, carrier_name: file.carrier_name,
    port_of_loading: file.port_of_loading, port_of_discharge: file.port_of_discharge, etd: file.etd,
  }, plates, x), [file, plates, x]);
  const [sel, setSel] = useState<Record<string, boolean>>(() => Object.fromEntries(rows.map(r => [r.id, r.apply])));
  const [busy, setBusy] = useState(false);

  async function apply() {
    const chosen: DiffRow[] = rows.filter(r => sel[r.id]);
    if (!chosen.length) { toast.info('Seçili alan yok'); return; }
    setBusy(true);
    try {
      const n = await applyDiff(file.id, att.id, chosen);
      await onApplied();
      toast.success(`${n} alan güncellendi`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const isReceipt = x.doc_kind === 'payment_receipt';

  return (
    <div className="mx-6 mt-4 rounded-xl ring-1 ring-gray-200 overflow-hidden">
      <div className="flex items-center justify-between gap-3 bg-gray-50/80 px-4 py-2.5">
        <div className="min-w-0">
          <div className="text-[12px] font-bold text-gray-900 truncate">
            {DOC_KIND_LABEL[x.doc_kind]} <span className="font-normal text-gray-400">· {att.name}</span>
          </div>
          <div className="text-[11px] text-gray-500 truncate">{x.summary}{x.confidence < 0.6 ? ' · düşük güven, kontrol edin' : ''}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="İncelemeyi kapat" className="text-gray-400 hover:text-gray-700"><HugeiconsIcon icon={Cancel01Icon} size={14} /></button>
      </div>

      {notes.length > 0 && (
        <div className="px-4 pt-3 space-y-1">
          {notes.map((n, i) => (
            <div key={i} className={cn('flex items-start gap-1.5 text-[11px]', n.level === 'warn' ? 'text-amber-700' : 'text-gray-500')}>
              <HugeiconsIcon icon={n.level === 'warn' ? Alert02Icon : CheckmarkCircle02Icon} size={12} className="mt-px shrink-0" />
              {n.text}
            </div>
          ))}
        </div>
      )}

      {isReceipt ? (
        <ReceiptReview x={x} file={file} writable={writable} ctx={receiptCtx} attName={att.name} />
      ) : rows.length > 0 ? (
        <>
          {rows.some(r => r.conflict) && (
            <div className="mx-4 mt-3 flex items-center gap-1.5 text-[11px] text-amber-700">
              <span className="inline-block w-3 h-3 rounded-sm bg-amber-100" />
              Sistemde dolu ve belgeden farklı — işaretli değil; işaretlerseniz belgedeki değer üzerine yazılır.
            </div>
          )}
          <table className="w-full mt-2">
            <thead>
              <tr className="border-b border-gray-100">
                <th className="w-8" />
                <th className="px-2 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-400">Alan</th>
                <th className="px-2 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-400">Sistemde</th>
                <th className="px-2 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-400">Belgede</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className={cn('border-b border-gray-50', r.conflict && 'bg-amber-50/40')}>
                  <td className="pl-4 py-2">
                    <input type="checkbox" aria-label={`${r.label} uygula`} disabled={!writable} checked={!!sel[r.id]} onChange={e => setSel(s => ({ ...s, [r.id]: e.target.checked }))} />
                  </td>
                  <td className="px-2 py-2 text-[12px] text-gray-500">{r.label}</td>
                  <td className="px-2 py-2 text-[12px] text-gray-400">{fmtVal(r.target, r.current) || '—'}</td>
                  <td className={cn('px-2 py-2 text-[12px] font-bold', r.conflict ? 'text-amber-700' : 'text-gray-900')}>{fmtVal(r.target, r.incoming)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {writable && (
            <div className="flex justify-end px-4 py-3">
              <button type="button" disabled={busy} onClick={apply}
                className="h-8 px-4 rounded-lg text-white text-[12px] font-semibold hover:opacity-90 disabled:opacity-50"
                style={{ background: PRIMARY_ACTION }}>
                {busy ? 'Uygulanıyor…' : `Seçilenleri uygula (${rows.filter(r => sel[r.id]).length})`}
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="px-4 py-3 text-[12px] text-gray-500">
          {att.applied_at ? 'Bu belgedeki bilgiler uygulandı.' : 'Sistemle fark yok — güncellenecek alan bulunmadı.'}
          {x.containers?.length ? <span className="text-gray-400"> · {x.containers.map(c => formatContainerNo(c.container_no ?? '')).join(', ')}</span> : null}
        </div>
      )}
    </div>
  );
}

function fmtVal(target: DiffRow['target'], v: string) {
  if (target.kind === 'file' && target.field === 'shipped_on_board_date' && /^\d{4}-\d{2}-\d{2}/.test(v)) return fDate(v);
  return v;
}

function ReceiptReview({ x, file, writable, ctx, attName }: { x: DocExtraction; file: TradeFile; writable: boolean; ctx: ReceiptCtx; attName: string }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const amount = Number(x.amount) || 0;
  const ccy = (x.currency ?? '').toUpperCase();
  const sameCcy = ccy === ctx.plan.currency;
  const m = amount > 0 && sameCcy ? matchReceipt(ctx.plan, amount) : null;
  const dup = ctx.existing.find(e => Math.abs(e.amount - amount) < 0.01 && (!x.reference || !e.reference || e.reference === x.reference));
  const bankList = ctx.banks ?? [];
  const bank = bankList.find(b => b.currency === ccy && b.is_default) ?? bankList.find(b => b.currency === ccy) ?? null;

  async function create() {
    setBusy(true);
    try {
      await createDraftReceipt({
        file, stage: m?.stage ?? 'balance', advanceRate: ctx.advRate, proformaNo: ctx.proformaNo, invoiceNo: ctx.invoiceNo,
        date: x.payment_date ?? new Date().toISOString().slice(0, 10),
        amount, currency: ccy, rate: ctx.rateOf(ccy),
        reference: x.reference ?? '', bank,
        fee: Number(x.bank_charge) || 0, feeCurrency: (x.bank_charge_currency ?? ccy).toUpperCase(), feeRate: ctx.rateOf((x.bank_charge_currency ?? ccy).toUpperCase()),
        notes: `Dekonttan: ${attName}${x.sender ? ` · gönderen ${x.sender}` : ''}`,
      });
      ctx.onCreated();
      setDone(true);
      toast.success('Tahsilat taslağı oluşturuldu — Muhasebe\'den onaylayın');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const kv = (l: string, v: string) => (
    <div className="flex justify-between items-center py-1.5 border-b border-dashed border-gray-100">
      <span className="text-[12px] text-gray-500">{l}</span>
      <span className="text-[13px] font-bold text-gray-900">{v || '—'}</span>
    </div>
  );

  return (
    <div className="px-4 py-3">
      {kv('Tutar', amount ? fCurrency(amount, ccy as never) : '')}
      {kv('Tarih', x.payment_date ? fDate(x.payment_date) : '')}
      {kv('Referans', x.reference ?? '')}
      {kv('Gönderen', x.sender ?? '')}
      {x.bank_charge ? kv('Banka masrafı', `${x.bank_charge} ${x.bank_charge_currency ?? ccy}`) : null}
      <div className="mt-2 text-[11px]">
        {!sameCcy && amount > 0 && <span className="text-amber-700">Dekont {ccy}, plan {ctx.plan.currency} — otomatik eşleşmez, Ödeme Planı'ndan elle girin.</span>}
        {m?.stage && <span className={m.exact ? 'text-green-700' : 'text-amber-700'}>
          {m.stage === 'advance' ? 'Peşinat' : 'Bakiye'} ile {m.exact ? 'tam eşleşiyor' : `eşleşiyor, fark ${fCurrency(Math.abs(m.diff), ccy as never)}`}
        </span>}
        {m && !m.stage && sameCcy && <span className="text-amber-700">Açık ödeme aşaması yok.</span>}
        {dup && <div className="text-amber-700 mt-1">Bu tutarda bir tahsilat zaten kayıtlı ({fDate(dup.date)}{dup.reference ? ` · ${dup.reference}` : ''}).</div>}
      </div>
      {writable && sameCcy && amount > 0 && (
        <div className="flex justify-end pt-3">
          <button type="button" disabled={busy || done} onClick={create}
            className="h-8 px-4 rounded-lg text-white text-[12px] font-semibold hover:opacity-90 disabled:opacity-50"
            style={{ background: PRIMARY_ACTION }}>
            {done ? 'Taslak oluşturuldu' : busy ? 'Oluşturuluyor…' : 'Taslak tahsilat oluştur'}
          </button>
        </div>
      )}
    </div>
  );
}
