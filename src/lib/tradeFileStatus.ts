import type { TradeFileStatus } from '@/types/enums';

/**
 * Sipariş dosyası için izin verilen durum geçişleri.
 * Veritabanındaki validate_trade_file_status() trigger'ı (migration 087) ile AYNI olmalı —
 * birini değiştirirken diğerini de güncelle.
 */
export const ALLOWED_STATUS_TRANSITIONS: Record<TradeFileStatus, readonly TradeFileStatus[]> = {
  request:   ['sale', 'cancelled'],
  sale:      ['delivery', 'completed', 'request', 'cancelled'],
  delivery:  ['completed', 'sale', 'cancelled'],
  completed: ['delivery'],
  cancelled: ['request'],
};

export function canChangeStatus(from: TradeFileStatus, to: TradeFileStatus): boolean {
  return from === to || ALLOWED_STATUS_TRANSITIONS[from]?.includes(to) === true;
}
