import type { TradeFile } from '@/types/database';
import { fN, fDate } from '@/lib/formatters';
import { activeBatches, rollupBatches } from '@/lib/batchRollup';

/**
 * Partili ANA dosyada Teslimat alanları elle girilmez — aktif (iptal edilmemiş) partilerden toplanır:
 * brüt / paket → toplam, varış → en geç tarih, B/L · SEPTİ · sigorta → partilerdeki benzersiz değerler.
 * Parti alanı boşsa partinin ambalaj listesi toplamı kullanılır (partide tek liste: onaylı, yoksa en yüksek ADMT).
 */
export function BatchRollupRows({ file }: { file: TradeFile }) {
  const batches = activeBatches(file);
  const { gross, packages: pkgs } = rollupBatches(file);

  /**
   * Partiye göre değerler: hepsi doluysa ve aynıysa tek değer; farklıysa (veya bazı partilerde boşsa)
   * "P1: …" / "P2: …" satırları — hangi değerin hangi partiye ait olduğu açık olsun.
   */
  const perBatch = (get: (b: (typeof batches)[number]) => string | null | undefined, fmt?: (v: string) => string): string[] => {
    const items = batches
      .map(b => ({ no: b.batch_no, v: (get(b) ?? '').trim() }))
      .filter(i => i.v);
    if (items.length === 0) return [];
    const same = new Set(items.map(i => i.v)).size === 1 && items.length === batches.length;
    return same
      ? [fmt ? fmt(items[0].v) : items[0].v]
      : items.map(i => `P${i.no}: ${fmt ? fmt(i.v) : i.v}`);
  };

  const rows: { label: string; value: string[] }[] = [
    { label: 'Brüt (KG)',     value: gross > 0 ? [fN(gross, 0)] : [] },
    { label: 'Paket Sayısı',  value: pkgs > 0 ? [fN(pkgs, 0)] : [] },
    { label: 'Varış',         value: perBatch(b => b.arrival_date, fDate) },
    { label: 'Konşimento No', value: perBatch(b => b.bl_number) },
    { label: 'SEPTİ / CB No', value: perBatch(b => b.septi_ref) },
    { label: 'Sigorta (TR)',  value: perBatch(b => b.insurance_tr) },
    { label: 'Sigorta (IR)',  value: perBatch(b => b.insurance_ir) },
  ];
  return (
    <>
      {rows.map(r => (
        <div key={r.label} className="flex items-start justify-between gap-3 py-2 border-b border-dashed border-[#ECECEC] min-h-[40px]" title="Partilerden otomatik toplanır">
          <span className="text-[12px] text-gray-500 shrink-0 pt-0.5">{r.label}</span>
          {r.value.length > 0 ? (
            <span className="min-w-0 text-right text-[13px] font-bold text-gray-900 leading-snug">
              {r.value.map(v => <span key={v} className="block break-words">{v}</span>)}
            </span>
          ) : (
            <span className="min-w-0 text-right text-[13px] text-gray-300 italic font-medium pt-0.5">Partilerde girilmedi</span>
          )}
        </div>
      ))}
      <p className="col-span-full text-[10px] text-gray-400 pt-2">Bu değerler partilerden otomatik toplanır; düzenlemek için ilgili partinin sayfasını açın.</p>
    </>
  );
}
