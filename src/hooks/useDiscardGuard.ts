import { useCallback } from 'react';

const DISCARD_MESSAGE = 'Kaydedilmemiş değişiklikler var. Kapatırsanız kaybolacak — yine de kapatılsın mı?';

/**
 * Formda kaydedilmemiş değişiklik varken pencerenin kapanmasını onaya bağlar.
 * Kullanıcının kapatma yollarına (✕, mobil geri oku, İptal) bağlanır; kayıt
 * başarılı olduktan sonraki programatik kapatma ham onOpenChange'i çağırmalı.
 */
export function useDiscardGuard(isDirty: boolean, onOpenChange: (open: boolean) => void) {
  return useCallback(
    (open: boolean) => {
      if (!open && isDirty && !window.confirm(DISCARD_MESSAGE)) return;
      onOpenChange(open);
    },
    [isDirty, onOpenChange],
  );
}
