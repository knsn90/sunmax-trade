/** Tamamlanma engeli — eksik belge listesi (TradeFileDetailPage'ten taşındı). */
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

export interface CompletionChecks {
  purchaseCovered: boolean;
  saleCovered: boolean;
  hasProforma: boolean;
  hasPackingList: boolean;
  hasCommInvoice: boolean;
}
export type CompletionDoc = 'purchase' | 'sale' | 'proforma' | 'packing' | 'invoice';

export function CompletionBlockerDialog({
  open, setCompletionBlockerOpen, completionChecks, accent, onAdd, onComplete,
}: {
  open: boolean;
  setCompletionBlockerOpen: (open: boolean) => void;
  completionChecks: CompletionChecks | null;
  accent: string;
  /** Eksik belgeyi eklemek için ilgili ekranı açar */
  onAdd: (doc: CompletionDoc) => void;
  onComplete: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={setCompletionBlockerOpen}>
      <DialogContent className="max-w-sm p-0 gap-0 overflow-hidden">
        <DialogTitle className="sr-only">Belge Kontrolü</DialogTitle>
        {/* Header */}
        <div className="px-6 pt-6 pb-4 border-b border-gray-100">
          <div className="flex items-center gap-2 mb-1">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
            <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Belge Kontrolü</span>
          </div>
          <p className="text-[13px] font-semibold text-gray-800">Dosya tamamlanamıyor</p>
          <p className="text-[11px] text-gray-400 mt-0.5">Aşağıdaki belgeler tamamlanmadan dosya kapatılamaz.</p>
        </div>
        {/* Checklist */}
        <div className="divide-y divide-dashed divide-gray-100">
          {completionChecks && ([
            {
              ok: completionChecks.purchaseCovered,
              label: 'Satın Alma Faturası',
              sub: 'Muhasebe → Satın Alma Faturası',
              onAdd: () => onAdd('purchase'),
            },
            {
              ok: completionChecks.saleCovered,
              label: 'Satış Faturası',
              sub: 'Muhasebe → Satış Faturası',
              onAdd: () => onAdd('sale'),
            },
            {
              ok: completionChecks.hasProforma,
              label: 'Proforma Fatura',
              sub: 'Belgeler → Proforma',
              onAdd: () => onAdd('proforma'),
            },
            {
              ok: completionChecks.hasPackingList,
              label: 'Ambalaj Listesi',
              sub: 'Belgeler → Ambalaj Listesi',
              onAdd: () => onAdd('packing'),
            },
            {
              ok: completionChecks.hasCommInvoice,
              label: 'Ticari Fatura',
              sub: 'Belgeler → Ticari Fatura',
              onAdd: () => onAdd('invoice'),
            },
          ].map(item => (
            <div key={item.label} className="flex items-center justify-between px-6 py-3">
              <div>
                <div className={cn('text-[12px] font-semibold', item.ok ? 'text-gray-700' : 'text-gray-900')}>{item.label}</div>
                <div className="text-[10px] text-gray-400 mt-0.5">{item.sub}</div>
              </div>
              {item.ok
                ? <span className="text-[10px] font-bold text-green-600 bg-green-50 px-2 py-0.5 rounded-full">✓ Tamam</span>
                : (
                  <button
                    onClick={item.onAdd}
                    className="flex items-center gap-1 text-[11px] font-semibold text-white px-2.5 py-1 rounded-full transition-opacity hover:opacity-90"
                    style={{ background: accent }}
                  >
                    + Ekle
                  </button>
                )
              }
            </div>
          )))}
        </div>
        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-100 flex justify-end gap-2">
          <button
            onClick={() => setCompletionBlockerOpen(false)}
            className="px-4 py-2 rounded-xl text-[12px] font-semibold text-gray-500 hover:text-gray-700 hover:bg-gray-100 transition-colors"
          >
            Kapat
          </button>
          {completionChecks && Object.values(completionChecks).every(Boolean) && (
            <button
              onClick={onComplete}
              className="px-4 py-2 rounded-xl text-[12px] font-semibold text-white transition-opacity hover:opacity-90"
              style={{ background: accent }}
            >
              Tamamla
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
