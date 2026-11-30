import { describe, it, expect } from 'vitest';
import { describeHistoryEntry, formatHistoryValue, type FileHistoryEntry } from './fileHistory';

const base: FileHistoryEntry = {
  id: '1', created_at: '2026-09-17T12:00:00Z', action: 'update', entity: 'trade_files',
  doc_no: null, user_name: 'Ali', changes: null,
};

describe('describeHistoryEntry', () => {
  it('durum değişimi başlığı yeni duruma göre, durum satırı başta', () => {
    const d = describeHistoryEntry({ ...base, changes: { incoterms: [null, 'CPT'], status: ['request', 'sale'] } });
    expect(d.title).toBe('Satışa çevrildi');
    expect(d.changes[0]).toMatchObject({ field: 'status', from: 'Talep', to: 'Satış' });
    expect(d.changes[1]).toMatchObject({ label: 'Teslim Koşulları', from: '—', to: 'CPT' });
  });
  it('durum değişmeyen güncelleme "Düzenlendi" (tüm satır değil, yalnız fark)', () => {
    expect(describeHistoryEntry({ ...base, changes: { tonnage_mt: [480, 460] } }).title).toBe('Düzenlendi');
  });
  it('yalnız teslimat alanları → teslimat başlığı', () => {
    const d = describeHistoryEntry({ ...base, changes: { delivered_admt: [0, 201.942] } });
    expect(d.title).toBe('Teslimat bilgisi güncellendi');
    expect(d.changes[0]).toMatchObject({ from: '0', to: '201.942' });
  });
  it('kimlik/bağlantı alanlarının değeri gösterilmez', () => {
    const d = describeHistoryEntry({ ...base, changes: { supplier_id: [null, 'ea75cb1f'], dropbox_folder_url: ['a', 'b'] } });
    expect(d.changes.map(c => c.to)).toEqual(['değişti', 'değişti']);
    expect(d.changes.every(c => c.from === '')).toBe(true);
  });
  it('çöp kutusu', () => {
    expect(describeHistoryEntry({ ...base, changes: { deleted_at: [null, '2026-01-01T00:00:00Z'] } }).title).toBe('Çöp kutusuna taşındı');
    expect(describeHistoryEntry({ ...base, changes: { deleted_at: ['2026-01-01T00:00:00Z', null] } }).title).toBe('Çöp kutusundan geri alındı');
  });
  it('belge olayları belge no ile', () => {
    expect(describeHistoryEntry({ ...base, entity: 'invoices', action: 'create', doc_no: 'INV-7' }).title).toBe('Fatura INV-7 oluşturuldu');
    expect(describeHistoryEntry({ ...base, entity: 'packing_lists', action: 'delete', doc_no: null }).title).toBe('Ambalaj listesi silindi');
  });
  it('oluşturma', () => {
    expect(describeHistoryEntry({ ...base, action: 'create' }).title).toBe('Dosya oluşturuldu');
  });
});

describe('formatHistoryValue', () => {
  it('tarih gg.aa.yyyy, boş —, uzun metin kısaltılır', () => {
    expect(formatHistoryValue('eta', '2026-05-12')).toBe('12.05.2026');
    expect(formatHistoryValue('notes', '')).toBe('—');
    expect(formatHistoryValue('notes', 'x'.repeat(100)).length).toBe(78);
  });
  it('yükleme türü Türkçe', () => {
    expect(formatHistoryValue('transport_mode', 'railway')).toBe('Demiryolu');
  });
});
