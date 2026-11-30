/**
 * Sipariş detayı sayfasının ortak küçük bileşenleri (TradeFileDetailPage'ten taşındı).
 */
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { DocStatusBadge } from '@/components/ui/DocStatusBadge';
import { FileText, Pencil, ChevronDown, ChevronUp, Plus } from 'lucide-react';

// ── Action sheet item ─────────────────────────────────────────────────────────
export function ActionItem({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-3 px-3 py-3 rounded-xl active:bg-gray-50 text-left"
    >
      <div className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center text-gray-500 shrink-0">
        {icon}
      </div>
      <span className="text-[13px] font-medium text-gray-800">{label}</span>
    </button>
  );
}

// ── Status colours ────────────────────────────────────────────────────────────
// Durum renkleri (tüm uygulamada aynı): Talep = amber, Satış = mavi, Teslimat = teal, Tamamlandı = yeşil, İptal = gri.
// Mor kullanılmaz; kırmızı yalnızca hata/kritik uyarı içindir.
export const STATUS_META: Record<string, { bg: string; text: string; dot: string; pill: string }> = {
  request:   { bg: 'bg-amber-50',   text: 'text-amber-700',   dot: 'bg-amber-400',   pill: 'bg-amber-100 text-amber-700' },
  sale:      { bg: 'bg-blue-50',    text: 'text-blue-700',    dot: 'bg-blue-400',    pill: 'bg-blue-100 text-blue-700' },
  delivery:  { bg: 'bg-teal-50',    text: 'text-teal-700',    dot: 'bg-teal-500',    pill: 'bg-teal-100 text-teal-700' },
  completed: { bg: 'bg-green-50',   text: 'text-green-700',   dot: 'bg-green-400',   pill: 'bg-green-100 text-green-700' },
  cancelled: { bg: 'bg-gray-50',    text: 'text-gray-500',    dot: 'bg-gray-300',    pill: 'bg-gray-100 text-gray-500' },
};

