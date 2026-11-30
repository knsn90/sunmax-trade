/** Alış / hizmet faturası için alt parti seçici (TradeFileDetailPage'ten taşındı). */
import { useTranslation } from 'react-i18next';
import type { TradeFile } from '@/types/database';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export function BatchSelectorDialog({ file, batchSelectorOpen, setBatchSelectorOpen, tUnit, onSelect }: {
  file: TradeFile;
  batchSelectorOpen: 'purchase' | 'svc' | null;
  setBatchSelectorOpen: (v: null) => void;
  tUnit: string;
  /** Seçilen parti için faturayı açar */
  onSelect: (batchId: string, type: 'purchase' | 'svc' | null) => void;
}) {
  const { t: tc } = useTranslation('common');
  return (
    <Dialog open={!!batchSelectorOpen} onOpenChange={(o) => { if (!o) setBatchSelectorOpen(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-[14px] font-bold text-gray-900">
            {batchSelectorOpen === 'purchase' ? 'Satın Alma Faturası' : 'Hizmet Faturası'} — Parti Seç
          </DialogTitle>
          <p className="text-[11px] text-gray-400 mt-0.5">Fatura hangi alt parti için düzenlenecek?</p>
        </DialogHeader>

        <div className="mt-3 space-y-1.5">
          {(file.batches ?? []).map(batch => (
            <button
              key={batch.id}
              onClick={() => onSelect(batch.id, batchSelectorOpen)}
              className="w-full flex items-center justify-between px-4 py-3 rounded-xl hover:bg-gray-50 border border-gray-100 transition-colors text-left group"
            >
              <div>
                <p className="text-[13px] font-semibold text-gray-800">{batch.file_no}</p>
                <p className="text-[10px] text-gray-400">{batch.tonnage_mt ? `${batch.tonnage_mt} ${tUnit}` : ''} · {tc('status.' + batch.status)}</p>
              </div>
              <span className="text-[10px] font-mono text-gray-300 group-hover:text-gray-500">Seç →</span>
            </button>
          ))}
        </div>

        <div className="flex justify-end pt-3 border-t border-gray-100 mt-2">
          <button
            onClick={() => setBatchSelectorOpen(null)}
            className="px-4 h-8 rounded-lg text-[12px] font-semibold text-gray-500 hover:bg-gray-100 transition-colors"
          >
            İptal
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
