import { useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { useHeaderAction } from '@/contexts/HeaderContext';
import { useNavigate } from 'react-router-dom';
import { useTradeFilesPaginated, useDeleteTradeFileWithChoice, tradeFileKeys } from '@/hooks/useTradeFiles';
import { tradeFileService } from '@/services/tradeFileService';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DEFAULT_TRADE_FILE_SORT, nextSort, type TradeFileSort, type TradeFileSortKey } from '@/lib/tradeFileSort';
import { DeleteTradeFileDialog } from '@/components/trade-files/DeleteTradeFileDialog';
import { useAuth } from '@/hooks/useAuth';
import { canWrite } from '@/lib/permissions';
import { fN, fDate } from '@/lib/formatters';
import { NewFileModal } from '@/components/trade-files/NewFileModal';
import { QuickFileWizard } from '@/components/trade-files/QuickFileWizard';
// LoadingSpinner kaldırıldı — inline spinner kullanılıyor
import { cn } from '@/lib/utils';
import { fCurrency } from '@/lib/formatters';
import { Search, Plus, ChevronRight, MoreVertical, Pencil, Trash2, FolderOpen, Zap } from 'lucide-react';
import type { TradeFile } from '@/types/database';
import { useTheme } from '@/contexts/ThemeContext';
import { FileActivityPopover } from '@/components/trade-files/FileActivityPopover';
import { EntityAvatar } from '@/components/ui/shared';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowLeft01Icon, ArrowRight01Icon, Alert02Icon, ArrowUp01Icon, ArrowDown01Icon, ArrowUpDownIcon, Delete02Icon, FileExportIcon, Cancel01Icon } from '@hugeicons/core-free-icons';
import { pageWindow } from '@/lib/pagination';

// ─── Sayfalama: çok sayfada ilk/son + komşular, arada "…" ─────────────────────
function Pager({ current, total, accent, onPage, compact }: {
  current: number; total: number; accent: string; onPage: (p: number) => void; compact?: boolean;
}) {
  if (total <= 1) return null;
  const size = compact ? 'w-7 h-7' : 'w-8 h-8';
  const idle = compact ? 'bg-white text-gray-400 border border-gray-200' : 'bg-[#F4F2EE] text-[#8A8A8E] hover:bg-[#EAE7E0]';
  const arrow = (dir: -1 | 1) => {
    const target = current + dir;
    const disabled = target < 1 || target > total;
    return (
      <button
        type="button"
        onClick={() => !disabled && onPage(target)}
        disabled={disabled}
        aria-label={dir < 0 ? 'Önceki sayfa' : 'Sonraki sayfa'}
        className={cn(size, 'rounded-full flex items-center justify-center transition-all disabled:opacity-30', idle)}
      >
        <HugeiconsIcon icon={dir < 0 ? ArrowLeft01Icon : ArrowRight01Icon} size={14} />
      </button>
    );
  };
  return (
    <nav aria-label="Sayfalama" className="flex items-center justify-center gap-1.5">
      {arrow(-1)}
      {pageWindow(current, total).map((p, i) => p === 'gap' ? (
        <span key={`gap-${i}`} className="w-5 text-center text-[11px] text-gray-400" aria-hidden>…</span>
      ) : (
        <button
          key={p}
          type="button"
          onClick={() => onPage(p)}
          aria-label={`Sayfa ${p}`}
          aria-current={p === current ? 'page' : undefined}
          className={cn(size, 'rounded-full text-[11px] font-bold transition-all', p === current ? 'text-white shadow-sm' : idle)}
          style={p === current ? { background: accent } : {}}
        >
          {p}
        </button>
      ))}
      {arrow(1)}
    </nav>
  );
}

/** Liste yüklenemediğinde gösterilir — boş liste ile karıştırılmasın diye ayrı durum. */
function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center py-16 text-gray-400">
      <HugeiconsIcon icon={Alert02Icon} size={32} className="mb-2 text-amber-500 opacity-70" />
      <p className="text-sm font-medium text-gray-500">Dosyalar yüklenemedi</p>
      <p className="text-xs mt-1">Bağlantınızı kontrol edip tekrar deneyin.</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 text-[11px] font-semibold text-gray-500 hover:text-gray-700 transition-colors px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200"
      >
        Tekrar dene
      </button>
    </div>
  );
}