// ── Section card ──────────────────────────────────────────────────────────────
/** Belgeler kartı başlığındaki "+ Belge Ekle" menüsü — o an oluşturulabilecek belgeleri listeler. */
export function AddDocMenu({ items }: { items: { label: string; onClick: () => void }[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <div className="relative" onClick={e => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="h-7 px-3 rounded-full bg-gray-100 hover:bg-gray-200 text-[11px] font-semibold text-gray-600 flex items-center gap-1 transition-colors"
      >
        <Plus className="h-3 w-3" /> Belge Ekle
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-8 z-50 bg-white rounded-xl shadow-lg border border-gray-100 py-1 min-w-[170px]">
            {items.map(it => (
              <button
                key={it.label}
                type="button"
                onClick={() => { setOpen(false); it.onClick(); }}
                className="w-full text-left px-3 py-2 text-[12px] font-medium text-gray-700 hover:bg-gray-50"
              >
                {it.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Sipariş detayı kartı — mobil ve masaüstü düzen aynı bileşeni kullanır.
 * Mobilde sade kart, md+ ekranda Bento ERP görünümü (kenarlık + yumuşak gölge).
 */
export function DetailCard({
  title, icon, right, children, collapsed = false, onToggle, anchor, step,
}: {
  title: string; icon?: React.ReactNode; right?: React.ReactNode;
  children: React.ReactNode; collapsed?: boolean; onToggle?: () => void;
  anchor?: string; step?: string;
}) {
  return (
    <div
      data-anchor={anchor}
      className="bg-white rounded-2xl md:rounded-[20px] shadow-sm md:shadow-[0_8px_24px_rgba(0,0,0,0.04)] md:border md:border-[#ECECEC] overflow-hidden"
    >
      <div
        className={cn(
          'px-4 md:px-6 py-3 md:py-4 flex items-center justify-between gap-2 border-b border-[#F4F2EE]',
          onToggle && 'cursor-pointer select-none focus-visible:outline-none focus-visible:bg-gray-50',
        )}
        onClick={onToggle}
        role={onToggle ? 'button' : undefined}
        tabIndex={onToggle ? 0 : undefined}
        aria-expanded={onToggle ? !collapsed : undefined}
        onKeyDown={onToggle ? e => {
          // Yalnız başlığın kendisi odaktayken; içteki butonların Enter/Space'i karışmasın
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onToggle(); }
        } : undefined}
      >
        <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
          {icon && <span className="text-gray-400 shrink-0">{icon}</span>}
          {step && <span className="text-[10px] font-mono font-bold text-gray-500 bg-gray-100 rounded px-1.5 py-0.5 tabular-nums">{step}</span>}
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E] truncate">{title}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {right && <div className="flex items-center gap-2 md:gap-3" onClick={e => e.stopPropagation()}>{right}</div>}
          {onToggle && (collapsed
            ? <ChevronDown className="h-3.5 w-3.5 text-gray-400" />
            : <ChevronUp className="h-3.5 w-3.5 text-gray-400" />)}
        </div>
      </div>
      {!collapsed && children}
    </div>
  );
}

/** İşlemler panelindeki grup etiketi (Entegrasyonlar / Belgeler / Dosya). */
export function PanelLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('text-[9px] uppercase tracking-widest font-bold text-gray-400 pt-3 pb-1 [&+*]:!border-t-0', className)}>{children}</div>;
}

/** Satış Detayları içindeki semantik grup başlığı (Ticari / Lojistik / Tedarik). */
export function GroupLabel({ children }: { children: React.ReactNode }) {
  return <div className="text-[9px] uppercase tracking-widest font-bold text-gray-400 pt-3 pb-0.5 first:pt-1">{children}</div>;
}

// ── Key/Value row ─────────────────────────────────────────────────────────────
export function KV({ label, value, bold }: { label: string; value: React.ReactNode; bold?: boolean }) {
  return (
    <div className="flex items-baseline justify-between py-1.5 border-b border-[#F4F2EE] last:border-0">
      <span className="text-[11px] text-gray-400 shrink-0 mr-3">{label}</span>
      <span className={cn('text-[12px] text-right', bold ? 'font-bold text-gray-900' : 'text-gray-700')}>
        {value}
      </span>
    </div>
  );
}

// ── Document row ──────────────────────────────────────────────────────────────
export function DocRow({
  no, date, amount, status, children, onRenameNo,
}: {
  no: string; date?: string; amount?: string; status: string;
  children?: React.ReactNode;
  onRenameNo?: (newNo: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(no);
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (!onRenameNo || !draft.trim() || draft.trim() === no) { setEditing(false); return; }
    setSaving(true);
    try { await onRenameNo(draft.trim()); setEditing(false); }
    finally { setSaving(false); }
  }

  return (
    <div className="border-b border-[#F4F2EE] last:border-0 group">
      <div
        className="flex items-center gap-3 py-3 cursor-pointer active:bg-gray-50"
        onClick={() => { if (!editing) setOpen(o => !o); }}
      >
        <div className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center shrink-0">
          <FileText className="h-3.5 w-3.5 text-gray-500" />
        </div>
        <div className="flex-1 min-w-0">
          {editing ? (
            <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
              <input
                autoFocus
                value={draft}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleSave(); if (e.key === 'Escape') { setDraft(no); setEditing(false); } }}
                className="flex-1 text-[12px] font-semibold bg-gray-100 rounded-lg px-2 py-0.5 outline-none border border-gray-300 focus:border-gray-400"
              />
              <button onClick={handleSave} disabled={saving} className="text-[10px] text-green-600 font-bold px-1.5 py-0.5 rounded hover:bg-green-50">✓</button>
              <button onClick={() => { setDraft(no); setEditing(false); }} className="text-[10px] text-gray-400 px-1.5 py-0.5 rounded hover:bg-gray-100">✕</button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-[12px] text-gray-900 truncate">{no}</span>
              {onRenameNo && (
                <button
                  onClick={e => { e.stopPropagation(); setDraft(no); setEditing(true); setOpen(true); }}
                  className="[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 text-gray-300 hover:text-gray-600 transition-opacity"
                >
                  <Pencil className="h-2.5 w-2.5" />
                </button>
              )}
            </div>
          )}
          <div className="flex items-center gap-2 mt-0.5">
            <DocStatusBadge status={status as any} />
            {date && <span className="text-[10px] text-gray-400">{date}</span>}
            {amount && <span className="text-[11px] font-bold text-[#1e3a8a]">{amount}</span>}
          </div>
        </div>
        {open ? <ChevronUp className="h-3.5 w-3.5 text-gray-400 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 text-gray-400 shrink-0" />}
      </div>
      {open && children && (
        <div className="pb-3 flex flex-wrap gap-1.5 pl-11">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * Sipariş detayı ana vurgu rengi (lacivert): işlem butonları, aktif adım, parti vurguları.
 * Kırmızı yalnızca iptal / hata içindir; "Teslimat Bilgisi Gir" gibi normal operasyonlar kırmızı olmamalı.
 * Amber: gecikme / uyarı. Yeşil: tamamlanan.
 */
export const PAGE_PRIMARY = '#1e3a8a';
