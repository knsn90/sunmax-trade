/**
 * Gecikme bildir diyaloğu — revize ETA + neden (TradeFileDetailPage'ten taşındı).
 * Açıldığında dosyadaki mevcut revize ETA / gecikme notuyla başlar.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TradeFile } from '@/types/database';
import { useNoteDelay } from '@/hooks/useTradeFiles';
import { fDate } from '@/lib/formatters';
import { MonoDatePicker } from '@/components/ui/MonoDatePicker';

export function NoteDelayDialog({ file, accent, onClose }: { file: TradeFile; accent: string; onClose: () => void }) {
  const { t } = useTranslation('tradeFiles');
  const { t: tc } = useTranslation('common');
  const noteDelay = useNoteDelay();
  const [delayEta, setDelayEta] = useState(file.revised_eta ?? '');
  const [delayNotes, setDelayNotes] = useState(file.delay_notes ?? '');
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm" onClick={() => onClose()} />
      <div className="fixed inset-x-4 top-1/2 -translate-y-1/2 z-50 bg-white rounded-2xl shadow-2xl p-5 max-w-sm mx-auto">
        <div className="text-[15px] font-bold text-gray-900 mb-1">{t('detail.delay.title')}</div>
        {file.eta && (
          <div className="text-[12px] text-gray-400 mb-4">
            {t('detail.delay.originalEta', { date: fDate(file.eta) })}
          </div>
        )}
        <label className="text-[10px] font-bold uppercase tracking-wider text-gray-400">{t('detail.delay.newEtaLabel')}</label>
        <MonoDatePicker
          value={delayEta}
          onChange={v => setDelayEta(v)}
          className="w-full mt-1 mb-3 h-10 bg-white border border-gray-200 rounded-xl px-3 text-[13px] text-gray-900 focus:outline-none flex items-center justify-between overflow-hidden hover:bg-gray-50 transition-colors"
        />
        <label className="text-[10px] font-bold uppercase tracking-wider text-gray-400">{t('detail.delay.reasonLabel')}</label>
        <textarea
          value={delayNotes}
          onChange={e => setDelayNotes(e.target.value)}
          className="w-full mt-1 mb-4 px-3 py-2.5 rounded-xl border border-gray-200 text-[13px] resize-none outline-none focus:border-blue-400"
          rows={2}
          placeholder={t('detail.delay.placeholder')}
        />
        <div className="flex gap-2">
          <button
            onClick={() => onClose()}
            className="flex-1 h-10 rounded-xl border border-gray-200 text-[13px] font-semibold text-gray-600"
          >
            {tc('btn.cancel')}
          </button>
          <button
            onClick={() => {
              if (!delayEta) return;
              noteDelay.mutate({ id: file.id, revised_eta: delayEta, delay_notes: delayNotes || undefined });
              onClose();
            }}
            disabled={!delayEta || noteDelay.isPending}
            className="flex-1 h-10 rounded-xl text-white text-[13px] font-semibold disabled:opacity-50"
            style={{ background: accent }}
          >
            {t('detail.delay.saveBtn')}
          </button>
        </div>
      </div>
    </>
  );
}
