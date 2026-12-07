export interface CalcViolation {
  severity: 'DANGER' | 'CAUTION';
  code: string;
  title: string;
  detail: string;
}

export function parseFinite(raw: string, fallback: number): number {
  const n = Number(raw);
  return raw.trim() !== '' && Number.isFinite(n) ? n : fallback;
}

/**
 * Rounds a positive finite value up to a clean 1 / 2 / 2.5 / 5 / 10 × 10^n plot axis ceiling.
 */
export function niceCeil(v: number): number {
  if (!(v > 0) || !Number.isFinite(v)) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nf * exp;
}

export function formatFreqKhz(khz: number): string {
  if (khz >= 1000) return `${(khz / 1000).toFixed(2)} MHz`;
  if (khz >= 10) return `${khz.toFixed(1)} kHz`;
  return `${khz.toFixed(2)} kHz`;
}

export function formatTimeNs(ns: number): string {
  if (ns >= 1_000_000) return `${(ns / 1_000_000).toFixed(2)} ms`;
  if (ns >= 1000) return `${(ns / 1000).toFixed(2)} µs`;
  return `${ns.toFixed(1)} ns`;
}

export function formatDecadeHz(hz: number): string {
  if (hz >= 1e9) return `${(hz / 1e9).toFixed(0)}G`;
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(0)}M`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(0)}k`;
  if (hz >= 1) return `${hz.toFixed(0)}`;
  return `${hz.toFixed(1)}`;
}
