/**
 * Sipariş dosyası tamamlanma kuralları — belge kontrolleri ve "sıradaki adım" yönlendirmesi.
 * (TradeFileDetailPage'ten taşındı; davranış aynı.)
 */
import type { TradeFile, Transaction } from '@/types/database';

export interface CompletionChecks {
  purchaseCovered: boolean;
  saleCovered: boolean;
  hasProforma: boolean;
  hasPackingList: boolean;
  hasCommInvoice: boolean;
}

/**
 * Dosyanın kapatılabilmesi için gereken belgeler. Alış / satış faturası, beklenen tutarın
 * en az %85'ini karşılamalı. Alt partide alış/satış faturası ve proforma aranmaz; partili
 * ana dosyada ambalaj listesi / ticari fatura partilerden birinde olması yeterli.
 */
export function computeCompletionChecks({ file, fileTxns, isBatch, isPartial, purchaseCcy, saleCcy }: {
  file: TradeFile;
  fileTxns: Transaction[];
  isBatch: boolean;
  isPartial: boolean;
  purchaseCcy: string;
  saleCcy: string;
}): CompletionChecks {
  const qty = file.delivered_admt ?? file.tonnage_mt ?? 0;
  const expectedPurchase = (file.purchase_price ?? 0) * qty;
  const expectedSale     = (file.selling_price  ?? 0) * qty;

  const purchaseInvs = fileTxns.filter(t => t.transaction_type === 'purchase_inv');
  const saleInvs     = fileTxns.filter(t => t.transaction_type === 'sale_inv');

  const purchaseTotal = purchaseInvs.reduce((s, t) => s + (t.amount_usd ?? t.amount ?? 0), 0);
  const saleTotal     = saleInvs.reduce((s, t) => s + (t.amount_usd ?? t.amount ?? 0), 0);

  // Faturalar USD (amount_usd) tutuluyor; beklenen tutar ise dosyanın kendi para biriminde
  // (fiyat × miktar). EUR/TRY dosyada ikisini doğrudan karşılaştırmak yanlış sonuç verir →
  // beklenen tutarı, o para biriminde kesilmiş faturanın dondurulmuş kuruyla USD'ye çevir.
  // (exchange_rate: 1 USD = kaç currency.) Eşleşen fatura yoksa eski davranış (çevirmeden).
  const expectedInUsd = (expected: number, ccy: string, txns: typeof fileTxns) => {
    if (ccy === 'USD' || expected === 0) return expected;
    const rate = txns.find(t => t.currency === ccy && Number(t.exchange_rate) > 0)?.exchange_rate;
    return rate ? expected / Number(rate) : expected;
  };
  const expectedPurchaseUsd = expectedInUsd(expectedPurchase, purchaseCcy, purchaseInvs);
  const expectedSaleUsd     = expectedInUsd(expectedSale, saleCcy, saleInvs);

  // Alt partilerde satın alma/satış faturası ve proforma zorunlu değil
  const purchaseCovered = isBatch ? true :
    purchaseInvs.length > 0 && (expectedPurchaseUsd === 0 || purchaseTotal >= expectedPurchaseUsd * 0.85);
  const saleCovered     = isBatch ? true :
    saleInvs.length > 0     && (expectedSaleUsd     === 0 || saleTotal     >= expectedSaleUsd     * 0.85);

  const hasProforma     = (isBatch || isPartial) ? true : (file.proformas?.length ?? 0) > 0;

  // Ana dosya (isPartial) için: kendi belgesi varsa OK,
  // yoksa herhangi bir alt partide varsa da OK
  const ownPackingList  = (file.packing_lists?.length ?? 0) > 0;
  const ownCommInvoice  = (file.invoices?.filter(i => i.invoice_type === 'commercial').length ?? 0) > 0;
  const batchPackingList = isPartial
    ? (file.batches ?? []).some(b => (b.packing_lists?.length ?? 0) > 0)
    : false;
  const batchCommInvoice = isPartial
    ? (file.batches ?? []).some(b => (b.invoices ?? []).some(i => i.invoice_type === 'commercial'))
    : false;

  const hasPackingList  = ownPackingList  || batchPackingList;
  const hasCommInvoice  = ownCommInvoice  || batchCommInvoice;

  return { purchaseCovered, saleCovered, hasProforma, hasPackingList, hasCommInvoice };
}

export type CheckKey = 'purchaseCovered' | 'saleCovered' | 'hasProforma' | 'hasPackingList' | 'hasCommInvoice';
export const CHECKS_LABELS: { key: CheckKey; label: string }[] = [
  { key: 'purchaseCovered', label: 'Satın Alma Faturası' },
  { key: 'saleCovered',     label: 'Satış Faturası' },

  { key: 'hasProforma',     label: 'Proforma Fatura' },
  { key: 'hasPackingList',  label: 'Ambalaj Listesi' },
  { key: 'hasCommInvoice',  label: 'Ticari Fatura' },
] as const;

export interface NextStep {
  text: string;
  chips: string[];
  ok: boolean;
  /** Çipler tıklanamaz (parti listesi) */
  noClick?: true;
}

/** Durum + belge kontrollerinden tek satırlık "sıradaki adım" yönlendirmesi. */
export function computeNextStep({ file, isPartial, activeBatches, completionChecks }: {
  file: Pick<TradeFile, 'status'>;
  isPartial: boolean;
  activeBatches: { status: string; batch_no?: number | null }[];
  completionChecks: CompletionChecks | null;
}): NextStep | null {
  if (file.status === 'cancelled' || file.status === 'completed') return null;
  if (file.status === 'request') {
    return { text: 'Sıradaki: satış bilgilerini girip dosyayı satışa çevir', chips: [] as string[], ok: false };
  }
  const missing = completionChecks ? CHECKS_LABELS.filter(c => !completionChecks[c.key]).map(c => c.label) : [];
  if (file.status === 'sale') {
    if (isPartial) {
      if (activeBatches.length === 0) {
        return { text: 'Sıradaki: ilk teslimat partisini ekle', chips: [] as string[], ok: false };
      }
      const pending = activeBatches
        .filter(b => b.status !== 'completed')
        .sort((a, b) => (a.batch_no ?? 0) - (b.batch_no ?? 0))
        .map(b => `P${b.batch_no}`);
      if (pending.length > 0) {
        return { text: `Sıradaki: ${pending.length} parti teslim bekliyor`, chips: pending, ok: false, noClick: true };
      }
      // tüm partiler tamam → aşağıdaki eksik belge mantığına düş
    } else {
      return { text: 'Sıradaki: teslimat bilgisini gir (ADMT, B/L, SEPTİ)', chips: [] as string[], ok: false };
    }
  }
  return missing.length > 0
    ? { text: 'Tamamlamak için eksik:', chips: missing, ok: false }
    : { text: file.status === 'sale' ? 'Partiler tamam — "Tamamlandı" ile kapatabilirsin' : 'Her şey hazır — "Teslimatı Tamamla" ile kapatabilirsin', chips: [] as string[], ok: true };
}
