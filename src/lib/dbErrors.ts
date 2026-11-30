/**
 * Veritabanı kısıt hatalarını kullanıcıya anlaşılır Türkçe mesaja çevirir.
 * Tanınmayan hatalar olduğu gibi döner.
 */
const CONSTRAINT_MESSAGES: Record<string, string> = {
  trade_files_etd_before_eta_check: 'ETD (kalkış) tarihi ETA (varış) tarihinden sonra olamaz.',
  trade_files_not_own_parent_check: 'Bir dosya kendi partisi olamaz.',
  trade_files_parent_batch_no_uniq: 'Bu ana dosyada aynı parti numarası zaten var.',
  trade_files_free_days_check: 'Serbest gün sayısı negatif olamaz.',
  trade_files_demurrage_rate_check: 'Demuraj ücreti negatif olamaz.',
  trade_files_tolerance_pct_check: 'Miktar toleransı %0 ile %50 arasında olmalı.',
  trade_files_net_weight_check: 'Net ağırlık negatif olamaz.',
  trade_files_net_le_gross_check: 'Net ağırlık brüt ağırlıktan büyük olamaz.',
};

export function dbErrorMessage(err: { message?: string | null } | null | undefined): string {
  const msg = err?.message ?? 'Bilinmeyen hata';
  for (const [name, text] of Object.entries(CONSTRAINT_MESSAGES)) {
    if (msg.includes(name)) return text;
  }
  return msg;
}
