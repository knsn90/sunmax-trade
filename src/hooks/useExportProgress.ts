/**
 * Esenkim ihracat süreci — her adımın durumu (Belgeler → Konteyner & Sevkiyat → Kalite → Ödeme → Onay).
 * Kartların kullandığı sorgu anahtarlarını paylaşır (React Query önbelleği), ek istek üretmez.
 */
import { useQuery } from '@tanstack/react-query';
import type { TradeFile, Transaction } from '@/types/database';
import { useTradeFileAttachments } from '@/hooks/useTradeFileAttachments';
import { useTransportPlan } from '@/hooks/useTransportPlan';
import { useEsenkimPaymentPlan } from '@/hooks/useEsenkimPaymentPlan';
import { qualityCertService } from '@/services/qualityCertService';
import { expectedDocs } from '@/lib/esenkim/docIntake';
import { fCurrency } from '@/lib/formatters';
import type { CurrencyCode } from '@/types/enums';

export type StepKey = 'docs' | 'shipment' | 'quality' | 'payment' | 'approval';
export type StepState = 'done' | 'attention' | 'todo';

export interface ExportStep {
  key: StepKey;
  label: string;
  state: StepState;
  /** Kısa durum metni: "7 eksik", "2 konteyner", "8.580 € açık" */
  hint: string;
  /** Bu adımda yapılması gereken en önemli şey */
  next?: string;
}

export function useExportProgress(file: TradeFile): ExportStep[] {
  const { data: attachments = [] } = useTradeFileAttachments(file.id);
  const { data: tplan } = useTransportPlan(file.id);
  const { data: certs = [] } = useQuery({ queryKey: ['quality-certs', file.id], queryFn: () => qualityCertService.listByFile(file.id) });
  const { plan, receipts } = useEsenkimPaymentPlan(file);

  const plates = (tplan?.transport_plates ?? []).filter(p => p.plate_status !== 'cancelled');
  const kinds = new Set(attachments.map(a => a.doc_kind).filter(Boolean) as string[]);
  const invoices = (file.invoices ?? []).filter(i => i.invoice_type === 'commercial');
  const pls = file.packing_lists ?? [];

  // ── 1. Belgeler ──
  const docs = expectedDocs({
    incoterms: file.incoterms, transportMode: file.transport_mode,
    hasProforma: (file.proformas ?? []).length > 0,
    hasCommercialInvoice: invoices.length > 0,
    hasPackingList: pls.length > 0,
    hasQualityCert: certs.length > 0,
    advanceDue: !!plan.advance, advancePaid: plan.advance?.status === 'paid', balancePaid: plan.balance?.status === 'paid',
    kinds,
  });
  const missingDocs = docs.filter(d => !d.done);
  const hasShippingDoc = kinds.has('seaway_bill') || kinds.has('bill_of_lading');

  // ── 2. Konteyner & Sevkiyat ──
  const net = plates.reduce((s, p) => s + (Number(p.net_weight_kg) || 0), 0);
  const missingNet = plates.some(p => !(Number(p.net_weight_kg) > 0));
  const missingShip = [
    !file.booking_no && 'booking',
    !file.vessel_name && 'gemi',
    !file.shipped_on_board_date && !file.etd && 'tarih',
  ].filter(Boolean) as string[];
  const draftPl = pls.find(p => p.doc_status !== 'approved');
  const draftInv = invoices.find(i => i.doc_status !== 'approved');
  const stale = plates.length > 0 && (
    (draftPl && Math.round(Number(draftPl.total_reels) || 0) !== plates.reduce((s, p) => s + (Number(p.reels) || 0), 0)) ||
    (draftInv && Math.abs((Number(draftInv.quantity_admt) || 0) - net / 1000) > 0.0005)
  );
  const docsMissing = !invoices.length || !pls.length;

  // ── 3. Kalite ──
  const emptyActuals = certs.reduce((s, c) => s + (c.parameters ?? []).filter(p => !String(p.actual ?? '').trim()).length, 0);

  // ── 5. Onay ──
  const drafts =
    invoices.filter(i => i.doc_status !== 'approved').length +
    pls.filter(p => p.doc_status !== 'approved').length +
    certs.filter(c => c.doc_status !== 'approved').length +
    receipts.filter((t: Transaction) => t.doc_status !== 'approved').length;

  const ccy = plan.currency as CurrencyCode;

  return [
    {
      key: 'docs', label: 'Belgeler',
      state: missingDocs.length === 0 ? 'done' : hasShippingDoc ? 'attention' : 'todo',
      hint: missingDocs.length ? `${missingDocs.length} eksik` : 'tamam',
      next: !hasShippingDoc ? 'SWB / B/L, dekont ve yükleme fotoğraflarını yükleyin — bilgiler otomatik dolar'
        : missingDocs.length ? `Eksik: ${missingDocs.slice(0, 3).map(d => d.label).join(', ')}${missingDocs.length > 3 ? '…' : ''}` : undefined,
    },
    {
      key: 'shipment', label: 'Konteyner & Sevkiyat',
      state: plates.length === 0 ? 'todo' : (missingNet || missingShip.length || stale || docsMissing) ? 'attention' : 'done',
      hint: plates.length ? `${plates.length} konteyner` : 'boş',
      next: plates.length === 0 ? 'Konteynerleri girin (ya da SWB yükleyin)'
        : missingNet ? 'Konteyner net ağırlıkları eksik'
        : docsMissing ? 'Taslak CI / PL henüz oluşturulmadı'
        : stale ? 'Taslak CI / PL konteyner listesinin gerisinde — "Belgeler eski — Güncelle"'
        : missingShip.length ? `Sevkiyat bilgisi eksik: ${missingShip.join(', ')}` : undefined,
    },
    {
      key: 'quality', label: 'Kalite',
      state: certs.length === 0 ? 'todo' : emptyActuals ? 'attention' : 'done',
      hint: certs.length === 0 ? 'yok' : emptyActuals ? `${emptyActuals} değer boş` : `No. ${certs.map(c => c.cert_no).join(', ')}`,
      next: certs.length === 0 ? '"Yeni Sertifika" — normlar şablondan gelir, yalnız gerçek değerleri girin'
        : emptyActuals ? `${emptyActuals} parametrenin gerçek değeri boş` : undefined,
    },
    {
      key: 'payment', label: 'Ödeme',
      state: plan.remaining <= 0.01 && plan.collected > 0 ? 'done' : plan.collected > 0 ? 'attention' : 'todo',
      hint: plan.remaining > 0.01 ? `${fCurrency(plan.remaining, ccy)} açık` : plan.collected > 0 ? 'tahsil edildi' : '—',
      next: plan.advanceMissing ? 'Peşinat kaydı yok — "Tahsilat Ekle" ile girin (tutar hazır gelir)'
        : plan.remaining > 0.01 ? 'Dekont gelince Belgeler adımına yükleyin ya da "Tahsilat Ekle"' : undefined,
    },
    {
      key: 'approval', label: 'Onay',
      state: drafts === 0 ? (invoices.length ? 'done' : 'todo') : 'attention',
      hint: drafts ? `${drafts} taslak` : invoices.length ? 'onaylı' : '—',
      next: drafts ? 'Taslakları kontrol edip onaylayın' : undefined,
    },
  ];
}
