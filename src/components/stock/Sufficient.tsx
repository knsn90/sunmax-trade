/** Stok yeterliliği etiketi — Stok sayfası ve sipariş detayı stok kartında ortak. */
import { HugeiconsIcon } from '@hugeicons/react';
import { Alert02Icon, CheckmarkCircle02Icon } from '@hugeicons/core-free-icons';
import { fN } from '@/lib/formatters';

export function Sufficient({ remaining, shortage }: { remaining: number; shortage: number }) {
  if (remaining <= 0) return <span className="text-[10px] font-semibold text-gray-400">Tamamlandı</span>;
  return shortage > 0 ? (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700">
      <HugeiconsIcon icon={Alert02Icon} size={12} /> {fN(shortage * 1000, 0)} kg eksik
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-green-700">
      <HugeiconsIcon icon={CheckmarkCircle02Icon} size={12} /> Yeterli
    </span>
  );
}
