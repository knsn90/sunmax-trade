import { describe, it, expect } from 'vitest';
import { dbErrorMessage } from './dbErrors';

describe('dbErrorMessage', () => {
  it('bilinen kısıtı Türkçeye çevirir', () => {
    expect(dbErrorMessage({ message: 'new row for relation "trade_files" violates check constraint "trade_files_etd_before_eta_check"' }))
      .toMatch(/ETD/);
    expect(dbErrorMessage({ message: 'duplicate key value violates unique constraint "trade_files_parent_batch_no_uniq"' }))
      .toMatch(/parti numarası/);
  });
  it('tanınmayan hatayı aynen döndürür', () => {
    expect(dbErrorMessage({ message: 'permission denied' })).toBe('permission denied');
    expect(dbErrorMessage(null)).toBe('Bilinmeyen hata');
  });
});
