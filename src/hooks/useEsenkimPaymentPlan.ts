import { useMemo } from 'react';
import type { TradeFile, Transaction } from '@/types/database';
import { useTransactions } from './useTransactions';
import { stageFromDescription, buildPaymentPlan } from '@/lib/esenkim/paymentPlan';

/** Esenkim ödeme planı (PaymentPlanCard ile aynı kaynaklar): proforma, ticari fatura, tahsilatlar. */
export function useEsenkimPaymentPlan(file: TradeFile) {
  const { data: txns = [] } = useTransactions({ tradeFileIds: [file.id] });
  const ccy = file.sale_currency ?? file.currency ?? 'USD';
  const rate = Number(file.advance_rate) || 0;
  const proformas = file.proformas ?? [];
  const proforma = proformas.find(p => p.proforma_no === file.proforma_ref) ?? proformas[proformas.length - 1];
  const proformaTotal = Number(proforma?.total) || (Number(file.selling_price) || 0) * (Number(file.tonnage_mt) || 0);
  const invoices = (file.invoices ?? []).filter(i => i.invoice_type === 'commercial');
  const invoice = invoices.find(i => i.doc_status === 'approved') ?? invoices[0];
  const invoiceTotal = invoice ? Number(invoice.total) || 0 : null;
  const receipts = txns.filter((t: Transaction) =>
    (t.transaction_type === 'receipt' || t.transaction_type === 'advance') && (t.party_type ?? 'customer') === 'customer');

  const plan = useMemo(() => buildPaymentPlan({
    currency: invoice?.currency ?? ccy,
    advanceRate: rate,
    proformaTotal,
    invoiceTotal,
    receipts: receipts.map(t => ({ id: t.id, date: t.transaction_date, amount: Number(t.amount) || 0, currency: t.currency, reference: t.reference_no, stage: stageFromDescription(t.description) })),
  }), [invoice?.currency, ccy, rate, proformaTotal, invoiceTotal, receipts]);

  return { plan, rate, proforma, invoice, receipts };
}
