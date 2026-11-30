/** İptal nedeni diyaloğu (TradeFileDetailPage'ten taşındı). */
import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';

export function CancelReasonDialog({
  cancelModalOpen, setCancelModalOpen, cancelReasonText, setCancelReasonText, confirmCancellation, isPending,
}: {
  cancelModalOpen: boolean;
  setCancelModalOpen: (open: boolean) => void;
  cancelReasonText: string;
  setCancelReasonText: (v: string) => void;
  confirmCancellation: () => void;
  isPending: boolean;
}) {
  const { t } = useTranslation('tradeFiles');
  const { t: tc } = useTranslation('common');
  return (
    <Dialog open={cancelModalOpen} onOpenChange={setCancelModalOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('detail.cancelModal.title')}</DialogTitle>
        </DialogHeader>
        <div className="py-2 space-y-3">
          <p className="text-sm text-gray-500">{t('detail.cancelModal.body')}</p>
          <textarea
            className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-red-200"
            rows={4}
            placeholder={t('detail.cancelModal.placeholder')}
            value={cancelReasonText}
            onChange={e => setCancelReasonText(e.target.value)}
            autoFocus
          />
        </div>
        <DialogFooter>
          <button
            className="px-4 py-2 rounded-xl text-sm font-medium text-gray-600 bg-gray-100 hover:bg-gray-200"
            onClick={() => setCancelModalOpen(false)}
          >{tc('btn.cancel')}</button>
          <button
            className="px-4 py-2 rounded-xl text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
            onClick={confirmCancellation}
            disabled={isPending || !cancelReasonText.trim()}
          >{t('detail.cancelModal.confirmBtn')}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
