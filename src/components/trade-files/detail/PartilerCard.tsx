import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDeleteTradeFileWithChoice } from '@/hooks/useTradeFiles';
import { DeleteTradeFileDialog } from '@/components/trade-files/DeleteTradeFileDialog';
import { cn } from '@/lib/utils';
import { Trash2, ChevronDown, ChevronUp, Plus, Layers } from 'lucide-react';

// ── Partiler Kartı ────────────────────────────────────────────────────────────
export const TRANSPORT_LABEL: Record<string, string> = {
  // Gerçek DB değerleri: truck | railway | sea (eski anahtarlar geriye dönük)
  truck: 'Kara (TIR)', railway: 'Demiryolu', sea: 'Gemi',
  road: 'TIR', rail: 'Vagon', air: 'Uçak', mixed: 'Karma',
};

export function PartilerCard({
  file, writable, accent, onNewBatch, collapsed = false, onToggle,
}: {
  file: import('@/types/database').TradeFile;
  writable: boolean;
  accent: string;
  onNewBatch: () => void;
  collapsed?: boolean;
  onToggle?: () => void;
}) {
  const navigate = useNavigate();
  const deleteFile = useDeleteTradeFileWithChoice();
  const batches = file.batches ?? [];
  const tUnit = file.product?.unit ?? 'MT'; // Ürün birimi: MT veya ADMT
  const [pendingDeleteBatch, setPendingDeleteBatch] = useState<typeof batches[number] | null>(null);

  function handleDeleteBatch(e: React.MouseEvent, batch: typeof batches[number]) {
    e.stopPropagation();
    setPendingDeleteBatch(batch);
  }
  if (batches.length === 0 && !writable) return null;

  const usedTon   = batches.filter(b => b.status !== 'cancelled').reduce((s, b) => s + batchDeliveredAdmt(b), 0);
  const totalTon  = file.tonnage_mt ?? 0;
  const pct       = totalTon > 0 ? Math.min(100, Math.round((usedTon / totalTon) * 100)) : 0;
  const remaining = Math.max(0, totalTon - usedTon);

  const STATUS_DOT: Record<string, string> = {
    request: 'bg-amber-400', sale: 'bg-blue-400',
    delivery: 'bg-teal-500', completed: 'bg-green-400', cancelled: 'bg-gray-300',
  };

  return (
    <>
    <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      {/* Header */}
      <div
        className={cn('px-4 md:px-6 py-3 md:py-4 border-b border-[#F4F2EE] flex items-center justify-between', onToggle ? 'cursor-pointer select-none focus-visible:outline-none focus-visible:bg-gray-50' : '')}
        onClick={onToggle}
        role={onToggle ? 'button' : undefined}
        tabIndex={onToggle ? 0 : undefined}
        aria-expanded={onToggle ? !collapsed : undefined}
        onKeyDown={onToggle ? e => {
          // Yalnız başlığın kendisi odaktayken; içteki butonların Enter/Space'i karışmasın
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onToggle(); }
        } : undefined}
      >
        <div className="flex items-center gap-2.5">
          <Layers className="h-4 w-4 text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Partiler</span>
          {batches.length > 0 && (
            <span className="text-[10px] font-semibold bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full">
              {batches.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {writable && (
            <button
              onClick={e => { e.stopPropagation(); onNewBatch(); }}
              disabled={remaining <= 0 && totalTon > 0}
              className="flex items-center gap-1.5 px-3 h-7 rounded-xl text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40"
              style={{ background: accent }}
            >
              <Plus className="h-3 w-3" /> Yeni Parti
            </button>
          )}
          {onToggle && (collapsed
            ? <ChevronDown className="h-3.5 w-3.5 text-gray-400 shrink-0" />
            : <ChevronUp className="h-3.5 w-3.5 text-gray-400 shrink-0" />
          )}
        </div>
      </div>

      {!collapsed && (
        <>
          {/* Progress bar — parti yokken gösterme */}
          {totalTon > 0 && batches.length > 0 && (
            <div className="px-6 py-3 border-b border-[#F4F2EE] bg-gray-50/40">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold text-gray-500">
                  Yüklenen: <strong className="text-gray-900">{usedTon.toLocaleString('tr-TR')} {tUnit}</strong>
                </span>
                <span className="text-[11px] font-semibold text-gray-500">
                  Kalan: <strong className={remaining > 0 ? 'text-amber-600' : 'text-green-600'}>
                    {remaining.toLocaleString('tr-TR')} {tUnit}
                  </strong>
                </span>
              </div>
              <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${pct}%`, background: pct === 100 ? '#16a34a' : accent }}
                />
              </div>
              <p className="text-[10px] text-gray-400 mt-1 text-right">{pct}% tamamlandı</p>
            </div>
          )}

          {/* Batch listesi */}
          {batches.length === 0 ? (
            // Kompakt boş durum (~56 px): ikon + tek satır
            <div className="flex items-center gap-3 px-6 py-4 text-gray-400">
              <Layers className="h-4 w-4 opacity-40 shrink-0" />
              <p className="text-[12px]">
                <span className="font-medium text-gray-500">Henüz parti yok</span>
                {writable && <span className="text-gray-400"> · kısmi sevkiyat için Yeni Parti ekleyin</span>}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-gray-50">
              {batches
                .slice()
                .sort((a, b) => (a.batch_no ?? 0) - (b.batch_no ?? 0))
                .map(b => (
                  <div
                    key={b.id}
                    className="group flex items-center gap-3 px-6 py-3.5 hover:bg-gray-50 transition-colors"
                  >
                    {/* Tıklanabilir alan */}
                    <button
                      onClick={() => navigate(`/files/${b.id}`)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left"
                    >
                      <div
                        className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 text-white text-[11px] font-bold"
                        style={{ background: accent + 'dd' }}
                      >
                        P{b.batch_no}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] font-semibold text-gray-800">{b.file_no}</p>
                        <p className="text-[11px] text-gray-400">
                          {batchDeliveredAdmt(b) ? `${batchDeliveredAdmt(b).toLocaleString('tr-TR')} ${tUnit}` : '—'}
                          {b.transport_mode ? ` · ${TRANSPORT_LABEL[b.transport_mode] ?? b.transport_mode}` : ''}
                          {b.eta ? ` · ETA ${b.eta}` : ''}
                        </p>
                      </div>
                      <span className={cn('w-2 h-2 rounded-full shrink-0', STATUS_DOT[b.status] ?? 'bg-gray-300')} />
                    </button>
                    {/* Sil butonu — sadece writable modda, hover'da görünür */}
                    {writable && (
                      <button
                        onClick={(e) => handleDeleteBatch(e, b)}
                        disabled={deleteFile.isPending}
                        className="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
                        title="Partiyi sil"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
            </div>
          )}
        </>
      )}
    </div>

    {pendingDeleteBatch && (
      <DeleteTradeFileDialog
        open={!!pendingDeleteBatch}
        onClose={() => setPendingDeleteBatch(null)}
        file={pendingDeleteBatch as unknown as import('@/types/database').TradeFile}
        onConfirm={async (keepDocuments) => {
          await deleteFile.mutateAsync({ id: pendingDeleteBatch.id, keepDocuments });
          setPendingDeleteBatch(null);
        }}
        isDeleting={deleteFile.isPending}
      />
    )}
  </>
  );
}

/** Partinin gerçek teslim ADMT'si: delivered_admt girildiyse onu, yoksa planlanan tonnage_mt.
 *  (P1 planı 201.000 olsa da gerçek teslim 201.942 ise 201.942 kullanılır.) */
export function batchDeliveredAdmt(b: { delivered_admt?: number | null; tonnage_mt?: number | null }): number {
  return b.delivered_admt && b.delivered_admt > 0 ? b.delivered_admt : (b.tonnage_mt ?? 0);
}
