/**
 * Esenkim Faz 4 — Ödeme planı: peşinat + "fatura eksi peşin" bakiye.
 *
 *  Peşinat  = proforma tutarı × peşinat oranı           (Algharib: 50 × 572 × %30 = 8.580 EUR)
 *  Bakiye   = ticari fatura toplamı − tahsil edilen peşinat (28.800,20 − 8.580 = 20.220,20 EUR)
 *
 * Saf hesap (DB trigger'ı yok): tahsilatlar `transactions` (receipt / advance) kayıtlarından okunur.
 * SUNPLUS'ın trade_obligations tetikleyicilerine dokunulmaz.
 */

export interface PlanReceipt {
  id: string;
  date: string;
  amount: number;
  currency: string;
  reference?: string | null;
  /** Tahsilatın kaydedildiği aşama (açıklamadan: "Peşinat tahsilatı…" / "Bakiye tahsilatı…"). Yoksa tarih sırasıyla dağıtılır. */
  stage?: 'advance' | 'balance' | null;
}

/** Tahsilat açıklamasından aşama (esenkimReceiptService'in yazdığı açıklamalar) */
export function stageFromDescription(desc: string | null | undefined): 'advance' | 'balance' | null {
  const d = (desc ?? '').trim().toLocaleLowerCase('tr-TR');
  if (d.startsWith('peşinat')) return 'advance';
  if (d.startsWith('bakiye')) return 'balance';
  return null;
}

export interface PaymentPlanInput {
  currency: string;
  /** % (0–100) */
  advanceRate: number;
  /** Proforma toplamı; yoksa sipariş miktarı × fiyat */
  proformaTotal: number;
  /** Ticari (final) fatura toplamı; fatura yoksa null */
  invoiceTotal: number | null;
  receipts: PlanReceipt[];
}

export type StageStatus = 'paid' | 'partial' | 'open' | 'waiting';

export interface PlanStage {
  key: 'advance' | 'balance';
  due: number;
  collected: number;
  open: number;
  status: StageStatus;
}

export interface ReceiptAllocation { receipt: PlanReceipt; advance: number; balance: number; extra: number }

