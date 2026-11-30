/**
 * Sipariş detayı — Olay Geçmişi kartı. Kim, ne zaman, neyi neyden neye değiştirdi;
 * dosyaya bağlı fatura / proforma / ambalaj listesi / mali işlem olayları dahil.
 * Kaynak: trade_file_history (migration 098). Yalnız açılınca yüklenir; fonksiyon
 * yoksa ya da hata verirse "Geçmiş yüklenemedi" gösterilir.
 */
import { useState } from 'react';
import { useTradeFileHistory } from '@/hooks/useTradeFiles';
import { describeHistoryEntry, type HistoryTone } from '@/lib/fileHistory';
import { cn } from '@/lib/utils';
import { HugeiconsIcon } from '@hugeicons/react';
import { WorkHistoryIcon, ArrowDown01Icon, ArrowUp01Icon } from '@hugeicons/core-free-icons';

const TONE_DOT: Record<HistoryTone, string> = {
  green: 'bg-green-400', blue: 'bg-blue-400', teal: 'bg-teal-500', amber: 'bg-amber-400', gray: 'bg-gray-300', red: 'bg-red-400',
};
const TONE_TEXT: Record<HistoryTone, string> = {
  green: 'text-green-700', blue: 'text-blue-700', teal: 'text-teal-700', amber: 'text-amber-700', gray: 'text-gray-600', red: 'text-red-700',
};

/** Yerel saatle gg.aa.yyyy ss:dd */
function fTimestamp(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const PAGE = 15;

export function FileHistoryCard({ fileId }: { fileId: string }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const { data, isLoading, isError } = useTradeFileHistory(fileId, 200, open);

  return (
    <div data-anchor="history" className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full px-6 py-3.5 flex items-center justify-between gap-3 text-left"
      >
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={WorkHistoryIcon} size={16} className="text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Olay Geçmişi</span>
          {open && data && data.length > 0 && (
            <span className="text-[10px] font-semibold text-gray-400">{data.length}{data.length >= 200 ? '+' : ''}</span>
          )}
        </div>
        <HugeiconsIcon icon={open ? ArrowUp01Icon : ArrowDown01Icon} size={14} className="text-gray-400" />
      </button>

      {open && (
        <div className="border-t border-[#F4F2EE]">
          {isLoading ? (
            <div className="flex justify-center py-8">
              <div className="w-5 h-5 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
            </div>
          ) : isError ? (
            <p className="px-6 py-4 text-[12px] text-gray-400">Geçmiş yüklenemedi.</p>
          ) : !data || data.length === 0 ? (
            <p className="px-6 py-4 text-[12px] text-gray-400">Kayıtlı olay yok.</p>
          ) : (
            <ol className="px-6 py-3">
              {data.slice(0, shown).map((e, i) => {
                const d = describeHistoryEntry(e);
                const last = i === Math.min(shown, data.length) - 1;
                return (
                  <li key={e.id} className="relative flex gap-3 pb-3">
                    {!last && <span className="absolute left-[3px] top-3 bottom-0 w-px bg-gray-100" />}
                    <span className={cn('relative mt-1.5 w-[7px] h-[7px] rounded-full shrink-0', TONE_DOT[d.tone])} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className={cn('text-[12px] font-semibold', TONE_TEXT[d.tone])}>{d.title}</span>
                        <span className="text-[11px] text-gray-400">
                          {e.user_name ?? 'Sistem'} · {fTimestamp(e.created_at)}
                        </span>
                      </div>
                      {d.changes.length > 0 && (
                        <ul className="mt-1 space-y-0.5">
                          {d.changes.map(c => (
                            <li key={c.field} className="text-[11px] text-gray-500 break-words">
                              <span className="text-gray-400">{c.label}:</span>{' '}
                              {c.from ? (
                                <><span className="line-through decoration-gray-300">{c.from}</span> → <span className="font-semibold text-gray-800">{c.to}</span></>
                              ) : (
                                <span className="font-semibold text-gray-800">{c.to}</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {data && data.length > shown && (
            <div className="px-6 pb-4">
              <button
                onClick={() => setShown(s => s + PAGE * 2)}
                className="text-[11px] font-semibold text-gray-500 hover:text-gray-700 px-2 py-1 rounded-lg hover:bg-gray-50"
              >
                Daha eski olayları göster ({data.length - shown})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
