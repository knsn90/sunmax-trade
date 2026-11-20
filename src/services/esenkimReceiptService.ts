/**
 * Esenkim — taslak tahsilat (receipt) oluşturma. Ödeme Planı kartı ve Belge Girişi (dekont)
 * aynı mantığı kullanır. Kayıt `paid` + banka havalesi; muhasebede onaylanır.
 */
import type { TradeFile, BankAccount } from '@/types/database';
import type { TransactionFormData } from '@/types/forms';
import { transactionService } from './transactionService';

export interface DraftReceiptInput {
  file: TradeFile;
  stage: 'advance' | 'balance';
  advanceRate: number;
  proformaNo?: string | null;
  invoiceNo?: string | null;
  date: string;
  amount: number;
  currency: string;
  /** 1 USD = rate currency */
  rate: number;
  reference: string;
  bank?: BankAccount | null;
  fee?: number;
  feeCurrency?: string;
  feeRate?: number;
  notes?: string;
}

export async function createDraftReceipt(i: DraftReceiptInput) {
  if (!(i.amount > 0)) throw new Error('Tutar girin');
  if (!i.file.customer_id) throw new Error('Dosyada müşteri yok');
  if (!(i.rate > 0)) throw new Error(`${i.currency} kuru alınamadı (internet / kur servisi)`);
  const fee = Number(i.fee) || 0;
  const feeRate = fee > 0 ? Number(i.feeRate) || 0 : 1;
  if (fee > 0 && !(feeRate > 0)) throw new Error(`${i.feeCurrency} kuru alınamadı`);
  const desc = i.stage === 'advance'
    ? `Peşinat tahsilatı (%${i.advanceRate})${i.proformaNo ? ` — ${i.proformaNo}` : ''}`
    : `Bakiye tahsilatı${i.invoiceNo ? ` — ${i.invoiceNo}` : ''}`;
  const data: TransactionFormData = {
    transaction_date: i.date,
    transaction_type: 'receipt',
    trade_file_id: i.file.id,
    party_type: 'customer',
    customer_id: i.file.customer_id,
    supplier_id: undefined,
    service_provider_id: undefined,
    party_name: i.file.customer?.name ?? '',
    description: desc,
    reference_no: i.reference.trim(),
    currency: i.currency as TransactionFormData['currency'],
    amount: i.amount,
    exchange_rate: Number(i.rate.toFixed(6)),
    paid_amount: i.amount,
    payment_status: 'paid',
    payment_method: 'banka_havalesi',
    bank_name: i.bank?.bank_name ?? '',
    bank_account_no: '',
    swift_bic: i.bank?.swift_bic ?? '',
    card_type: '',
    cash_receiver: '',
    masraf_turu: fee > 0 ? 'Banka masrafı' : '',
    masraf_tutar: fee,
    masraf_currency: (fee > 0 ? i.feeCurrency ?? i.currency : i.currency) as TransactionFormData['masraf_currency'],
    masraf_rate: Number(feeRate.toFixed(6)),
    notes: (i.notes ?? '').trim(),
    kasa_id: '',
    bank_account_id: i.bank?.id ?? '',
    auto_close: false,
  };
  return transactionService.create(data);
}
