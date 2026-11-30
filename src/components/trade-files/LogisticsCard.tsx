/**
 * Sipariş detayı — Lojistik Takibi kartı (iki profilde de: SUNPLUS + Esenkim).
 *  • Akreditif (L/C): no, banka, tutar, son geçerlilik / son yükleme — yaklaşan tarih uyarısı
 *  • Belge ve gümrük: menşe şahadetnamesi, gözetim (SGS vb.), gümrük beyannamesi, notify party
 *  • Demuraj: serbest gün + günlük ücret; konteyner bazında boşaltma → boş iade sayacı
 *
 * Alanlar (migration 094) ayrı sorguyla okunur: migration uygulanmamışsa kart görünmez,
 * sipariş detayının ana sorgusu etkilenmez. Konteynerler transport_plates'ten gelir
 * (Esenkim konteyner kartı / araç listesiyle aynı kayıt — çift kayıt yok).
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { TradeFile } from '@/types/database';
import type { CurrencyCode } from '@/types/enums';
import { supabase } from '@/services/supabase';
import { tradeFileKeys } from '@/hooks/useTradeFiles';
import { useTransportPlan, useUpdatePlate } from '@/hooks/useTransportPlan';
import { OrderInfoRow } from '@/components/trade-files/OrderInfoRow';
import { calcDemurrage, deadlineLevel, todayIso, toleranceCheck } from '@/lib/logistics';
import { fCurrency, fDate, fN } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { HugeiconsIcon } from '@hugeicons/react';
import { CargoShipIcon, Alert02Icon, ArrowDown01Icon, ArrowUp01Icon } from '@hugeicons/core-free-icons';

const LOGISTICS_COLS = [
  'lc_number', 'lc_issuing_bank', 'lc_amount', 'lc_expiry_date', 'lc_latest_shipment_date',
  'origin_cert_no', 'origin_cert_date', 'inspection_company', 'inspection_cert_no',
  'customs_declaration_no', 'customs_declaration_date', 'notify_party',
  'free_days', 'demurrage_rate',
  'quantity_tolerance_pct', 'net_weight_kg', 'forwarder_name',
] as const;
type LogisticsData = Pick<TradeFile, (typeof LOGISTICS_COLS)[number]>;

function useLogistics(fileId: string) {
  return useQuery({
    queryKey: [...tradeFileKeys.all, 'logistics', fileId],
    queryFn: async (): Promise<LogisticsData> => {
      const { data, error } = await supabase
        .from('trade_files').select(LOGISTICS_COLS.join(', ')).eq('id', fileId).single();
      if (error) throw new Error(error.message);
      return data as unknown as LogisticsData;
    },
    retry: false,
    staleTime: 1000 * 60 * 2,
  });
}

function GroupTitle({ children }: { children: React.ReactNode }) {
  return <div className="col-span-full text-[10px] font-bold uppercase tracking-widest text-gray-400 pt-4 pb-1">{children}</div>;
}

function Warning({ tone, children }: { tone: 'amber' | 'red'; children: React.ReactNode }) {
  return (
    <div className={cn(
      'col-span-full flex items-center gap-2 rounded-xl px-3 py-2 mt-2 text-[11px] font-semibold',
      tone === 'red' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700',
    )}>
      <HugeiconsIcon icon={Alert02Icon} size={13} className="shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function DateCell({ value, placeholder, disabled, onCommit }: {
  value: string | null | undefined;
  placeholder?: string | null;
  disabled?: boolean;
  onCommit: (v: string | null) => void;
}) {
  return (
    <input
      type="date"
      value={value ?? ''}
      disabled={disabled}
      title={!value && placeholder ? `Boşsa ${fDate(placeholder)} (dosyanın varış tarihi)` : undefined}
      onChange={e => { const v = e.target.value || null; if (v !== (value ?? null)) onCommit(v); }}
      className={cn(
        'w-full min-w-0 h-7 rounded-md px-1.5 text-[11px] font-semibold outline-none bg-gray-50 hover:bg-gray-100 focus:bg-white focus:ring-1 focus:ring-gray-300 disabled:opacity-60',
        value ? 'text-gray-900' : 'text-gray-400',
      )}
    />
  );
}

export function LogisticsCard({ file, writable, isPartial, isExport }: {
  file: TradeFile;
  writable: boolean;
  isPartial: boolean;
  isExport: boolean;
}) {
  const { data, isError, isLoading } = useLogistics(file.id);
  const { data: plan } = useTransportPlan(isPartial ? undefined : file.id);
  const updatePlate = useUpdatePlate(file.id);
  const today = todayIso();

  const f = useMemo(() => ({ ...file, ...(data ?? {}) }) as TradeFile, [file, data]);
  const ccy = (file.sale_currency ?? file.currency ?? 'USD') as CurrencyCode;

  // Konteyner satırları: iptal edilmeyen; deniz/konteyner sevkiyatı olanlar
  const containers = useMemo(() => (plan?.transport_plates ?? [])
    .filter(p => p.plate_status !== 'cancelled')
    .filter(p => isExport || file.transport_mode === 'sea' || !!p.container_type || !!p.seal_no)
    .sort((a, b) => a.sort_order - b.sort_order), [plan, isExport, file.transport_mode]);

  const demurrageOn = f.free_days != null || (f.demurrage_rate ?? 0) > 0;
  const rows = containers.map(p => ({
    plate: p,
    no: p.plate_status === 'changed' && p.replacement_plate ? p.replacement_plate : p.plate_no,
    calc: calcDemurrage({
      start: p.discharge_date || file.arrival_date,
      end: p.empty_return_date,
      freeDays: f.free_days,
      dailyRate: f.demurrage_rate,
      today,
    }),
  }));
  const totalCost = rows.reduce((s, r) => s + r.calc.cost, 0);
  const overCount = rows.filter(r => r.calc.overDays > 0).length;
  // Konteyner satırı yoksa dosya düzeyinde: varıştan bugüne (tamamlanan dosyada iade bilinmediği için gösterilmez)
  const fileLevel = rows.length === 0 && file.status !== 'completed'
    ? calcDemurrage({ start: file.arrival_date, freeDays: f.free_days, dailyRate: f.demurrage_rate, today })
    : null;

  // Akreditif uyarıları
  const shipped = !!file.shipped_on_board_date || ['delivery', 'completed'].includes(file.status);
  const expiry = file.status !== 'completed' ? deadlineLevel(f.lc_expiry_date, today) : null;
  const latestShip = !shipped ? deadlineLevel(f.lc_latest_shipment_date, today) : null;
  // Teslim miktarı sözleşme toleransı dışında mı?
  const tolerance = toleranceCheck(file.tonnage_mt, file.delivered_admt, f.quantity_tolerance_pct);
  const unit = file.qty_unit ?? file.product?.unit ?? 'MT';
  const warnCount = [expiry, latestShip].filter(d => d && d.level !== 'ok').length
    + (tolerance && !tolerance.within ? 1 : 0)
    + (demurrageOn && (overCount > 0 || (fileLevel?.overDays ?? 0) > 0) ? 1 : 0);

  const filled = data ? LOGISTICS_COLS.some(k => data[k] != null && data[k] !== '') : false;
  const [open, setOpen] = useState<boolean | null>(null);
  const isOpen = open ?? (filled || warnCount > 0);

  if (isLoading || isError || !data) return null;

  const commitPlate = (id: string, key: 'discharge_date' | 'empty_return_date', v: string | null) =>
    updatePlate.mutate({ id, values: { [key]: v } });

  return (
    <div data-anchor="logistics" className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(!isOpen)}
        className="w-full px-6 py-3.5 border-b border-[#F4F2EE] flex items-center justify-between gap-3 text-left"
      >
        <div className="flex items-center gap-2.5">
          <HugeiconsIcon icon={CargoShipIcon} size={16} className="text-gray-400" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Lojistik Takibi</span>
          {warnCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px] font-semibold">{warnCount} uyarı</span>
          )}
        </div>
        <HugeiconsIcon icon={isOpen ? ArrowUp01Icon : ArrowDown01Icon} size={14} className="text-gray-400" />
      </button>

      {!isOpen ? (
        <p className="px-6 py-3 text-[12px] text-gray-400">Tolerans, ağırlık, forwarder, akreditif, menşe, gözetim, gümrük ve demuraj bilgileri — girmek için açın.</p>
      ) : (
        <div className="px-6 pb-4 grid grid-cols-1 sm:grid-cols-2 gap-x-6">
          <GroupTitle>Miktar, Ağırlık ve Forwarder</GroupTitle>
          <OrderInfoRow file={f} field="quantity_tolerance_pct" writable={writable} />
          <OrderInfoRow file={f} field="net_weight_kg" writable={writable} />
          <OrderInfoRow file={f} field="forwarder_name" writable={writable} />
          {tolerance && (
            tolerance.within ? (
              <p className="col-span-full text-[11px] text-gray-400 pt-2">
                Kabul aralığı {fN(tolerance.min, 3)} – {fN(tolerance.max, 3)} {unit}; teslim tolerans içinde ({tolerance.diffPct > 0 ? '+' : ''}{fN(tolerance.diffPct, 2)}%).
              </p>
            ) : (
              <Warning tone="amber">
                Teslim miktarı ({fN(file.delivered_admt ?? 0, 3)} {unit}) toleransın dışında: kabul aralığı {fN(tolerance.min, 3)} – {fN(tolerance.max, 3)} {unit} ({tolerance.diffPct > 0 ? '+' : ''}{fN(tolerance.diffPct, 2)}%).
              </Warning>
            )
          )}

          <GroupTitle>Akreditif (L/C)</GroupTitle>
          <OrderInfoRow file={f} field="lc_number" writable={writable} />
          <OrderInfoRow file={f} field="lc_issuing_bank" writable={writable} />
          <OrderInfoRow file={f} field="lc_amount" writable={writable} label={`Akreditif Tutarı (${ccy})`} />
          <OrderInfoRow file={f} field="lc_expiry_date" writable={writable} />
          <OrderInfoRow file={f} field="lc_latest_shipment_date" writable={writable} />
          {latestShip && latestShip.level !== 'ok' && (
            <Warning tone={latestShip.level === 'passed' ? 'red' : 'amber'}>
              {latestShip.level === 'passed'
                ? `Son yükleme tarihi ${-latestShip.daysLeft} gün önce geçti — akreditif değişikliği (amendment) gerekebilir.`
                : `Son yükleme tarihine ${latestShip.daysLeft} gün kaldı (${fDate(f.lc_latest_shipment_date!)}).`}
            </Warning>
          )}
          {expiry && expiry.level !== 'ok' && (
            <Warning tone={expiry.level === 'passed' ? 'red' : 'amber'}>
              {expiry.level === 'passed'
                ? `Akreditifin süresi ${-expiry.daysLeft} gün önce doldu.`
                : `Akreditifin geçerliliğine ${expiry.daysLeft} gün kaldı — belgeler bu tarihe kadar bankaya ibraz edilmeli.`}
            </Warning>
          )}

          <GroupTitle>Belge ve Gümrük</GroupTitle>
          <OrderInfoRow file={f} field="origin_cert_no" writable={writable} />
          <OrderInfoRow file={f} field="origin_cert_date" writable={writable} />
          <OrderInfoRow file={f} field="inspection_company" writable={writable} />
          <OrderInfoRow file={f} field="inspection_cert_no" writable={writable} />
          <OrderInfoRow file={f} field="customs_declaration_no" writable={writable} />
          <OrderInfoRow file={f} field="customs_declaration_date" writable={writable} />
          <OrderInfoRow file={f} field="notify_party" writable={writable} />

          <GroupTitle>Demuraj / Serbest Süre</GroupTitle>
          <OrderInfoRow file={f} field="free_days" writable={writable} />
          <OrderInfoRow file={f} field="demurrage_rate" writable={writable} />

          {isPartial ? (
            <p className="col-span-full text-[11px] text-gray-400 pt-2">Konteyner sayaçları partilerde takip edilir; serbest gün ve ücret partilerde de girilebilir.</p>
          ) : !demurrageOn ? (
            <p className="col-span-full text-[11px] text-gray-400 pt-2">Serbest gün girildiğinde, varış (boşaltma) gününden boş iadeye kadar sayaç işler.</p>
          ) : rows.length > 0 ? (
            <div className="col-span-full mt-2 rounded-xl border border-gray-100 overflow-x-auto">
              <table className="w-full min-w-[520px]">
                <thead>
                  <tr className="border-b border-gray-100">
                    <th className="px-3 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-400">Konteyner</th>
                    <th className="px-2 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-400">Boşaltma</th>
                    <th className="px-2 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-400">Boş İade</th>
                    <th className="px-3 py-2 text-right text-[10px] font-bold uppercase tracking-wider text-gray-400">Durum</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ plate, no, calc }, i) => (
                    <tr key={plate.id} className={cn('border-b border-gray-50 last:border-0', i % 2 === 1 && 'bg-gray-50/40')}>
                      <td className="px-3 py-1.5 text-[11px] font-mono font-semibold text-gray-700 whitespace-nowrap">{no || '—'}</td>
                      <td className="px-2 py-1.5 w-[130px]">
                        <DateCell value={plate.discharge_date} placeholder={file.arrival_date} disabled={!writable || updatePlate.isPending}
                          onCommit={v => commitPlate(plate.id, 'discharge_date', v)} />
                      </td>
                      <td className="px-2 py-1.5 w-[130px]">
                        <DateCell value={plate.empty_return_date} disabled={!writable || updatePlate.isPending}
                          onCommit={v => commitPlate(plate.id, 'empty_return_date', v)} />
                      </td>
                      <td className="px-3 py-1.5 text-right whitespace-nowrap">
                        <DemurrageStatus calc={calc} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(f.demurrage_rate ?? 0) > 0 && (
                <div className="flex justify-between items-center px-3 py-2 border-t border-gray-100 bg-gray-50/60">
                  <span className="text-[11px] text-gray-500">{overCount > 0 ? `${overCount} konteyner serbest süreyi aştı` : 'Serbest süre aşımı yok'}</span>
                  <span className={cn('text-[13px] font-extrabold', totalCost > 0 ? 'text-amber-700' : 'text-gray-900')}>
                    {fCurrency(totalCost, 'USD')}
                  </span>
                </div>
              )}
            </div>
          ) : fileLevel && fileLevel.started ? (
            <div className="col-span-full flex justify-between items-center py-2">
              <span className="text-[12px] text-gray-500">Varıştan bu yana ({fDate(file.arrival_date!)})</span>
              <DemurrageStatus calc={fileLevel} />
            </div>
          ) : (
            <p className="col-span-full text-[11px] text-gray-400 pt-2">
              {file.status === 'completed'
                ? 'Konteyner satırı yok; demuraj konteyner bazında boş iade tarihiyle hesaplanır.'
                : 'Varış tarihi girildiğinde sayaç başlar.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function DemurrageStatus({ calc }: { calc: ReturnType<typeof calcDemurrage> }) {
  if (!calc.started) return <span className="text-[11px] text-gray-400">Varış tarihi yok</span>;
  if (calc.overDays > 0) {
    return (
      <span className="text-[11px] font-semibold text-amber-700">
        {calc.overDays} gün aşım{calc.cost > 0 ? ` · ${fCurrency(calc.cost, 'USD')}` : ''}{calc.open ? ' (işliyor)' : ''}
      </span>
    );
  }
  if (!calc.open) return <span className="text-[11px] font-semibold text-green-700">İade edildi · {calc.usedDays} gün</span>;
  return (
    <span className="text-[11px] font-semibold text-gray-700">
      {calc.remainingDays} gün kaldı{calc.freeUntil ? <span className="text-gray-400 font-normal"> · {fDate(calc.freeUntil)}</span> : null}
    </span>
  );
}
