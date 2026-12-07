'use client';

import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Flame, Search } from 'lucide-react';
import type { CalcViolation } from '@/lib/calculators/calc-utils';

export interface PresetSearchBarProps<T extends { opn: string }> {
  presets: T[];
  selectedOpn: string;
  describe: (p: T) => string;
  onSelect: (p: T) => void;
  accent?: string;
}

export function PresetSearchBar<T extends { opn: string }>({
  presets,
  selectedOpn,
  describe,
  onSelect,
  accent = 'border-slate-900 bg-slate-900',
}: PresetSearchBarProps<T>) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return presets;
    return presets.filter(
      (p) => p.opn.toLowerCase().includes(q) || describe(p).toLowerCase().includes(q),
    );
  }, [presets, query, describe]);

  const pills = useMemo(() => {
    const top = filtered.slice(0, 6);
    const sel = presets.find((p) => p.opn === selectedOpn);
    if (sel && !top.some((p) => p.opn === sel.opn)) return [sel, ...top.slice(0, 5)];
    return top;
  }, [filtered, presets, selectedOpn]);

  const selectValue = filtered.some((p) => p.opn === selectedOpn) ? selectedOpn : '';

  return (
    <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 space-y-2 print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-700">
          Datasheet Preset ({presets.length} OPNs):
        </span>
        <label className="relative flex-1 min-w-[160px] max-w-xs">
          <span className="sr-only">Search OPN</span>
          <Search
            className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-600"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filtered[0]) {
                e.preventDefault();
                onSelect(filtered[0]);
              }
            }}
            placeholder={`Search ${presets.length} OPNs…`}
            className="w-full rounded-md border border-slate-300 bg-white py-1 pl-7 pr-2 font-mono text-xs text-slate-900 placeholder:text-slate-500 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
          />
        </label>
        <label className="flex-1 min-w-[180px] max-w-sm">
          <span className="sr-only">Select OPN preset</span>
          <select
            value={selectValue}
            onChange={(e) => {
              const p = presets.find((x) => x.opn === e.target.value);
              if (p) onSelect(p);
            }}
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600 cursor-pointer"
          >
            <option value="">
              {filtered.length === 0
                ? '— No OPN matches —'
                : `— Select OPN (${filtered.length} of ${presets.length}) —`}
            </option>
            {filtered.map((p) => (
              <option key={p.opn} value={p.opn}>
                {p.opn} · {describe(p)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {pills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Quick:</span>
          {pills.map((p) => (
            <button
              key={p.opn}
              type="button"
              onClick={() => onSelect(p)}
              className={`rounded border px-2 py-0.5 font-mono text-xs font-semibold transition-colors cursor-pointer ${
                selectedOpn === p.opn
                  ? `${accent} text-white`
                  : 'border-slate-300 bg-white text-slate-800 hover:border-slate-500'
              }`}
            >
              {p.opn}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface CalculatorViolationsBannerProps {
  tone: 'SAFE' | 'CAUTION' | 'DANGER';
  title: string;
  detail: string;
  violations: CalcViolation[];
}

export function CalculatorViolationsBanner({
  tone,
  title,
  detail,
  violations,
}: CalculatorViolationsBannerProps) {
  const statusClasses =
    tone === 'DANGER'
      ? 'border-rose-400 bg-rose-50 text-rose-950'
      : tone === 'CAUTION'
        ? 'border-amber-400 bg-amber-50 text-amber-950'
        : 'border-emerald-400 bg-emerald-50 text-emerald-950';

  return (
    <div className={`rounded-md border p-3.5 flex items-start gap-3 ${statusClasses}`}>
      {tone === 'DANGER' ? (
        <Flame className="h-5 w-5 shrink-0 text-rose-700 mt-0.5" aria-hidden="true" />
      ) : tone === 'CAUTION' ? (
        <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
      )}
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-bold">{title}</p>
        {violations.length === 0 ? (
          <p className="text-xs leading-relaxed">{detail}</p>
        ) : (
          <ul className="space-y-1.5 text-xs leading-relaxed">
            {violations.map((v) => (
              <li key={v.code} className="flex items-start gap-2">
                <span
                  className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase ${
                    v.severity === 'DANGER'
                      ? 'bg-rose-700 text-white'
                      : 'bg-amber-700 text-white'
                  }`}
                >
                  {v.severity === 'DANGER' ? 'Critical' : 'Caution'}
                </span>
                <span>
                  <strong className="font-semibold">{v.title}:</strong> {v.detail}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const INPUT_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600';

export interface CalcNumberFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  step: string;
  min?: string;
  hint?: string;
  className?: string;
}

export function CalcNumberField({
  label,
  value,
  onChange,
  step,
  min,
  hint,
  className = '',
}: CalcNumberFieldProps) {
  return (
    <label className={`block ${className}`}>
      <span className="block text-xs font-semibold text-slate-700 mb-1">{label}</span>
      <input
        type="number"
        step={step}
        min={min}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={INPUT_CLASS}
      />
      {hint && <span className="mt-0.5 block text-xs font-mono text-slate-600">{hint}</span>}
    </label>
  );
}
