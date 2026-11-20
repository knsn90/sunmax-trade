import { useSettings } from '@/hooks/useSettings';
import type { DocProfile } from '@/types/database';

/**
 * Firmanın belge/ekran profili. Varsayılan 'standard' (SUNPLUS — bugünkü davranış).
 * 'export_container' yalnız Esenkim'de: konteyner kartı, ihracat şablonları vb.
 * Ayarlar yüklenmeden 'standard' döner → SUNPLUS ekranı hiçbir an değişmez.
 */
export function useDocProfile(): { profile: DocProfile; isExport: boolean } {
  const { data } = useSettings();
  const profile: DocProfile = data?.doc_profile === 'export_container' ? 'export_container' : 'standard';
  return { profile, isExport: profile === 'export_container' };
}
