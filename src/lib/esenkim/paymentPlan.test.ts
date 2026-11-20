import { describe, it, expect } from 'vitest';
import { buildPaymentPlan, matchReceipt, suggestedReceipt } from './paymentPlan';

const base = { currency: 'EUR', advanceRate: 30, proformaTotal: 50 * 572 };

describe('paymentPlan — Algharib', () => {
  it('fatura öncesi: peşinat 8.580 bekleniyor, bakiye beklemede', () => {
    const p = buildPaymentPlan({ ...base, invoiceTotal: null, receipts: [] });
    expect(p.advance).toMatchObject({ due: 8580, open: 8580, status: 'open' });
    expect(p.balance?.status).toBe('waiting');
    expect(suggestedReceipt(p)).toEqual({ stage: 'advance', amount: 8580 });
  });

  it('peşin alındı, fatura 28.800,20 → bakiye 20.220,20', () => {
    const p = buildPaymentPlan({ ...base, invoiceTotal: 28800.2, receipts: [{ id: 'a', date: '2026-09-01', amount: 8580, currency: 'EUR' }] });
    expect(p.advance?.status).toBe('paid');
    expect(p.balance).toMatchObject({ due: 20220.2, open: 20220.2, status: 'open' });
    expect(p.remaining).toBe(20220.2);
    const m = matchReceipt(p, 20220.2);
    expect(m).toEqual({ stage: 'balance', exact: true, diff: 0 });
  });

  it('dekont 06.10 sonrası tamamen kapanır', () => {
    const p = buildPaymentPlan({
      ...base, invoiceTotal: 28800.2,
      receipts: [
        { id: 'b', date: '2026-10-06', amount: 20220.2, currency: 'EUR', reference: 'PO20975' },
        { id: 'a', date: '2026-09-01', amount: 8580, currency: 'EUR' },
      ],
    });
    expect(p.advance?.status).toBe('paid');
    expect(p.balance?.status).toBe('paid');
    expect(p.remaining).toBe(0);
    expect(p.allocations.map(a => a.receipt.id)).toEqual(['a', 'b']);
    expect(suggestedReceipt(p)).toBeNull();
  });

  it('eksik peşinat: bakiye = fatura − tahsil edilen peşin', () => {
    const p = buildPaymentPlan({ ...base, invoiceTotal: 28800.2, receipts: [{ id: 'a', date: '2026-09-01', amount: 8000, currency: 'EUR' }] });
    expect(p.advance).toMatchObject({ collected: 8000, open: 580, status: 'partial' });
    expect(p.balance?.due).toBe(20800.2);
    expect(p.remaining).toBe(20800.2);
  });

  it('farklı para birimindeki tahsilat hesaba katılmaz', () => {
    const p = buildPaymentPlan({ ...base, invoiceTotal: 28800.2, receipts: [{ id: 'x', date: '2026-09-01', amount: 9000, currency: 'USD' }] });
    expect(p.collected).toBe(0);
    expect(p.foreign).toHaveLength(1);
  });

  it('fazla ödeme ayrılır', () => {
    const p = buildPaymentPlan({ ...base, invoiceTotal: 28800.2, receipts: [
      { id: 'a', date: '2026-09-01', amount: 8580, currency: 'EUR' },
      { id: 'b', date: '2026-10-06', amount: 20300, currency: 'EUR' },
    ] });
    expect(p.balance?.status).toBe('paid');
    expect(p.allocations[1].extra).toBe(79.8);
  });

  it('peşinatsız dosya', () => {
    const p = buildPaymentPlan({ currency: 'USD', advanceRate: 0, proformaTotal: 1000, invoiceTotal: 1000, receipts: [] });
    expect(p.advance).toBeNull();
    expect(p.balance).toMatchObject({ due: 1000, status: 'open' });
  });

  it('peşinat kaydı yokken gelen bakiye dekontu (Algharib) bakiyeye tam eşleşir', () => {
    const p = buildPaymentPlan({ currency: 'EUR', advanceRate: 30, proformaTotal: 28600, invoiceTotal: 28800.2, receipts: [] });
    expect(matchReceipt(p, 20220.2)).toEqual({ stage: 'balance', exact: true, diff: 0 });
    expect(matchReceipt(p, 8580)).toMatchObject({ stage: 'advance', exact: true });
  });

  it('Algharib: etiketli bakiye dekontu peşinatı kapatmış göstermez', () => {
    const p = buildPaymentPlan({ currency: 'EUR', advanceRate: 30, proformaTotal: 28600, invoiceTotal: 28800.2, receipts: [
      { id: 'b', date: '2026-10-06', amount: 20220.2, currency: 'EUR', stage: 'balance' },
    ] });
    expect(p.advanceMissing).toBe(true);
    expect(p.advance).toMatchObject({ due: 8580, collected: 0, status: 'open' });
    expect(p.balance).toMatchObject({ due: 20220.2, collected: 20220.2, status: 'paid' });
    expect(p.remaining).toBe(8580);
    expect(p.allocations[0]).toMatchObject({ advance: 0, balance: 20220.2 });
    // Sonradan gelen peşinat peşinata eşleşir, bakiyeye tekrar değil
    expect(matchReceipt(p, 8580)).toMatchObject({ stage: 'advance', exact: true });
    expect(matchReceipt(p, 20220.2).stage).toBe('advance');
  });

  it('Algharib: peşinat da girilince iki aşama kapanır', () => {
    const p = buildPaymentPlan({ currency: 'EUR', advanceRate: 30, proformaTotal: 28600, invoiceTotal: 28800.2, receipts: [
      { id: 'b', date: '2026-10-06', amount: 20220.2, currency: 'EUR', stage: 'balance' },
      { id: 'a', date: '2026-08-10', amount: 8580, currency: 'EUR', stage: 'advance' },
    ] });
    expect(p.advanceMissing).toBe(false);
    expect(p.advance?.status).toBe('paid');
    expect(p.balance?.status).toBe('paid');
    expect(p.remaining).toBe(0);
  });
});
