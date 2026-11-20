/**
 * İngilizce "tutar yazıyla" — ihracat faturası notu için.
 * 28800.20 EUR → "Twenty-eight thousand eight hundred Euro and twenty Cents"
 */

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES: [number, string][] = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];

function below1000(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h) parts.push(`${ONES[h]} hundred`);
  if (r) {
    if (r < 20) parts.push(ONES[r]);
    else parts.push(TENS[Math.floor(r / 10)] + (r % 10 ? `-${ONES[r % 10]}` : ''));
  }
  return parts.join(' ');
}

export function integerToWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'zero';
  const parts: string[] = [];
  for (const [size, name] of SCALES) {
    if (n >= size) {
      parts.push(`${below1000(Math.floor(n / size))} ${name}`);
      n %= size;
    }
  }
  if (n) parts.push(below1000(n));
  return parts.join(' ');
}

const CURRENCY_WORDS: Record<string, { major: string; minor: string }> = {
  EUR: { major: 'Euro', minor: 'Cents' },
  USD: { major: 'US Dollars', minor: 'Cents' },
  GBP: { major: 'Pounds Sterling', minor: 'Pence' },
  AED: { major: 'UAE Dirhams', minor: 'Fils' },
  TRY: { major: 'Turkish Lira', minor: 'Kurus' },
};

export function amountInWords(amount: number, currency: string): string {
  const cents = Math.round(Math.abs(amount) * 100);
  const major = Math.floor(cents / 100);
  const minor = cents % 100;
  const w = CURRENCY_WORDS[currency] ?? { major: currency, minor: 'Cents' };
  const words = integerToWords(major);
  let s = `${words.charAt(0).toUpperCase()}${words.slice(1)} ${w.major}`;
  if (minor) s += ` and ${integerToWords(minor)} ${w.minor}`;
  return s;
}
