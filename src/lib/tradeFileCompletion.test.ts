import { describe, it, expect } from 'vitest';
import type { TradeFile, Transaction } from '@/types/database';
import { computeCompletionChecks, computeNextStep, type CompletionChecks } from './tradeFileCompletion';

const file = (over: Partial<TradeFile> = {}) => ({
  status: 'delivery', tonnage_mt: 100, delivered_admt: 100,
  purchase_price: 500, selling_price: 600,
  proformas: [], packing_lists: [], invoices: [], batches: [],
  ...over,
}) as unknown as TradeFile;

const txn = (type: string, amount_usd: number, over: Partial<Transaction> = {}) =>
  ({ transaction_type: type, amount_usd, amount: amount_usd, currency: 'USD', ...over }) as unknown as Transaction;

const base = { isBatch: false, isPartial: false, purchaseCcy: 'USD', saleCcy: 'USD' };

describe('computeCompletionChecks', () => {
  it('fatura yoksa alış/satış eksik', () => {
    const r = computeCompletionChecks({ ...base, file: file(), fileTxns: [] });
    expect(r.purchaseCovered).toBe(false);
    expect(r.saleCovered).toBe(false);
  });

  it('beklenen tutarın %85i karşılanırsa tamam, altıysa eksik', () => {
    const ok = computeCompletionChecks({ ...base, file: file(), fileTxns: [txn('purchase_inv', 42_500), txn('sale_inv', 51_000)] });
    expect(ok.purchaseCovered).toBe(true);
    expect(ok.saleCovered).toBe(true);
    const low = computeCompletionChecks({ ...base, file: file(), fileTxns: [txn('purchase_inv', 42_000)] });
    expect(low.purchaseCovered).toBe(false);
  });

  it('EUR dosyada beklenen tutar faturanın kuruyla USD\'ye çevrilir', () => {
    // 100 × 600 EUR = 60.000 EUR; kur 0,9 (1 USD = 0,9 EUR) → 66.667 USD; %85 = 56.667
    const r = computeCompletionChecks({
      ...base, saleCcy: 'EUR', file: file(),
      fileTxns: [txn('sale_inv', 57_000, { currency: 'EUR', exchange_rate: 0.9 } as Partial<Transaction>)],
    });
    expect(r.saleCovered).toBe(true);
  });

  it('alt partide alış/satış faturası ve proforma aranmaz', () => {
    const r = computeCompletionChecks({ ...base, isBatch: true, file: file(), fileTxns: [] });
    expect(r.purchaseCovered && r.saleCovered && r.hasProforma).toBe(true);
    expect(r.hasPackingList).toBe(false);
  });

  it('partili ana dosyada ambalaj listesi / ticari fatura partide olması yeterli', () => {
    const f = file({
      batches: [{ packing_lists: [{ id: 'pl' }], invoices: [{ invoice_type: 'commercial' }] }],
    } as unknown as Partial<TradeFile>);
    const r = computeCompletionChecks({ ...base, isPartial: true, file: f, fileTxns: [] });
    expect(r.hasPackingList).toBe(true);
    expect(r.hasCommInvoice).toBe(true);
    expect(r.hasProforma).toBe(true);
  });

  it('satış faturası (sale) ticari fatura sayılmaz', () => {
    const f = file({ invoices: [{ invoice_type: 'sale' }] } as unknown as Partial<TradeFile>);
    expect(computeCompletionChecks({ ...base, file: f, fileTxns: [] }).hasCommInvoice).toBe(false);
  });
});

const allOk: CompletionChecks = { purchaseCovered: true, saleCovered: true, hasProforma: true, hasPackingList: true, hasCommInvoice: true };

describe('computeNextStep', () => {
  const step = (status: string, opts: Partial<Parameters<typeof computeNextStep>[0]> = {}) =>
    computeNextStep({ file: { status } as Pick<TradeFile, 'status'>, isPartial: false, activeBatches: [], completionChecks: allOk, ...opts });

  it('tamamlanan / iptal dosyada şerit yok', () => {
    expect(step('completed')).toBeNull();
    expect(step('cancelled')).toBeNull();
  });

  it('talep → satışa çevir', () => {
    expect(step('request')?.text).toMatch(/satışa çevir/);
  });

  it('partisiz satış → teslimat gir', () => {
    expect(step('sale')?.text).toMatch(/teslimat bilgisini gir/);
  });

  it('partili satış: parti yok → ilk parti; bekleyen parti → tıklanamaz çipler', () => {
    expect(step('sale', { isPartial: true })?.text).toMatch(/ilk teslimat partisini/);
    const r = step('sale', { isPartial: true, activeBatches: [{ status: 'delivery', batch_no: 2 }, { status: 'completed', batch_no: 1 }, { status: 'sale', batch_no: 3 }] });
    expect(r?.chips).toEqual(['P2', 'P3']);
    expect(r && 'noClick' in r).toBe(true);
  });

  it('teslimatta eksik belgeler çip olarak listelenir', () => {
    const r = step('delivery', { completionChecks: { ...allOk, hasProforma: false, hasCommInvoice: false } });
    expect(r?.chips).toEqual(['Proforma Fatura', 'Ticari Fatura']);
    expect(r?.ok).toBe(false);
  });

  it('her şey tamamsa ok', () => {
    expect(step('delivery')?.ok).toBe(true);
    expect(step('sale', { isPartial: true, activeBatches: [{ status: 'completed', batch_no: 1 }] })?.text).toMatch(/Partiler tamam/);
  });
});
