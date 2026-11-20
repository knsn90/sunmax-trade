import { describe, it, expect } from 'vitest';
import { checkContainerNo, containerCheckDigit, formatContainerNo, normalizeContainerNo, summarizeEquipment } from './containerNo';

describe('ISO 6346 konteyner no', () => {
  it('Algharib konteynerleri geçerli', () => {
    expect(checkContainerNo('TEMU880566-6').status).toBe('valid');
    expect(checkContainerNo('CLHU 900800 4').status).toBe('valid');
    expect(checkContainerNo('clhu9008004').status).toBe('valid');
  });

  it('bilinen referans: CSQU3054383', () => {
    expect(containerCheckDigit('CSQU305438')).toBe(3);
  });

  it('yanlış kontrol hanesi yakalanır', () => {
    const r = checkContainerNo('TEMU880566-5');
    expect(r.status).toBe('invalid');
    if (r.status === 'invalid') expect(r.expected).toBe(6);
  });

  it('biçim dışı / boş', () => {
    expect(checkContainerNo('').status).toBe('empty');
    expect(checkContainerNo('33 NK 799').status).toBe('format');
  });

  it('normalize + format', () => {
    expect(normalizeContainerNo(' temu-880566.6 ')).toBe('TEMU8805666');
    expect(formatContainerNo('TEMU8805666')).toBe('TEMU880566-6');
    expect(formatContainerNo('abc')).toBe('ABC');
  });

  it('ekipman özeti', () => {
    expect(summarizeEquipment(["40' HC", "40' HC"])).toBe("2 x 40' HC");
    expect(summarizeEquipment(["40' HC", "20' DV", null])).toBe("1 x 40' HC + 1 x 20' DV");
  });
});
