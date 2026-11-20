import { describe, it, expect } from 'vitest';
import { checkParameter, certWarnings, parseMeasured, limitKind, fmtTonsEn } from './qualityCert';

const P = (name: string, norm: string, actual: string) => ({ name, norm, actual });

describe('qualityCert', () => {
  it('parseMeasured', () => {
    expect(parseMeasured('99,61')).toEqual({ value: 99.61, op: '=' });
    expect(parseMeasured('<0.003')).toEqual({ value: 0.003, op: '<' });
    expect(parseMeasured('White powder')).toBeNull();
  });
  it('limitKind', () => {
    expect(limitKind('Mass fraction of ammonium chloride, %, not less than')).toBe('min');
    expect(limitKind('Mass fraction of moisture, %, not more than')).toBe('max');
    expect(limitKind('Appearance')).toBeNull();
  });
  it('sertifika 137 değerleri normlara uyar', () => {
    expect(checkParameter(P('Mass fraction of ammonium chloride, %, not less than', '99.6', '99.61'))).toBe('ok');
    expect(checkParameter(P('Mass fraction of moisture, %, not more than', '0.2', '0.08'))).toBe('ok');
    expect(checkParameter(P('Mass fraction of iron, %, not more than', '0.003', '<0.003'))).toBe('ok');
    expect(checkParameter(P('Appearance', 'White powder or granules', 'White powder'))).toBe('unknown');
    expect(checkParameter(P('Mass fraction of free acid', 'Must pass', 'Passes'))).toBe('unknown');
  });
  it('norm dışı değerler yakalanır', () => {
    expect(checkParameter(P('Mass fraction of ammonium chloride, %, not less than', '99.6', '99.5'))).toBe('fail');
    expect(checkParameter(P('Mass fraction of moisture, %, not more than', '0.2', '0.25'))).toBe('fail');
    expect(checkParameter(P('Mass fraction of moisture, %, not more than', '0.2', ''))).toBe('empty');
  });
  it('Algharib: 22 t sertifika vs 50,35 t fatura uyarısı', () => {
    const w = certWarnings({ net_weight_kg: 22000, batch_no: 'ACL126G001', hs_code: '2827.10', parameters: [] }, { invoiceNetKg: 50350, hsCode: '2827.10' });
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('22 t');
    expect(w[0]).toContain('50,35 t');
  });
  it('uyumlu sertifika uyarı vermez', () => {
    expect(certWarnings({ net_weight_kg: 50350, batch_no: 'X', hs_code: '2827.10', parameters: [P('Mass fraction of moisture, %, not more than', '0.2', '0.08')] }, { invoiceNetKg: 50350, hsCode: '282710' })).toEqual([]);
  });
  it('fmtTonsEn', () => {
    expect(fmtTonsEn(22000)).toBe('22 t');
    expect(fmtTonsEn(50350)).toBe('50.35 t');
  });
});