export interface PaymentPlan {
  currency: string;
  advance: PlanStage | null;
  balance: PlanStage | null;
  /** Fatura varsa fatura toplamı, yoksa proforma */
  contractTotal: number;
  collected: number;
  remaining: number;
  allocations: ReceiptAllocation[];
  /** Plan para biriminden farklı tahsilatlar (hesaba katılmaz) */
  foreign: PlanReceipt[];
  /** Bakiye tahsil edilmiş ama peşinat kaydı eksik (müşteri peşinatı ödenmiş sayarak bakiyeyi göndermiş) */
  advanceMissing: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const TOL = 0.01;

function stage(key: PlanStage['key'], due: number, collected: number, waiting = false): PlanStage {
  const open = r2(Math.max(due - collected, 0));
  const status: StageStatus = waiting ? 'waiting' : open <= TOL ? 'paid' : collected > TOL ? 'partial' : 'open';
  return { key, due: r2(due), collected: r2(collected), open, status };
}

export function buildPaymentPlan(i: PaymentPlanInput): PaymentPlan {
  const same = i.receipts.filter(r => r.currency === i.currency);
  const foreign = i.receipts.filter(r => r.currency !== i.currency);
  const sorted = [...same].sort((a, b) => a.date.localeCompare(b.date));

  const advanceDue = i.advanceRate > 0 ? r2(i.proformaTotal * i.advanceRate / 100) : 0;

  // Dağıtım: önce "peşinat" etiketliler peşinata, sonra etiketsizler tarih sırasıyla (önce peşinat),
  // "bakiye" etiketliler doğrudan bakiyeye. Böylece peşinat kaydı yokken gelen bakiye dekontu peşinatı kapatmış görünmez.
  let advLeft = advanceDue;
  const allocations: ReceiptAllocation[] = sorted.map(rc => ({ receipt: rc, advance: 0, balance: 0, extra: 0 }));
  const fill = (a: ReceiptAllocation) => {
    const toAdv = Math.min(advLeft, a.receipt.amount);
    advLeft = r2(advLeft - toAdv);
    a.advance = r2(toAdv);
    a.balance = r2(a.receipt.amount - toAdv);
  };
  allocations.filter(a => a.receipt.stage === 'advance').forEach(fill);
  allocations.filter(a => !a.receipt.stage).forEach(fill);
  allocations.filter(a => a.receipt.stage === 'balance').forEach(a => { a.balance = r2(a.receipt.amount); });
  const advCollected = allocations.reduce((s, a) => s + a.advance, 0);
  const restCollected = allocations.reduce((s, a) => s + a.balance, 0);
  const hasTaggedBalance = allocations.some(a => a.receipt.stage === 'balance');
  const advanceMissing = advanceDue > 0 && hasTaggedBalance && advCollected < advanceDue - TOL;

  let balance: PlanStage | null = null;
  if (i.invoiceTotal != null) {
    // Bakiye dekontu varsa müşteri tam peşinatı düşerek ödemiştir: bakiye = fatura − beklenen peşinat
    const balanceDue = Math.max(i.invoiceTotal - (advanceMissing ? advanceDue : advCollected), 0);
    balance = stage('balance', balanceDue, Math.min(restCollected, balanceDue));
    // Fatura tutarını aşan kısım "fazla"
    let over = r2(restCollected - balanceDue);
    for (let k = allocations.length - 1; k >= 0 && over > TOL; k--) {
      const take = Math.min(over, allocations[k].balance);
      allocations[k].balance = r2(allocations[k].balance - take);
      allocations[k].extra = r2(take);
      over = r2(over - take);
    }
  } else if (advanceDue > 0) {
    balance = stage('balance', Math.max(i.proformaTotal - advanceDue, 0), restCollected, true);
  }

  const contractTotal = r2(i.invoiceTotal ?? i.proformaTotal);
  const collected = r2(advCollected + restCollected);
  return {
    currency: i.currency,
    advance: advanceDue > 0 ? stage('advance', advanceDue, advCollected) : null,
    balance,
    contractTotal,
    collected,
    remaining: r2(Math.max(contractTotal - collected, 0)),
    allocations,
    foreign,
    advanceMissing,
  };
}

/** Yeni tahsilat hangi aşamayı kapatıyor? (dekont eşleştirme — Faz 5/6'da AI okumasıyla da kullanılır) */
export function matchReceipt(plan: PaymentPlan, amount: number): { stage: 'advance' | 'balance' | null; exact: boolean; diff: number } {
  const candidates = [plan.advance, plan.balance].filter((s): s is PlanStage => !!s && s.status !== 'waiting' && s.open > TOL);
  if (!candidates.length) return { stage: null, exact: false, diff: 0 };
  // Peşinat sistemde henüz yokken gelen bakiye: fatura − tam peşinat tutarı bakiye için tam eşleşmedir
  if (plan.advance && plan.balance && plan.balance.status !== 'waiting' && plan.balance.open > TOL && plan.advance.status !== 'paid') {
    const balanceAfterFullAdvance = r2(plan.contractTotal - plan.advance.due);
    if (Math.abs(balanceAfterFullAdvance - amount) <= TOL) return { stage: 'balance', exact: true, diff: 0 };
  }
  const best = candidates.reduce((a, b) => (Math.abs(b.open - amount) < Math.abs(a.open - amount) ? b : a));
  const first = candidates[0];
  // Tam eşleşme yoksa sıradaki açık aşamaya yazılır
  const target = Math.abs(best.open - amount) <= TOL ? best : first;
  const diff = r2(amount - target.open);
  return { stage: target.key, exact: Math.abs(diff) <= TOL, diff };
}

/** Bir sonraki tahsilat için önerilen tutar */
export function suggestedReceipt(plan: PaymentPlan): { stage: 'advance' | 'balance'; amount: number } | null {
  if (plan.advance && plan.advance.open > TOL) return { stage: 'advance', amount: plan.advance.open };
  if (plan.balance && plan.balance.status !== 'waiting' && plan.balance.open > TOL) return { stage: 'balance', amount: plan.balance.open };
  return null;
}
