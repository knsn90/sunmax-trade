import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { tradeFileService } from '@/services/tradeFileService';
import { useTheme } from '@/contexts/ThemeContext';
import type { TradeFile } from '@/types/database';
import { AlertTriangle, Trash2, FolderX } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  file: TradeFile;
  txnCount?: number;
  onConfirm: (keepDocuments: boolean) => void;
  isDeleting?: boolean;
}

export function DeleteTradeFileDialog({ open, onClose, file, txnCount = 0, onConfirm, isDeleting }: Props) {
  useTheme();

  // Liste sorguları belge alt-kayıtlarını getirmiyor → gerçek sayıları diyalog açılınca çek.
  const { data: linked, isLoading: countsLoading, isError: countsError } = useQuery({
    queryKey: ['trade-file-linked-docs', file.id],
    queryFn: () => tradeFileService.countLinkedDocuments(file.id),
    enabled: open,
    staleTime: 0,
  });

  const proformaCount  = Math.max(file.proformas?.length  ?? 0, linked?.proformas ?? 0);
  const invoiceCount   = Math.max(file.invoices?.length   ?? 0, linked?.invoices ?? 0);
  const packingCount   = Math.max(file.packing_lists?.length ?? 0, linked?.packingLists ?? 0);
  const txnTotal       = Math.max(txnCount, linked?.transactions ?? 0);
  // Sayım başarısız olursa güvenli taraf: seçimi yine de sor.
  const hasDocuments   = countsError || proformaCount > 0 || invoiceCount > 0 || packingCount > 0 || txnTotal > 0;

  return (
    <Dialog open={open} onOpenChange={v => { if (!v && !isDeleting) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3 pr-8">
            <div className="w-9 h-9 rounded-xl bg-red-50 flex items-center justify-center shrink-0">
              <AlertTriangle className="h-4.5 w-4.5 text-red-500" />
            </div>
            <div>
              <DialogTitle className="text-[15px]">Dosyayı Sil</DialogTitle>
              <p className="text-[11px] text-gray-400 font-mono mt-0.5">{file.file_no}</p>
            </div>
          </div>
        </DialogHeader>

        {countsLoading ? (
          <div className="flex items-center justify-center gap-2 py-6">
            <div className="w-4 h-4 border-2 border-gray-200 border-t-red-500 rounded-full animate-spin" />
            <span className="text-[11px] text-gray-400">Bağlı belgeler kontrol ediliyor…</span>
          </div>
        ) : hasDocuments ? (
          <>
            {/* Bağlı belgeler özeti */}
            <div className="mt-2 px-4 py-3 bg-amber-50 rounded-xl border border-amber-100">
              <p className="text-[12px] font-semibold text-amber-800 mb-2">
                {countsError ? 'Bağlı belgeler kontrol edilemedi — belgeler ne olsun?' : 'Bu dosyaya bağlı belgeler mevcut:'}
              </p>
              <div className="flex flex-wrap gap-2">
                {proformaCount > 0 && (
                  <span className="px-2 py-1 bg-white rounded-lg text-[11px] font-semibold text-amber-700 border border-amber-200">
                    {proformaCount} Proforma
                  </span>
                )}
                {invoiceCount > 0 && (
                  <span className="px-2 py-1 bg-white rounded-lg text-[11px] font-semibold text-amber-700 border border-amber-200">
                    {invoiceCount} Fatura
                  </span>
                )}
                {packingCount > 0 && (
                  <span className="px-2 py-1 bg-white rounded-lg text-[11px] font-semibold text-amber-700 border border-amber-200">
                    {packingCount} Paketleme Listesi
                  </span>
                )}
                {txnTotal > 0 && (
                  <span className="px-2 py-1 bg-white rounded-lg text-[11px] font-semibold text-amber-700 border border-amber-200">
                    {txnTotal} Mali İşlem
                  </span>
                )}
              </div>
            </div>

            {/* Seçenekler */}
            <div className="mt-3 space-y-2">
              {/* Hepsini Çöp Kutusuna At */}
              <button
                onClick={() => onConfirm(false)}
                disabled={isDeleting}
                className="w-full flex items-start gap-3 px-4 py-3.5 rounded-xl border-2 border-red-200 bg-red-50 hover:bg-red-100 hover:border-red-300 transition-colors text-left disabled:opacity-50 group"
              >
                <div className="w-8 h-8 rounded-lg bg-red-100 group-hover:bg-red-200 flex items-center justify-center shrink-0 transition-colors mt-0.5">
                  <Trash2 className="h-3.5 w-3.5 text-red-600" />
                </div>
                <div>
                  <p className="text-[13px] font-bold text-red-700">Hepsini Çöp Kutusuna At</p>
                  <p className="text-[11px] text-red-500 mt-0.5">
                    Dosya ve tüm bağlı belgeler çöp kutusuna taşınır, geri alınabilir.
                  </p>
                </div>
              </button>

              {/* Sadece Dosyayı Sil */}
              <button
                onClick={() => onConfirm(true)}
                disabled={isDeleting}
                className="w-full flex items-start gap-3 px-4 py-3.5 rounded-xl border-2 border-gray-200 bg-gray-50 hover:bg-gray-100 hover:border-gray-300 transition-colors text-left disabled:opacity-50 group"
              >
                <div className="w-8 h-8 rounded-lg bg-gray-100 group-hover:bg-gray-200 flex items-center justify-center shrink-0 transition-colors mt-0.5">
                  <FolderX className="h-3.5 w-3.5 text-gray-600" />
                </div>
                <div>
                  <p className="text-[13px] font-bold text-gray-800">Sadece Dosyayı Çöp Kutusuna At</p>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    Belgeler silinmez, listelerde <span className="font-semibold text-orange-600">Eşlenmedi</span> olarak işaretlenir.
                  </p>
                </div>
              </button>
            </div>
          </>
        ) : (
          /* Bağlı belge yok — basit onay */
          <div className="mt-2">
            <p className="text-[13px] text-gray-600">
              Bu dosya çöp kutusuna taşınacak. Çöp kutusundan geri alabilir veya kalıcı silebilirsiniz.
            </p>
            <button
              onClick={() => onConfirm(false)}
              disabled={isDeleting}
              className="mt-4 w-full h-10 rounded-xl text-white text-[13px] font-bold disabled:opacity-50 transition-opacity hover:opacity-90"
              style={{ background: '#dc2626' }}
            >
              {isDeleting ? 'Taşınıyor…' : 'Çöp Kutusuna At'}
            </button>
          </div>
        )}

        {/* İptal */}
        <div className="mt-1 flex justify-end">
          <button
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 h-9 rounded-xl text-[12px] font-semibold text-gray-500 hover:text-gray-800 hover:bg-gray-100 transition-colors disabled:opacity-50"
          >
            İptal
          </button>
        </div>

        {isDeleting && (
          <div className="flex items-center justify-center gap-2 py-1">
            <div className="w-4 h-4 border-2 border-gray-200 border-t-red-500 rounded-full animate-spin" />
            <span className="text-[11px] text-gray-400">Siliniyor…</span>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
