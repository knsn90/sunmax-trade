/**
 * Esenkim (export_container profili) — Ödeme Planı kartı (Faz 4).
 * YALNIZ bu profilde gösterilir; SUNPLUS'ta render edilmez.
 *
 *  Peşinat = proforma × oran · Bakiye = ticari fatura − tahsil edilen peşinat.
 *  Tahsilatlar mevcut `transactions` (receipt) kayıtlarıdır; "Tahsilat Ekle" taslak receipt oluşturur
 *  (muhasebede onaylanır). Banka masrafı aynı kayıtta masraf alanına yazılır.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TradeFile, Transaction } from '@/types/database';
import type { CurrencyCode } from '@/types/enums';
import type { TransactionFormData } from '@/types/forms';
import { useTransactions } from '@/hooks/useTransactions';
import { useExchangeRates } from '@/hooks/useExchangeRate';
import { useBankAccounts } from '@/hooks/useSettings';
import { transactionService } from '@/services/transactionService';
import { OrderInfoRow } from '@/components/trade-files/OrderInfoRow';
import { buildPaymentPlan, matchReceipt, suggestedReceipt, type PlanStage } from '@/lib/esenkim/paymentPlan';
import { fCurrency, fDate, today } from '@/lib/formatters';
import { PRIMARY_ACTION } from '@/lib/colors';
import { cn } from '@/lib/utils';
import { HugeiconsIcon } from '@hugeicons/react';
import { Add01Icon, Alert02Icon, Money03Icon, Tick02Icon } from '@hugeicons/core-free-icons';
import { toast } from 'sonner';

const CCYS = ['USD', 'EUR', 'TRY', 'AED', 'GBP'] as const;

const STATUS_META: Record<PlanStage['status'], { dot: string; text: string; label: string }> = {
  paid:    { dot: 'bg-green-400', text: 'text-green-700', label: 'Tahsil edildi' },
  partial: { dot: 'bg-amber-400', text: 'text-amber-700', label: 'Kısmi' },
  open:    { dot: 'bg-blue-400',  text: 'text-blue-700',  label: 'Bekleniyor' },
  waiting: { dot: 'bg-gray-300',  text: 'text-gray-400',  label: 'Fatura bekleniyor' },
};

const parseAmount = (v: string): number => {
  const t = v.trim().replace(/\s/g, '');
  if (!t) return 0;
  // "20.220,20" (TR) veya "20,220.20" (EN) veya "20220.2"
  const norm = /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  const n = Number(norm);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function PaymentPlanCard({ file, writable }: { file: TradeFile; writable: boolean }) {
  const qc = useQueryClient();
  const { data: txns = [] } = useTransactions({ tradeFileIds: [file.id] });
  const { data: rates } = useExchangeRates();
  const { data: banks = [] } = useBankAccounts();

  const ccy = (file.sale_currency ?? file.currency ?? 'USD') as CurrencyCode;
  const rate = Number(file.advance_rate) || 0;

  // Proforma: dosyanın proforma referansıyla eşleşen, yoksa en son
  const proformas = file.proformas ?? [];
  const proforma = proformas.find(p => p.proforma_no === file.proforma_ref) ?? proformas[proformas.length - 1];
  const proformaTotal = Number(proforma?.total) || (Number(file.selling_price) || 0) * (Number(file.tonnage_mt) || 0);

  const invoices = (file.invoices ?? []).filter(i => i.invoice_type === 'commercial');
  const invoice = invoices.find(i => i.doc_status === 'approved') ?? invoices[0];
  const invoiceTotal = invoice ? Number(invoice.total) || 0 : null;

  const receiptTxns = txns.filter((t: Transaction) =>
    (t.transaction_type === 'receipt' || t.transaction_type === 'advance') && (t.party_type ?? 'customer') === 'customer');

  const plan = useMemo(() => buildPaymentPlan({
    currency: invoice?.currency ?? ccy,
    advanceRate: rate,
    proformaTotal,
    invoiceTotal,
    receipts: receiptTxns.map(t => ({ id: t.id, date: t.transaction_date, amount: Number(t.amount) || 0, currency: t.currency, reference: t.reference_no })),
  }), [invoice?.currency, ccy, rate, proformaTotal, invoiceTotal, receiptTxns]);
  const planCcy = plan.currency as CurrencyCode;

  // ── Tahsilat formu ──
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ date: today(), amount: '', reference: '', fee: '', feeCcy: planCcy as string, bankId: '', notes: '' });
  const amountNum = parseAmount(form.amount);
  const match = amountNum > 0 ? matchReceipt(plan, amountNum) : null;
  const ccyBanks = banks.filter(b => b.currency === planCcy);

  function startForm() {
    const s = suggestedReceipt(plan);
    setForm({
      date: today(),
      amount: s ? String(s.amount) : '',
      reference: '',
      fee: '',
      feeCcy: planCcy,
      bankId: ccyBanks.find(b => b.is_default)?.id ?? ccyBanks[0]?.id ?? '',
      notes: '',
    });
    setOpen(true);
  }

  const rateOf = (c: string) => (c === 'USD' ? 1 : Number(rates?.rates?.[c]) || 0);

  const create = useMutation({
    mutationFn: async () => {
      if (!(amountNum > 0)) throw new Error('Tutar girin');
      if (!file.customer_id) throw new Error('Dosyada müşteri yok');
      const r = rateOf(planCcy);
      if (!(r > 0)) throw new Error(`${planCcy} kuru alınamadı (internet / kur servisi)`);
      const fee = parseAmount(form.fee);
      const feeRate = fee > 0 ? rateOf(form.feeCcy) : 1;
      if (fee > 0 && !(feeRate > 0)) throw new Error(`${form.feeCcy} kuru alınamadı`);
      const stg = match?.stage ?? 'balance';
      const bank = banks.find(b => b.id === form.bankId);
      const desc = stg === 'advance'
        ? `Peşinat tahsilatı (%${rate})${proforma?.proforma_no ? ` — ${proforma.proforma_no}` : ''}`
        : `Bakiye tahsilatı${invoice?.invoice_no ? ` — ${invoice.invoice_no}` : ''}`;
      const data: TransactionFormData = {
        transaction_date: form.date,
        transaction_type: 'receipt',
        trade_file_id: file.id,
        party_type: 'customer',
        customer_id: file.customer_id,
        supplier_id: undefined,
        service_provider_id: undefined,
        party_name: file.customer?.name ?? '',
        description: desc,
        reference_no: form.reference.trim(),
        currency: planCcy as TransactionFormData['currency'],
        amount: amountNum,
        exchange_rate: Number(r.toFixed(6)),
        paid_amount: amountNum,
        payment_status: 'paid',
        payment_method: 'banka_havalesi',
        bank_name: bank?.bank_name ?? '',
        bank_account_no: '',
        swift_bic: bank?.swift_bic ?? '',
        card_type: '',
        cash_receiver: '',
        masraf_turu: fee > 0 ? 'Banka masrafı' : '',
        masraf_tutar: fee,
        masraf_currency: (fee > 0 ? form.feeCcy : planCcy) as TransactionFormData['masraf_currency'],
        masraf_rate: Number(feeRate.toFixed(6)),
        notes: form.notes.trim(),
        kasa_id: '',
        bank_account_id: form.bankId,
        auto_close: false,
      };
      return transactionService.create(data);
    },
    onSuccess: () => {
      toast.success('Tahsilat taslağı oluşturuldu — Muhasebe\'den onaylayın');
      setOpen(false);
      qc.invalidateQueries({ queryKey: ['transactions'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const stages = [plan.advance, plan.balance].filter((s): s is PlanStage => !!s);
  const th = 'px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-gray-400';
  const input = 'w-full bg-white rounded-lg px-2.5 h-8 text-[12px] font-semibold text-gray-900 outline-none ring-1 ring-gray-200 focus:ring-gray-400 placeholder:text-gray-300 placeholder:font-normal';
  const stageLabel = (s: PlanStage) => s.key === 'advance'
    ? `Peşinat · %${rate}`
    : plan.advance ? 'Bakiye · fatura − peşin' : 'Fatura bedeli';

  return (
    <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      <div className="px-6 py-3.5 border-b border-[#F4F2EE] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={Money03Icon} size={16} className="text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Ödeme Planı</span>
          <span className="text-[11px] text-gray-300">· {planCcy}</span>
        </div>
        {writable && !open && (
          <button
            type="button"
            onClick={startForm}
            className="h-8 px-3.5 rounded-lg text-white text-[12px] font-semibold flex items-center gap-1.5 hover:opacity-90 transition-opacity"
            style={{ background: PRIMARY_ACTION }}
          >
            <HugeiconsIcon icon={Add01Icon} size={13} /> Tahsilat Ekle
          </button>
        )}
      </div>

      <div className="px-6 py-2 grid grid-cols-1 md:grid-cols-2 md:gap-x-8">
        <OrderInfoRow file={file} field="advance_rate" writable={writable} />
        <div className="flex items-center justify-between gap-3 py-2 border-b border-dashed border-[#ECECEC] min-h-[40px]">
          <span className="text-[12px] text-gray-500">{invoice ? 'Ticari fatura' : 'Proforma'}</span>
          <span className="text-[13px] font-bold text-gray-900">
            {fCurrency(invoice ? invoiceTotal : proformaTotal, planCcy)}
            <span className="ml-1.5 text-[10px] font-mono font-normal text-gray-400">{invoice?.invoice_no ?? proforma?.proforma_no ?? 'miktar × fiyat'}</span>
          </span>
        </div>
      </div>

      {/* Aşamalar */}
      <div className="px-6 pt-2 pb-3">
        <div className="overflow-x-auto rounded-lg border border-[#F0EEEA]">
          <table className="w-full min-w-[560px] text-[12px]">
            <thead>
              <tr className="bg-gray-50/70">
                <th className={cn(th, 'text-left')}>Aşama</th>
                <th className={cn(th, 'text-right')}>Beklenen</th>
                <th className={cn(th, 'text-right')}>Tahsil</th>
                <th className={cn(th, 'text-right')}>Kalan</th>
                <th className={cn(th, 'text-left')}>Durum</th>
              </tr>
            </thead>
            <tbody>
              {stages.map(s => {
                const m = STATUS_META[s.status];
                return (
                  <tr key={s.key} className="border-t border-gray-50">
                    <td className="px-3 py-2.5 font-semibold text-gray-800">{stageLabel(s)}</td>
                    <td className="px-3 py-2.5 text-right text-gray-600">{fCurrency(s.due, planCcy)}</td>
                    <td className="px-3 py-2.5 text-right text-green-700 font-semibold">{s.collected ? fCurrency(s.collected, planCcy) : '—'}</td>
                    <td className="px-3 py-2.5 text-right font-bold text-gray-900">{s.status === 'waiting' ? '—' : fCurrency(s.open, planCcy)}</td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-1.5">
                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', m.dot)} />
                        <span className={cn('text-[10px] font-semibold', m.text)}>{m.label}</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t border-gray-100 bg-gray-50/50">
                <td className="px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-gray-500">Toplam</td>
                <td className="px-3 py-2.5 text-right font-semibold text-gray-700">{fCurrency(plan.contractTotal, planCcy)}</td>
                <td className="px-3 py-2.5 text-right font-bold text-green-700">{fCurrency(plan.collected, planCcy)}</td>
                <td className="px-3 py-2.5 text-right font-black text-gray-900" style={{ color: plan.remaining > 0.01 ? '#b45309' : '#16a34a' }}>{fCurrency(plan.remaining, planCcy)}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
        {!invoice && rate > 0 && (
          <p className="mt-2 text-[11px] text-gray-400">Bakiye, ticari fatura kesilince "fatura − tahsil edilen peşinat" olarak kesinleşir.</p>
        )}
        {rate === 0 && (
          <p className="mt-2 text-[11px] text-gray-400">Peşinat oranı girilmemiş — tüm bedel tek aşama (fatura) olarak izlenir.</p>
        )}
        {plan.foreign.length > 0 && (
          <div className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-700">
            <HugeiconsIcon icon={Alert02Icon} size={12} className="mt-0.5 shrink-0" />
            {plan.foreign.length} tahsilat farklı para biriminde ({[...new Set(plan.foreign.map(f => f.currency))].join(', ')}) — plana dahil edilmedi.
          </div>
        )}
      </div>

      {/* Tahsilatlar */}
      {plan.allocations.length > 0 && (
        <div className="px-6 pb-3">
          <div className="text-[10px] font-bold uppercase tracking-widest text-gray-400 pb-1">Tahsilatlar</div>
          <div className="divide-y divide-gray-50">
            {plan.allocations.map(a => {
              const t = receiptTxns.find(x => x.id === a.receipt.id);
              return (
                <div key={a.receipt.id} className="flex items-center gap-3 py-2">
                  <span className="text-[11px] text-gray-400 w-20 shrink-0">{fDate(a.receipt.date)}</span>
                  <span className="text-[12px] text-gray-700 flex-1 min-w-0 truncate">
                    {t?.description}
                    {a.receipt.reference && <span className="ml-1.5 text-[10px] font-mono text-gray-400">{a.receipt.reference}</span>}
                    {t?.doc_status !== 'approved' && <span className="ml-1.5 text-[10px] font-semibold text-gray-400">· taslak</span>}
                  </span>
                  <span className="text-[10px] font-semibold text-gray-400 shrink-0">
                    {[a.advance ? 'peşin' : '', a.balance ? 'bakiye' : '', a.extra ? `fazla ${fCurrency(a.extra, planCcy)}` : ''].filter(Boolean).join(' + ')}
                  </span>
                  <span className="text-[13px] font-bold text-green-700 shrink-0">{fCurrency(a.receipt.amount, planCcy)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Yeni tahsilat */}
      {open && (
        <div className="mx-6 mb-4 rounded-xl border border-gray-100 bg-gray-50/60 p-4 space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-gray-500">Tarih</span>
              <input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} className={input} />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-gray-500">Tutar ({planCcy})</span>
              <input value={form.amount} inputMode="decimal" onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} className={cn(input, 'text-right')} />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-gray-500">Dekont referansı</span>
              <input value={form.reference} placeholder="PO20975" onChange={e => setForm(f => ({ ...f, reference: e.target.value }))} className={input} />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-gray-500">Banka hesabı</span>
              <select value={form.bankId} onChange={e => setForm(f => ({ ...f, bankId: e.target.value }))} className={input}>
                <option value="">—</option>
                {banks.map(b => <option key={b.id} value={b.id}>{b.bank_name} · {b.currency}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-gray-500">Banka masrafı (bize kesilen)</span>
              <div className="flex gap-1.5">
                <input value={form.fee} inputMode="decimal" placeholder="0" onChange={e => setForm(f => ({ ...f, fee: e.target.value }))} className={cn(input, 'text-right')} />
                <select value={form.feeCcy} onChange={e => setForm(f => ({ ...f, feeCcy: e.target.value }))} className={cn(input, 'w-20')}>
                  {CCYS.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            </label>
            <label className="space-y-1 col-span-2 md:col-span-3">
              <span className="text-[11px] font-medium text-gray-500">Not</span>
              <input value={form.notes} placeholder="Gönderen, açıklama…" onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} className={input} />
            </label>
          </div>

          {match && (
            <div className={cn('flex items-center gap-1.5 text-[11px] font-semibold', match.exact ? 'text-green-700' : 'text-amber-700')}>
              <HugeiconsIcon icon={match.exact ? Tick02Icon : Alert02Icon} size={12} />
              {match.stage == null
                ? 'Açık aşama yok — fazla tahsilat olarak kaydedilir.'
                : match.exact
                  ? `${match.stage === 'advance' ? 'Peşinatı' : 'Bakiyeyi'} birebir kapatıyor.`
                  : `${match.stage === 'advance' ? 'Peşinata' : 'Bakiyeye'} yazılır · fark ${fCurrency(match.diff, planCcy)}${match.diff < 0 ? ' (eksik ödeme / kesinti olabilir)' : ''}.`}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="text-[11px] font-semibold text-gray-500 hover:text-gray-700 transition-colors px-3 py-1 rounded-lg hover:bg-gray-100">
              İptal
            </button>
            <button
              type="button"
              disabled={create.isPending || !(amountNum > 0)}
              onClick={() => create.mutate()}
              className="h-8 px-4 rounded-lg text-white text-[12px] font-semibold hover:opacity-90 disabled:opacity-50"
              style={{ background: PRIMARY_ACTION }}
            >
              {create.isPending ? 'Kaydediliyor…' : 'Tahsilatı Kaydet'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
