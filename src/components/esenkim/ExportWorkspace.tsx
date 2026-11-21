/**
 * Esenkim (export_container profili) — İhracat Süreci çalışma alanı.
 * Ayrı ayrı yığılan kartlar yerine tek bir adım çubuğu: Belgeler → Konteyner & Sevkiyat → Kalite → Ödeme → Onay.
 * Her adım durumunu (tamam / dikkat / bekliyor) ve "sıradaki iş"i gösterir; açılışta ilk bitmemiş adım seçilir.
 * Kartların kendisi değişmez; yalnız düzen. SUNPLUS'ta render edilmez.
 */
import { useState } from 'react';
import type { TradeFile } from '@/types/database';
import { useExportProgress, type ExportStep, type StepKey } from '@/hooks/useExportProgress';
import { DocumentIntakeCard } from './DocumentIntakeCard';
import { ContainerListCard } from './ContainerListCard';
import { QualityCertificateCard } from './QualityCertificateCard';
import { PaymentPlanCard } from './PaymentPlanCard';
import { PendingApprovalsCard } from './PendingApprovalsCard';
import { PRIMARY_ACTION } from '@/lib/colors';
import { cn } from '@/lib/utils';
import { HugeiconsIcon } from '@hugeicons/react';
import { Tick02Icon, ArrowRight01Icon, Alert02Icon, CheckmarkBadge02Icon } from '@hugeicons/core-free-icons';

const storeKey = (id: string) => `esenkim-step:${id}`;
function readStep(id: string): StepKey | null {
  try { return (sessionStorage.getItem(storeKey(id)) as StepKey | null) ?? null; } catch { return null; }
}
function writeStep(id: string, k: StepKey) {
  try { sessionStorage.setItem(storeKey(id), k); } catch { /* özel pencere vb. */ }
}

function StepDot({ step, index, active }: { step: ExportStep; index: number; active: boolean }) {
  if (step.state === 'done') {
    return (
      <span className="w-6 h-6 rounded-full bg-green-500 text-white flex items-center justify-center shrink-0">
        <HugeiconsIcon icon={Tick02Icon} size={13} strokeWidth={2.5} />
      </span>
    );
  }
  return (
    <span
      className={cn(
        'w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-[11px] font-bold',
        active ? 'text-white' : step.state === 'attention' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500',
      )}
      style={active ? { background: PRIMARY_ACTION } : undefined}
    >
      {index + 1}
    </span>
  );
}

export function ExportWorkspace({ file, writable, onLinkFolder }: { file: TradeFile; writable: boolean; onLinkFolder?: () => void }) {
  const steps = useExportProgress(file);
  const [picked, setPicked] = useState<StepKey | null>(() => readStep(file.id));
  const firstOpen = steps.find(s => s.state !== 'done')?.key ?? 'docs';
  const active = picked ?? firstOpen;
  const idx = steps.findIndex(s => s.key === active);
  const step = steps[idx];
  const doneCount = steps.filter(s => s.state === 'done').length;

  const go = (k: StepKey) => { setPicked(k); writeStep(file.id, k); };

  return (
    <div className="space-y-4">
      {/* ── Adım çubuğu ── */}
      <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
        <div className="px-6 pt-4 pb-1 flex items-center justify-between gap-3">
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">İhracat Süreci</span>
          <span className="text-[11px] text-gray-400">{doneCount} / {steps.length} adım tamam</span>
        </div>
        <div className="px-3 md:px-4 pb-3 flex gap-1 overflow-x-auto scrollbar-none" role="tablist">
          {steps.map((s, i) => {
            const isActive = s.key === active;
            return (
              <button
                key={s.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => go(s.key)}
                className={cn(
                  'flex-1 min-w-[132px] flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors',
                  isActive ? 'bg-blue-50/70 ring-1 ring-blue-100' : 'hover:bg-gray-50',
                )}
              >
                <StepDot step={s} index={i} active={isActive} />
                <span className="min-w-0">
                  <span className={cn('block text-[12px] font-semibold truncate', isActive ? 'text-gray-900' : 'text-gray-600')}>{s.label}</span>
                  <span className={cn(
                    'block text-[10px] font-semibold truncate',
                    s.state === 'done' ? 'text-green-600' : s.state === 'attention' ? 'text-amber-600' : 'text-gray-400',
                  )}>
                    {s.hint}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        {/* Sıradaki iş */}
        {step?.next && (
          <div className="mx-4 mb-4 flex items-center gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-[12px] text-amber-800">
            <HugeiconsIcon icon={Alert02Icon} size={14} className="shrink-0" />
            <span className="flex-1">{step.next}</span>
          </div>
        )}
        {step && !step.next && step.state === 'done' && (
          <div className="mx-4 mb-4 flex items-center gap-2 rounded-xl bg-green-50 px-3.5 py-2.5 text-[12px] text-green-800">
            <HugeiconsIcon icon={Tick02Icon} size={14} className="shrink-0" />
            <span className="flex-1">Bu adım tamam.</span>
          </div>
        )}
      </div>

      {/* ── Seçili adımın içeriği ── */}
      <div role="tabpanel">
        {active === 'docs' && <DocumentIntakeCard file={file} writable={writable} onLinkFolder={onLinkFolder} />}
        {active === 'shipment' && <ContainerListCard file={file} writable={writable} />}
        {active === 'quality' && <QualityCertificateCard file={file} writable={writable} />}
        {active === 'payment' && <PaymentPlanCard file={file} writable={writable} />}
        {active === 'approval' && (
          steps[4].state === 'attention'
            ? <PendingApprovalsCard file={file} writable={writable} />
            : (
              <div className="bg-white rounded-[20px] border border-[#ECECEC] flex flex-col items-center justify-center py-12 text-gray-400">
                <HugeiconsIcon icon={CheckmarkBadge02Icon} size={30} className="mb-2 opacity-30" />
                <p className="text-sm font-medium text-gray-500">Onay bekleyen taslak yok</p>
                <p className="text-xs mt-1">Belgeler oluşturulunca burada onayınıza sunulur.</p>
              </div>
            )
        )}
      </div>

      {/* ── Adımlar arası geçiş ── */}
      <div className="flex items-center justify-between">
        {idx > 0
          ? <button type="button" onClick={() => go(steps[idx - 1].key)} className="text-[12px] font-semibold text-gray-500 hover:text-gray-800 px-3 py-2 rounded-lg hover:bg-gray-100">← {steps[idx - 1].label}</button>
          : <span />}
        {idx < steps.length - 1 && (
          <button
            type="button"
            onClick={() => go(steps[idx + 1].key)}
            className="h-9 px-4 rounded-xl text-white text-[13px] font-semibold shadow-sm hover:opacity-90 flex items-center gap-1.5"
            style={{ background: PRIMARY_ACTION }}
          >
            Sonraki: {steps[idx + 1].label} <HugeiconsIcon icon={ArrowRight01Icon} size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
