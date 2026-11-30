import type { Transaction } from '@/types/database';
import type { CurrencyCode } from '@/types/enums';
import { fCurrency, fUSD } from '@/lib/formatters';
import { cn } from '@/lib/utils';

/** Gider tutarı: kendi para biriminde göster; USD değilse altında USD karşılığını küçük yaz. */
export function TxnAmount({ txn, className }: { txn: Transaction; className?: string }) {
  const ccy = (txn.currency ?? 'USD') as CurrencyCode;
  if (ccy === 'USD' || !txn.currency) {
    return <span className={className}>{fUSD(txn.amount_usd ?? txn.amount)}</span>;
  }
  return (
    <span className="flex flex-col items-end leading-tight">
      <span className={className}>{fCurrency(txn.amount, ccy)}</span>
      {txn.amount_usd != null && (
        <span className="text-[10px] font-medium text-gray-400">≈ {fUSD(txn.amount_usd)}</span>
      )}
    </span>
  );
}

/**
 * Finansal özet — dosyaya bağlı faturalanan satış, maliyet, brüt kâr ve ödeme durumu.
 * Hepsi USD ve fatura bazlı (transactions.amount_usd): para birimleri karışmaz,
 * Mali Raporlar'daki fatura-bazlı kâr mantığıyla tutarlıdır.
 */
export function FinancialSummary({ saleTxns, costTxns, expectedSale }: {
  saleTxns: Transaction[];
  costTxns: Transaction[];
  /** Henüz satış faturası yokken bilgi olarak gösterilen beklenen satış (satış para biriminde) */
  expectedSale: string | null;
}) {
  const sum = (arr: Transaction[], k: 'amount_usd' | 'paid_amount_usd') =>
    arr.reduce((s, t) => s + (Number(t[k]) || 0), 0);

  const revenue   = sum(saleTxns, 'amount_usd');
  const collected = sum(saleTxns, 'paid_amount_usd');
  const cost      = sum(costTxns, 'amount_usd');
  const paid      = sum(costTxns, 'paid_amount_usd');

  const hasSale = saleTxns.length > 0 && revenue > 0;
  const hasCost = costTxns.length > 0 && cost > 0;
  const profit  = revenue - cost;
  const margin  = hasSale ? (profit / revenue) * 100 : 0;
  const profitColor = profit > 0 ? 'text-green-700' : profit < 0 ? 'text-red-600' : 'text-gray-900';

  const Tile = ({ label, value, sub, valueClass }: { label: string; value: string; sub?: React.ReactNode; valueClass?: string }) => (
    <div className="px-5 py-4">
      <div className="text-[9px] uppercase tracking-widest text-gray-400 font-bold mb-1">{label}</div>
      <div className={cn('text-[18px] font-extrabold leading-tight', valueClass ?? 'text-gray-900')}>{value}</div>
      {sub && <div className="text-[10px] text-gray-400 mt-1 leading-snug">{sub}</div>}
    </div>
  );

  return (
    <div className="bg-white rounded-[20px] border border-[#ECECEC] shadow-[0_8px_24px_rgba(0,0,0,0.04)] overflow-hidden">
      <div className="px-6 py-3.5 border-b border-[#F4F2EE] flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-widest text-[#8A8A8E]">Finansal Özet</span>
        <span className="text-[10px] text-gray-400">USD · faturalanan</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#F4F2EE]">
        <Tile
          label="Satış"
          value={hasSale ? fUSD(revenue) : '—'}
          valueClass={hasSale ? undefined : 'text-gray-300'}
          sub={hasSale
            ? <>Tahsil: <span className="text-green-700 font-semibold">{fUSD(collected)}</span> · Kalan: <span className={cn('font-semibold', revenue - collected > 0.005 ? 'text-amber-700' : 'text-gray-500')}>{fUSD(Math.max(0, revenue - collected))}</span></>
            : <>Fatura bekleniyor{expectedSale ? <> · Beklenen: {expectedSale}</> : null}</>}
        />
        <Tile
          label="Maliyet"
          value={hasCost ? fUSD(cost) : '—'}
          valueClass={hasCost ? undefined : 'text-gray-300'}
          sub={hasCost
            ? <>Ödenen: <span className="text-green-700 font-semibold">{fUSD(paid)}</span> · Kalan: <span className={cn('font-semibold', cost - paid > 0.005 ? 'text-amber-700' : 'text-gray-500')}>{fUSD(Math.max(0, cost - paid))}</span></>
            : 'Alış faturası bekleniyor'}
        />
        <Tile
          label="Brüt Kâr"
          value={hasSale && hasCost ? fUSD(profit) : '—'}
          valueClass={hasSale && hasCost ? profitColor : 'text-gray-300'}
          sub={hasSale && hasCost
            ? `%${margin.toFixed(1)} marj`
            : hasSale ? 'Alış faturası bekleniyor'
            : hasCost ? 'Satış faturası bekleniyor'
            : 'Faturalar girildiğinde hesaplanır'}
        />
      </div>
    </div>
  );
}
