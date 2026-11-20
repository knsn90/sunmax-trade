import { describe, it, expect } from 'vitest';
import { buildDiff, expectedDocs, type DocExtraction } from './docIntake';

const blank: DocExtraction = {
  doc_kind: 'other', confidence: 1, summary: '',
  bl_number: null, shipped_on_board_date: null, vessel_name: null, voyage_no: null, booking_no: null, carrier_name: null,
  port_of_loading: null, port_of_discharge: null, freight_terms: null, containers: [],
  amount: null, currency: null, payment_date: null, reference: null, sender: null, bank_charge: null, bank_charge_currency: null,
  photo_container_no: null, photo_truck_plate: null, photo_taken_at: null, document_no: null, document_date: null, batch_no: null,
};

const plates = [
  { id: 'p1', plate_no: 'TEMU8805666', seal_no: '807225', gross_weight_kg: 25250, truck_plate: null, container_type: "40' HC" },
  { id: 'p2', plate_no: 'CLHU9008004', seal_no: null, gross_weight_kg: null, truck_plate: '33 AJJ 730', container_type: "40' HC" },
];

describe('docIntake.buildDiff — Algharib SWB', () => {
  const swb: DocExtraction = {
    ...blank, doc_kind: 'seaway_bill',
    bl_number: 'EMK/MER/JED-2354/26', shipped_on_board_date: '2026-10-04', vessel_name: 'CUL HOCHIMINH', voyage_no: '2631',
    booking_no: 'GEZGMACJED9060', freight_terms: 'prepaid',
    containers: [
      { container_no: 'TEMU8805666', seal_no: '807225', type: '40HC', packages: 25, net_kg: 25150, gross_kg: 25250 },
      { container_no: 'CLHU9008004', seal_no: '807228', type: '40HC', packages: 25, net_kg: 25200, gross_kg: 25300 },
    ],
  };

  it('boş alanlar uygula, dolu-farklı alanlar çelişki', () => {
    const { rows, notes } = buildDiff({ booking_no: 'GEZGMACJED9060', vessel_name: 'CUL HOCHIMINH', voyage_no: '2630', etd: '2026-09-30' }, plates, swb);
    const byId = Object.fromEntries(rows.map(r => [r.id, r]));
    expect(byId['file:bl_number']).toMatchObject({ conflict: false, apply: true });
    expect(byId['file:shipped_on_board_date']).toMatchObject({ incoming: '2026-10-04', apply: true });
    expect(byId['file:voyage_no']).toMatchObject({ current: '2630', incoming: '2631', conflict: true, apply: false });
    expect(byId['file:booking_no']).toBeUndefined();          // aynı
    expect(byId['plate:p2:seal']).toMatchObject({ incoming: '807228', apply: true });
    expect(byId['plate:p2:gross']).toMatchObject({ incoming: '25300', apply: true });
    expect(byId['plate:p1:seal']).toBeUndefined();
    expect(notes.some(n => n.text.includes('30.09.2026') && n.text.includes('04.10.2026'))).toBe(true);
  });

  it('sistemde olmayan konteyner uyarısı', () => {
    const { notes } = buildDiff({}, [plates[0]], swb);
    expect(notes.some(n => n.text.includes('CLHU900800-4') && n.text.includes('sistemde yok'))).toBe(true);
  });
});

describe('docIntake.buildDiff — fotoğraf', () => {
  it('plaka konteyner satırına bağlanır', () => {
    const { rows } = buildDiff({}, plates, { ...blank, doc_kind: 'loading_photo', photo_container_no: 'TEMU 880566 6', photo_truck_plate: '33 NK 799' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'plate:p1:truck', incoming: '33 NK 799', apply: true });
  });
});

describe('expectedDocs', () => {
  it('CIF deniz: sigorta + navlun dahil, durumlar', () => {
    const list = expectedDocs({
      incoterms: 'CIF', transportMode: 'sea', hasProforma: true, hasCommercialInvoice: true, hasPackingList: true, hasQualityCert: true,
      advanceDue: true, advancePaid: true, balancePaid: false, kinds: new Set(['seaway_bill']),
    });
    const by = Object.fromEntries(list.map(d => [d.key, d.done]));
    expect(by).toMatchObject({ proforma: true, bl: true, ins: false, freight: false, adv: true, bal: false });
  });
  it('FOB: sigorta / navlun beklenmez', () => {
    const keys = expectedDocs({ incoterms: 'FOB', transportMode: 'sea', hasProforma: false, hasCommercialInvoice: false, hasPackingList: false, hasQualityCert: false, advanceDue: false, advancePaid: false, balancePaid: false, kinds: new Set() }).map(d => d.key);
    expect(keys).not.toContain('ins');
    expect(keys).not.toContain('freight');
    expect(keys).not.toContain('adv');
  });
});