// ─── Status meta ───────────────────────────────────────────────────────────────
const STATUS_META: Record<string, { dot: string; text: string }> = {
  request:   { dot: 'bg-amber-400',  text: 'text-amber-700' },
  sale:      { dot: 'bg-blue-400',   text: 'text-blue-700' },
  delivery:  { dot: 'bg-teal-500',   text: 'text-teal-700' },
  completed: { dot: 'bg-green-400',  text: 'text-green-700' },
  cancelled: { dot: 'bg-gray-300',   text: 'text-gray-400' },
};

type FilterKey = 'all' | 'request' | 'sale' | 'delivery' | 'completed' | 'cancelled';

const PAGE_SIZE = 25;


// ─── Mobile row menu ───────────────────────────────────────────────────────────
function MobileRowMenu({
  onEdit, onDelete, writable,
}: {
  onEdit: () => void; onDelete: () => void; writable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);
  if (!writable) return <ChevronRight className="h-3.5 w-3.5 text-gray-300" />;
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={e => { e.stopPropagation(); setOpen(v => !v); }}
        className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-400"
      >
        <MoreVertical className="h-4 w-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-50 bg-white rounded-xl shadow-lg border border-gray-100 py-1 min-w-[120px]">
          <button
            onClick={e => { e.stopPropagation(); setOpen(false); onEdit(); }}
            className="w-full flex items-center gap-2 px-3 py-2 text-[12px] font-medium text-gray-700 hover:bg-gray-50"
          >
            <Pencil className="h-3.5 w-3.5 text-gray-400" /> Düzenle
          </button>
          <button
            onClick={e => { e.stopPropagation(); setOpen(false); onDelete(); }}
            className="w-full flex items-center gap-2 px-3 py-2 text-[12px] font-medium text-red-600 hover:bg-red-50"
          >
            <Trash2 className="h-3.5 w-3.5" /> Sil
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Mobile list row ───────────────────────────────────────────────────────────
function FileRow({ file, onClick, onEdit, onDelete, writable }: {
  file: TradeFile; onClick: () => void; onEdit: () => void; onDelete: () => void; writable: boolean;
}) {
  const { t } = useTranslation('tradeFiles');
  const { t: tc } = useTranslation('common');
  const custName = file.customer?.name ?? t('unknown');
  const meta = STATUS_META[file.status] ?? STATUS_META.request;

  return (
    <div
      className="flex items-center gap-3 px-4 py-3.5 bg-white active:bg-gray-50 cursor-pointer"
      onClick={onClick}
    >
      <EntityAvatar name={custName} logoUrl={file.customer?.logo_url} size="md" />
      <div className="flex-1 min-w-0">
        <div className="font-semibold text-[13px] text-gray-900 truncate" style={{ fontFamily: 'Manrope, sans-serif' }}>{custName}</div>
        <div className="text-[11px] text-gray-400 mt-0.5 truncate">
          {file.file_no} · {file.product?.name ?? '—'}
        </div>
        <div className="flex items-center gap-1.5 mt-1">
          <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', meta.dot)} />
          <span className={cn('text-[10px] font-semibold', meta.text)}>
            {tc(`status.${file.status}` as `status.${string}`)}
          </span>
          {file.tonnage_mt > 0 && (
            <span className="text-[10px] text-gray-400">· {fN(file.tonnage_mt, 3)} {file.product?.unit ?? 'MT'}</span>
          )}
          {file.selling_price && (
            <span className="text-[10px] text-gray-400">· {fCurrency(file.selling_price)}/MT</span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex flex-col items-end gap-1" onClick={e => e.stopPropagation()}>
          <span className="text-[11px] text-gray-400">{fDate(file.file_date)}</span>
          <div className="flex items-center gap-1">
            <FileActivityPopover file={file} />
            <MobileRowMenu onEdit={onEdit} onDelete={onDelete} writable={writable} />
          </div>
        </div>
        <ChevronRight className="h-3.5 w-3.5 text-gray-300 shrink-0" />
      </div>
    </div>
  );
}

// ─── Desktop table row ─────────────────────────────────────────────────────────
const ROW_BG: Record<string, string> = {
  completed: 'bg-[#16A34A]/[0.04] hover:bg-[#16A34A]/[0.07]',
  delivery:  'bg-[#0D9488]/[0.04] hover:bg-[#0D9488]/[0.07]',
};

function DesktopRow({ file, onClick, onEdit, onDelete, writable, selected, onToggle }: {
  file: TradeFile; onClick: () => void; onEdit: () => void; onDelete: () => void; writable: boolean;
  selected: boolean; onToggle: () => void;
}) {
  const { t } = useTranslation('tradeFiles');
  const { t: tc } = useTranslation('common');
  const custName = file.customer?.name ?? t('unknown');
  const meta = STATUS_META[file.status] ?? STATUS_META.request;
  const rowBg = ROW_BG[file.status] ?? 'hover:bg-[#FAF9F6]';
  return (
    <tr
      className={cn('border-b border-[#F4F2EE] cursor-pointer transition-colors', selected ? 'bg-[#F4F2EE]' : rowBg)}
      onClick={onClick}
    >
      <td className="pl-4 pr-0 py-3.5 w-8" onClick={e => e.stopPropagation()}>
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          aria-label={`${file.file_no} seç`}
          className="h-4 w-4 rounded border-gray-300 cursor-pointer accent-gray-900"
        />
      </td>
      <td className="px-4 py-3.5">
        <div className="flex items-center gap-3">
          <EntityAvatar name={custName} logoUrl={file.customer?.logo_url} size="sm" />
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[#0A0A0A] truncate">{custName}</div>
            <div className="text-[10px] font-mono text-[#A8A8AD] truncate">{file.file_no}</div>
            {file.creator?.full_name && (
              <div className="text-[10px] text-[#A8A8AD] truncate">↳ {file.creator.full_name}</div>
            )}
          </div>
        </div>
      </td>
      <td className="px-4 py-3.5">
        <div className="text-[12px] text-[#6F6F6F] truncate max-w-[240px]">{file.product?.name ?? '—'}</div>
      </td>
      <td className="px-4 py-3.5 text-[12px] font-semibold text-[#0A0A0A] whitespace-nowrap">{fN(file.tonnage_mt, 3)} {file.product?.unit ?? 'MT'}</td>
      <td className="px-4 py-3.5 text-[12px] text-[#8A8A8E] whitespace-nowrap">{fDate(file.file_date)}</td>
      <td className="px-4 py-3.5">
        <div className="flex items-center gap-1.5">
          <span className={cn('w-2 h-2 rounded-full shrink-0', meta.dot)} />
          <span className={cn('text-[11px] font-semibold', meta.text)}>
            {tc(`status.${file.status}` as `status.${string}`)}
          </span>
        </div>
      </td>
      <td className="px-4 py-3.5 whitespace-nowrap text-right" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-end gap-1">
          {/* Activity info icon — always visible */}
          <FileActivityPopover file={file} />

          {writable && (
            <>
              <button
                onClick={onEdit}
                className="flex items-center gap-1 text-[11px] font-medium text-[#8A8A8E] hover:text-[#0A0A0A] transition-colors px-2.5 py-1.5 rounded-full hover:bg-[#F4F2EE]"
              >
                <Pencil className="h-3 w-3" /> Düzenle
              </button>
              <button
                onClick={onDelete}
                className="flex items-center gap-1 text-[11px] font-medium text-[#8A8A8E] hover:text-[#EF4444] transition-colors px-2.5 py-1.5 rounded-full hover:bg-[#EF4444]/8"
              >
                <Trash2 className="h-3 w-3" /> Sil
              </button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

// ─── Page ──────────────────────────────────────────────────────────────────────
export function TradeFilesPage() {
  const { t } = useTranslation('tradeFiles');
  const { t: tc } = useTranslation('common');
  const navigate = useNavigate();
  const { profile } = useAuth();
  const deleteFile = useDeleteTradeFileWithChoice();
  const writable = canWrite(profile?.role);
  const { accent } = useTheme();

  const [newFileOpen, setNewFileOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [editFile, setEditFile] = useState<TradeFile | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TradeFile | null>(null);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<TradeFileSort>(DEFAULT_TRADE_FILE_SORT);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const qc = useQueryClient();
  const { setAction } = useHeaderAction();

  // Arama debounce — 350ms sonra sunucuya gönder
  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(id);
  }, [search]);

  // Filtre veya arama değişince ilk sayfaya dön
  useEffect(() => { setPage(1); }, [filter, debouncedSearch, sort]);
  // Seçim yalnız görünen sayfaya aittir — sayfa/filtre/sıra değişince temizlenir
  useEffect(() => { setSelected(new Set()); }, [filter, debouncedSearch, sort, page]);

  const { data: pageResult, isLoading, isError, refetch } = useTradeFilesPaginated(
    {
      status: filter !== 'all' ? filter as import('@/types/enums').TradeFileStatus : undefined,
      search: debouncedSearch,
      sort,
    },
    page,
    PAGE_SIZE,
  );

  const paged      = pageResult?.data  ?? [];
  const totalCount = pageResult?.count ?? 0;
  const totalPages  = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  const STATUS_FILTERS: { key: FilterKey; label: string }[] = [
    { key: 'all',       label: tc('all') },
    { key: 'request',   label: tc('status.request') },
    { key: 'sale',      label: tc('status.sale') },
    { key: 'delivery',  label: tc('status.delivery') },
    { key: 'completed', label: tc('status.completed') },
    { key: 'cancelled', label: tc('status.cancelled') },
  ];

  useEffect(() => {
    if (!writable) return;
    setAction(
      <button
        onClick={() => setNewFileOpen(true)}
        className="w-8 h-8 rounded-full flex items-center justify-center text-white shadow"
        style={{ background: accent }}
      >
        <Plus className="h-4 w-4" />
      </button>
    );
    return () => setAction(null);
  }, [writable, accent, setAction]);

  const selectedFiles = paged.filter(f => selected.has(f.id));
  const allOnPageSelected = paged.length > 0 && selectedFiles.length === paged.length;

  function toggleOne(id: string) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setSelected(allOnPageSelected ? new Set() : new Set(paged.map(f => f.id)));
  }

  async function exportSelected() {
    const XLSX = await import('xlsx');
    const rows = selectedFiles.map(f => ({
      'Dosya No': f.file_no,
      'Müşteri': f.customer?.name ?? '',
      'Ürün': f.product?.name ?? '',
      'Tonaj': f.tonnage_mt ?? null,
      'Birim': f.product?.unit ?? 'MT',
      'Tarih': fDate(f.file_date),
      'Durum': tc(`status.${f.status}` as `status.${string}`),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Dosyalar');
    XLSX.writeFile(wb, `ticaret-dosyalari-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  // Toplu silme: her dosya kendi işleminde (RPC) çöpe atılır; biri hata verirse diğerleri etkilenmez
  async function handleBulkDelete(keepDocuments: boolean) {
    setBulkDeleting(true);
    const failed: string[] = [];
    for (const f of selectedFiles) {
      try { await tradeFileService.deleteWithChoice(f.id, keepDocuments); }
      catch { failed.push(f.file_no); }
    }
    setBulkDeleting(false);
    setBulkDeleteOpen(false);
    setSelected(new Set());
    qc.invalidateQueries({ queryKey: tradeFileKeys.all });
    const ok = selectedFiles.length - failed.length;
    if (ok > 0) toast.success(`${ok} dosya çöp kutusuna taşındı`);
    if (failed.length > 0) toast.error(`Silinemedi: ${failed.join(', ')}`);
  }

  async function handleDeleteConfirm(keepDocuments: boolean) {
    if (!deleteTarget) return;
    await deleteFile.mutateAsync({ id: deleteTarget.id, keepDocuments });
    setDeleteTarget(null);
  }

  // isLoading guard kaldırıldı — sayfa hemen render edilir, içerik yüklenince görünür

  return (
    <>
      {/* ══════════════════════════════════════════════════════════════
          MOBILE
      ══════════════════════════════════════════════════════════════ */}
      <div className="tf-readable md:hidden flex flex-col min-h-screen -mx-4" style={{ background: '#f7f9fc' }}>

        {/* Hero */}
        {!searchOpen && (
          <div className="px-5 pt-2 pb-3">
            <div className="inline-block px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest mb-2" style={{ background: 'rgba(183,0,17,0.08)', color: '#b70011' }}>
              Ticaret Dosyaları
            </div>
            <h2
              className="text-[26px] font-extrabold text-gray-900 leading-tight tracking-tight"
              style={{ fontFamily: 'Manrope, sans-serif' }}
            >
              {filter === 'all' ? 'Tüm Dosyalar' : tc(`status.${filter}`)}<br />
              <span style={{ color: '#b70011' }}>— {totalCount} dosya</span>
            </h2>
          </div>
        )}

        <div className="px-4 pb-3">
          {searchOpen ? (
            <div className="flex items-center gap-2 bg-white rounded-full px-4 h-11 shadow-sm border border-gray-100">
              <Search className="h-4 w-4 text-gray-400 shrink-0" />
              <input
                autoFocus
                className="flex-1 text-sm outline-none bg-transparent placeholder:text-gray-400"
                placeholder={t('filters.search')}
                value={search}
                onChange={e => { setSearch(e.target.value); setPage(1); }}
              />
              <button
                className="text-xs font-semibold shrink-0"
                style={{ color: accent }}
                onClick={() => { setSearchOpen(false); setSearch(''); }}
              >
                {tc('btn.cancel')}
              </button>
            </div>
          ) : (
            <button
              className="w-full h-11 rounded-full flex items-center justify-center gap-2 font-semibold text-sm active:opacity-70 border"
              style={{ background: 'rgba(0,0,0,0.04)', borderColor: 'rgba(0,0,0,0.08)', color: '#6b7280' }}
              onClick={() => setSearchOpen(true)}
            >
              <Search className="h-4 w-4" />
              {tc('btn.search')}
            </button>
          )}
        </div>

        <div className="flex gap-1 bg-gray-100 p-1 rounded-2xl mx-4 mb-3 overflow-x-auto scrollbar-none">
          {STATUS_FILTERS.map(s => {
            const active = filter === s.key;
            return (
              <button
                key={s.key}
                onClick={() => { setFilter(s.key); setPage(1); }}
                className={`shrink-0 px-3.5 h-8 rounded-xl text-[11px] font-semibold transition-all whitespace-nowrap ${
                  active ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {s.label}{active && totalCount > 0 && <span className="ml-1 text-gray-500">({totalCount})</span>}
              </button>
            );
          })}
        </div>

        <div className="flex-1 mx-3 rounded-2xl overflow-hidden shadow-sm bg-white divide-y divide-gray-50">
          {isLoading ? (
            <div className="flex justify-center py-16">
              <div className="w-5 h-5 border-2 border-gray-200 border-t-red-500 rounded-full animate-spin" />
            </div>
          ) : isError ? (
            <LoadError onRetry={() => refetch()} />
          ) : paged.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-gray-400">
              <MoreVertical className="h-8 w-8 mb-2 opacity-30" />
              <p className="text-sm">{t('empty.noRecords')}</p>
            </div>
          ) : (
            paged.map((f, i) => (
              <div key={f.id}>
                <FileRow
                  file={f}
                  onClick={() => navigate(`/files/${f.id}`)}
                  onEdit={() => setEditFile(f)}
                  onDelete={() => setDeleteTarget(f)}
                  writable={writable}
                />
                {i < paged.length - 1 && <div className="h-px bg-gray-50 mx-4" />}
              </div>
            ))
          )}
        </div>

        {totalPages > 1 && (
          <div className="py-4">
            <Pager current={currentPage} total={totalPages} accent={accent} onPage={setPage} compact />
          </div>
        )}
        <div className="h-24" />
      </div>

      {/* ══════════════════════════════════════════════════════════════
          DESKTOP
      ══════════════════════════════════════════════════════════════ */}
      <div className="hidden md:block md:-mt-6 md:-mx-6 min-h-screen" style={{ background: '#EFEDE8', fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif' }}>
       <div className="px-8 pt-7 pb-8">

        {/* Page Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-2xl bg-white border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] flex items-center justify-center">
            <FolderOpen style={{ width: 20, height: 20 }} className="text-[#8A8A8E]" />
          </div>
          <div>
            <h1 className="text-[22px] font-bold text-[#0A0A0A] tracking-[-0.02em] leading-tight">Ticaret Dosyaları</h1>
            <p className="text-[13px] text-[#8A8A8E] mt-0.5">Tüm ithalat ve ihracat dosyaları</p>
          </div>
        </div>

        {/* Toolbar: search + new */}
        <div className="flex items-center gap-3 mb-4">
          <div className="flex items-center gap-2 bg-white rounded-full px-4 h-10 border border-[#ECECEC] flex-1 max-w-xs">
            <Search className="h-4 w-4 text-[#A8A8AD] shrink-0" />
            <input
              className="flex-1 text-[13px] text-[#0A0A0A] outline-none bg-transparent placeholder:text-[#A8A8AD]"
              placeholder={t('filters.search')}
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
          <div className="flex-1" />
          {writable && (
            <button
              onClick={() => setQuickOpen(true)}
              className="h-10 px-4 rounded-full bg-white border border-gray-200 text-gray-700 text-[13px] font-semibold transition-colors whitespace-nowrap hover:bg-gray-50 flex items-center gap-1.5"
            >
              <Zap className="h-3.5 w-3.5" style={{ color: accent }} /> Hızlı Dosya
            </button>
          )}
          {writable && (
            <button
              onClick={() => setNewFileOpen(true)}
              className="h-10 px-5 rounded-full text-white text-[13px] font-semibold transition-colors whitespace-nowrap shadow-[0_8px_24px_rgba(0,0,0,0.04)]"
              style={{ background: accent }}
              onMouseEnter={e => { e.currentTarget.style.background = `color-mix(in srgb, ${accent} 88%, #000)`; }}
              onMouseLeave={e => { e.currentTarget.style.background = accent; }}
            >
              {t('buttons.newFile')}
            </button>
          )}
        </div>

        {/* Filter pills (segment) */}
        <div className="flex gap-1 bg-[#EAE7E0] p-1 rounded-full mb-5 w-fit max-w-full overflow-x-auto scrollbar-none">
          {STATUS_FILTERS.map(s => {
            const active = filter === s.key;
            return (
              <button
                key={s.key}
                onClick={() => { setFilter(s.key); setPage(1); }}
                className={cn(
                  'shrink-0 px-4 h-8 rounded-full text-[12px] font-semibold transition-all whitespace-nowrap',
                  active ? 'bg-white text-[#0A0A0A] shadow-sm' : 'text-[#8A8A8E] hover:text-[#0A0A0A]',
                )}
              >
                {s.label}
                {active && totalCount > 0 && (
                  <span className="ml-1 text-[#A8A8AD]">{totalCount}</span>
                )}
              </button>
            );
          })}
        </div>

        {selectedFiles.length > 0 && (
          <div className="flex items-center gap-2 mb-3 px-4 h-11 bg-white rounded-full border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] w-fit">
            <span className="text-[13px] font-semibold text-[#0A0A0A] pr-2">{selectedFiles.length} dosya seçildi</span>
            <button
              onClick={exportSelected}
              className="flex items-center gap-1.5 text-[12px] font-semibold text-[#6F6F6F] hover:text-[#0A0A0A] px-3 py-1.5 rounded-full hover:bg-[#F4F2EE] transition-colors"
            >
              <HugeiconsIcon icon={FileExportIcon} size={14} strokeWidth={1.8} /> Excel'e Aktar
            </button>
            {writable && (
              <button
                onClick={() => setBulkDeleteOpen(true)}
                className="flex items-center gap-1.5 text-[12px] font-semibold text-[#6F6F6F] hover:text-red-600 px-3 py-1.5 rounded-full hover:bg-red-50 transition-colors"
              >
                <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.8} /> Çöp Kutusuna At
              </button>
            )}
            <button
              onClick={() => setSelected(new Set())}
              aria-label="Seçimi temizle"
              className="ml-1 w-7 h-7 flex items-center justify-center rounded-full text-[#A8A8AD] hover:text-[#0A0A0A] hover:bg-[#F4F2EE] transition-colors"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={2} />
            </button>
          </div>
        )}

        <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
          <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full min-w-[720px]">
            <thead>
              <tr className="border-b border-[#F4F2EE]">
                <th className="pl-4 pr-0 py-3.5 w-8">
                  <input
                    type="checkbox"
                    checked={allOnPageSelected}
                    ref={el => { if (el) el.indeterminate = selectedFiles.length > 0 && !allOnPageSelected; }}
                    onChange={toggleAll}
                    disabled={paged.length === 0}
                    aria-label="Bu sayfadakilerin tümünü seç"
                    className="h-4 w-4 rounded border-gray-300 cursor-pointer accent-gray-900"
                  />
                </th>
                {([
                  [t('table.customerFileNo'), 'file_no'],
                  [t('table.product'), null],
                  [t('table.tonnage'), 'tonnage_mt'],
                  [tc('table.date'), 'file_date'],
                  [tc('table.status'), 'status'],
                  ['', null],
                ] as [string, TradeFileSortKey | null][]).map(([h, key], i) => (
                  <th
                    key={i}
                    className="px-4 py-3.5 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-[#A8A8AD]"
                    aria-sort={key && sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    {key ? (
                      <button
                        onClick={() => setSort(s => nextSort(s, key))}
                        className={cn('inline-flex items-center gap-1 uppercase tracking-[0.08em] hover:text-[#0A0A0A] transition-colors', sort.key === key && 'text-[#0A0A0A]')}
                      >
                        {h}
                        <HugeiconsIcon
                          icon={sort.key !== key ? ArrowUpDownIcon : sort.dir === 'asc' ? ArrowUp01Icon : ArrowDown01Icon}
                          size={12}
                          strokeWidth={2}
                          className={sort.key === key ? 'text-[#0A0A0A]' : 'text-[#C8C8CC]'}
                        />
                      </button>
                    ) : h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={7} className="py-16 text-center"><div className="inline-block w-5 h-5 border-2 border-[#ECECEC] rounded-full animate-spin" style={{ borderTopColor: accent }} /></td></tr>
              ) : isError ? (
                <tr><td colSpan={7}><LoadError onRetry={() => refetch()} /></td></tr>
              ) : paged.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 text-center text-[13px] text-[#A8A8AD]">
                    {t('empty.noRecords')}
                  </td>
                </tr>
              ) : (
                paged.map(f => (
                  <DesktopRow
                    key={f.id}
                    file={f}
                    onClick={() => navigate(`/files/${f.id}`)}
                    onEdit={() => setEditFile(f)}
                    onDelete={() => setDeleteTarget(f)}
                    writable={writable}
                    selected={selected.has(f.id)}
                    onToggle={() => toggleOne(f.id)}
                  />
                ))
              )}
            </tbody>
          </table>
          </div>

          {totalPages > 1 && (
            <div className="py-4 border-t border-[#F4F2EE]">
              <Pager current={currentPage} total={totalPages} accent={accent} onPage={setPage} />
            </div>
          )}
        </div>
       </div>
      </div>

      {/* Modals */}
      <QuickFileWizard open={quickOpen} onOpenChange={setQuickOpen} />
      <NewFileModal open={newFileOpen} onOpenChange={setNewFileOpen} />
      <NewFileModal
        open={!!editFile}
        onOpenChange={v => { if (!v) setEditFile(null); }}
        editMode
        fileToEdit={editFile}
      />
      <Dialog open={bulkDeleteOpen} onOpenChange={v => { if (!v && !bulkDeleting) setBulkDeleteOpen(false); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[15px]">{selectedFiles.length} dosyayı çöp kutusuna at</DialogTitle>
          </DialogHeader>
          <p className="text-[12px] text-gray-500 font-mono leading-relaxed">
            {selectedFiles.map(f => f.file_no).join(', ')}
          </p>
          <p className="text-[12px] text-gray-500 mt-1">Bağlı proforma, fatura, ambalaj listesi ve mali işlemler ne olsun? Çöp kutusundan geri alınabilir.</p>
          <div className="mt-2 space-y-2">
            <button
              onClick={() => handleBulkDelete(false)}
              disabled={bulkDeleting}
              className="w-full text-left px-4 py-3 rounded-xl border-2 border-red-200 bg-red-50 hover:bg-red-100 transition-colors disabled:opacity-50"
            >
              <p className="text-[13px] font-bold text-red-700">Belgelerle birlikte çöpe at</p>
              <p className="text-[11px] text-red-500 mt-0.5">Dosyalar ve bağlı tüm belgeler çöp kutusuna taşınır.</p>
            </button>
            <button
              onClick={() => handleBulkDelete(true)}
              disabled={bulkDeleting}
              className="w-full text-left px-4 py-3 rounded-xl border-2 border-gray-200 bg-gray-50 hover:bg-gray-100 transition-colors disabled:opacity-50"
            >
              <p className="text-[13px] font-bold text-gray-800">Yalnız dosyaları çöpe at</p>
              <p className="text-[11px] text-gray-500 mt-0.5">Belgeler kalır, <span className="font-semibold text-orange-600">Eşlenmedi</span> olarak işaretlenir.</p>
            </button>
            <button
              onClick={() => setBulkDeleteOpen(false)}
              disabled={bulkDeleting}
              className="w-full text-[12px] font-semibold text-gray-500 hover:text-gray-700 py-2 rounded-lg hover:bg-gray-50"
            >
              {bulkDeleting ? 'Siliniyor…' : 'Vazgeç'}
            </button>
          </div>
        </DialogContent>
      </Dialog>
      {deleteTarget && (
        <DeleteTradeFileDialog
          open={!!deleteTarget}
          onClose={() => setDeleteTarget(null)}
          file={deleteTarget}
          onConfirm={handleDeleteConfirm}
          isDeleting={deleteFile.isPending}
        />
      )}
    </>
  );
}
