/** Alt parti belge listesi + toplu belge yazdırma (TradeFileDetailPage'ten taşındı). */
import { useNavigate } from 'react-router-dom';
import type { Invoice, PackingList, TradeFile } from '@/types/database';
import type { CurrencyCode } from '@/types/enums';
import { fN, fDate, fCurrency } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { printInvoice, printPackingList } from '@/lib/printDocument';
import { buildConsolidatedPackingList, buildConsolidatedInvoice } from '@/lib/consolidatedDocs';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ExternalLink, Printer } from 'lucide-react';

export function BatchDocsDialog({
  file, batchDocsOpen, setBatchDocsOpen, batchDocsType, tUnit, settings, defaultBank, accent,
}: {
  file: TradeFile;
  batchDocsOpen: boolean;
  setBatchDocsOpen: (open: boolean) => void;
  batchDocsType: 'invoice' | 'packing_list';
  tUnit: string;
  settings: Parameters<typeof printInvoice>[1] | undefined;
  defaultBank: Parameters<typeof printInvoice>[2];
  accent: string;
}) {
  const navigate = useNavigate();
  return (
    <Dialog open={batchDocsOpen} onOpenChange={setBatchDocsOpen}>
      <DialogContent size="lg">
        <DialogTitle className="sr-only">Alt Parti Belgeleri</DialogTitle>
        <div className="sticky top-0 bg-white z-10 pb-3 border-b border-[#F4F2EE]">
          <p className="text-[14px] font-bold text-gray-900">
            {batchDocsType === 'invoice' ? 'Ticari Fatura' : 'Ambalaj Listesi'} — Alt Partiler
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5">{file.customer?.name} · {file.file_no}</p>
        </div>

        <div className="mt-3 space-y-3">
          {(file.batches ?? []).length === 0 && (
            <p className="text-[12px] text-gray-400 text-center py-8">Alt parti bulunamadı</p>
          )}
          {(file.batches ?? []).map((batch) => {
            const docs = batchDocsType === 'invoice'
              ? (batch.invoices ?? []).filter(i => i.invoice_type === 'commercial')
              : (batch.packing_lists ?? []);
            return (
              <div key={batch.id} className="bg-gray-50 rounded-xl overflow-hidden">
                {/* Batch başlık */}
                <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-100">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono font-bold text-gray-500 bg-gray-200 px-2 py-0.5 rounded-md">{batch.file_no}</span>
                    <span className="text-[10px] text-gray-400">{batch.tonnage_mt ? `${batch.tonnage_mt} ${tUnit}` : ''}</span>
                  </div>
                  <button
                    onClick={() => navigate(`/files/${batch.id}`)}
                    className="text-[10px] font-semibold text-gray-400 hover:text-gray-600 flex items-center gap-1"
                  >
                    <ExternalLink className="h-3 w-3" /> Dosyaya git
                  </button>
                </div>
                {/* Belgeler */}
                {docs.length === 0 ? (
                  <div className="px-4 py-3 text-[11px] text-gray-400 italic">Belge yok</div>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {batchDocsType === 'invoice'
                      ? (batch.invoices ?? []).filter(i => i.invoice_type === 'commercial').map(inv => (
                        <div key={inv.id} className="flex items-center justify-between px-4 py-3">
                          <div>
                            <p className="text-[12px] font-semibold text-gray-800">{inv.invoice_no}</p>
                            <p className="text-[10px] text-gray-400">{inv.invoice_date ? fDate(inv.invoice_date) : '—'}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            {inv.total != null && (
                              <span className="text-[12px] font-bold text-gray-900">
                                {fCurrency(inv.total, (inv.currency ?? 'USD') as 'USD' | 'EUR' | 'TRY' | 'AED')}
                              </span>
                            )}
                            <span className={cn(
                              'text-[10px] font-semibold px-2 py-0.5 rounded-full',
                              inv.doc_status === 'approved'
                                ? 'bg-green-100 text-green-700'
                                : 'bg-amber-100 text-amber-700',
                            )}>
                              {inv.doc_status === 'approved' ? 'Onaylı' : 'Taslak'}
                            </span>
                          </div>
                        </div>
                      ))
                      : (batch.packing_lists ?? []).map(pl => (
                        <div key={pl.id} className="flex items-center justify-between px-4 py-3">
                          <div>
                            <p className="text-[12px] font-semibold text-gray-800">{pl.packing_list_no}</p>
                            {pl.total_admt != null && (
                              <p className="text-[10px] text-gray-400">{fN(pl.total_admt, 3)} {tUnit}</p>
                            )}
                          </div>
                          <span className={cn(
                            'text-[10px] font-semibold px-2 py-0.5 rounded-full',
                            pl.doc_status === 'approved'
                              ? 'bg-green-100 text-green-700'
                              : 'bg-amber-100 text-amber-700',
                          )}>
                            {pl.doc_status === 'approved' ? 'Onaylı' : 'Taslak'}
                          </span>
                        </div>
                      ))
                    }
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Toplu belge: tüm partilerin toplamı (kaydedilmez, yazdır/PDF) */}
        {(() => {
          if ((file.batches ?? []).length === 0) return null;
          const isInv = batchDocsType === 'invoice';
          const res = isInv ? buildConsolidatedInvoice(file) : buildConsolidatedPackingList(file);
          if (!res) return null;
          if ('error' in res && res.error) {
            return <p className="mt-3 text-[11px] text-red-600 bg-red-50 rounded-lg px-3 py-2">{res.error}</p>;
          }
          const ok = res as { doc: PackingList | Invoice; count: number; allApproved: boolean };
          const pl = !isInv ? (ok.doc as PackingList) : null;
          const inv = isInv ? (ok.doc as Invoice) : null;
          return (
            <div className="mt-3 rounded-xl border border-[#ECECEC] bg-gray-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Toplam · {ok.count} parti belgesi</p>
                <p className="text-[13px] font-extrabold text-gray-900 mt-0.5">
                  {isInv
                    ? <>{fN(inv!.quantity_admt, 3)} {tUnit} · {fCurrency(inv!.total, (inv!.currency ?? 'USD') as CurrencyCode)}</>
                    : <>{fN(pl!.total_admt, 3)} {tUnit} · {pl!.packing_list_items?.length ?? 0} araç · {fN(pl!.total_gross_kg, 0)} kg</>}
                </p>
                {!ok.allApproved && <p className="text-[10px] text-amber-600 mt-0.5">Onaysız parti belgesi var — taslak olarak basılır</p>}
              </div>
              {settings && (
                <button
                  onClick={() => isInv
                    ? printInvoice(inv!, settings, defaultBank, !ok.allApproved)
                    : printPackingList(pl!, settings, !ok.allApproved)}
                  className="h-8 px-4 rounded-lg text-white text-[12px] font-semibold flex items-center gap-1.5 shadow-sm hover:opacity-90"
                  style={{ background: accent }}
                >
                  <Printer className="h-3.5 w-3.5" /> Toplu {isInv ? 'Fatura' : 'Ambalaj Listesi'} · Yazdır / PDF
                </button>
              )}
            </div>
          );
        })()}

        <div className="flex justify-end pt-3 border-t border-gray-100 mt-2">
          <button
            onClick={() => setBatchDocsOpen(false)}
            className="px-4 h-8 rounded-lg text-[12px] font-semibold text-gray-500 hover:bg-gray-100 transition-colors"
          >
            Kapat
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
