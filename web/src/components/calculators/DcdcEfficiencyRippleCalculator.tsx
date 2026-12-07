'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Link2, RotateCcw, Zap } from 'lucide-react';
import { trackEvent } from '@/lib/analytics';
import { copyToClipboard } from '@/lib/clipboard';
import { niceCeil, parseFinite } from '@/lib/calculators/calc-utils';
import {
  CUSTOM_DCDC,
  computeDcdcMetrics,
  defaultCoutFor,
  defaultIoutFor,
  defaultVinFor,
  type DcdcPreset,
  type DcdcTopology,
} from '@/lib/calculators/dcdc-efficiency';
import {
  CalcNumberField,
  CalculatorViolationsBanner,
  PresetSearchBar,
} from '@/components/calculators/CalculatorSharedUi';

export type { DcdcPreset } from '@/lib/calculators/dcdc-efficiency';

export interface DcdcEfficiencyRippleCalculatorProps {
  initialPreset: DcdcPreset | null;
  presets: DcdcPreset[];
  /**
   * Compact (embedded) mode: hides URL-state reading and the share-link action.
   * Defaults to `true` when `presets` is empty (part-page embed), else `false`.
   */
  compact?: boolean;
}

const CALC_ID = 'dcdc_ripple';

interface WaveformProps {
  fswKhz: number;
  tOnUs: number;
  tOffUs: number;
  iAvgMa: number;
  iPeakMa: number;
  iValleyMa: number;
  isDcm: boolean;
  limitMa: number | null;
  limitLabel: string;
  overLimit: boolean;
}

function InductorCurrentWaveform({
  fswKhz,
  tOnUs,
  tOffUs,
  iAvgMa,
  iPeakMa,
  iValleyMa,
  isDcm,
  limitMa,
  limitLabel,
  overLimit,
}: WaveformProps) {
  const W = 660;
  const H = 258;
  const PL = 56;
  const PR = 128;
  const PT = 22;
  const PB = 38;
  const pw = W - PL - PR;
  const ph = H - PT - PB;

  const periodUs = 1000 / fswKhz;
  const tMax = 2 * periodUs;
  const deltaIlMa = Math.max(0, iPeakMa - iValleyMa);
  const yMax = niceCeil(Math.max(iPeakMa, limitMa ?? 0, iAvgMa, 1) * 1.18);

  const sx = (tUs: number) => PL + (Math.min(Math.max(tUs, 0), tMax) / tMax) * pw;
  const sy = (iMa: number) => PT + (1 - Math.min(Math.max(iMa, 0), yMax) / yMax) * ph;

  const onUs = Math.min(tOnUs, periodUs);
  const offUs = Math.min(tOffUs, periodUs - onUs);
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < 2; k++) {
    const t0 = k * periodUs;
    if (isDcm) {
      pts.push([t0, 0], [t0 + onUs, iPeakMa], [t0 + onUs + offUs, 0]);
    } else {
      pts.push([t0, iValleyMa], [t0 + onUs, iPeakMa]);
    }
  }
  pts.push([tMax, isDcm ? 0 : iValleyMa]);
  const path = pts.map(([t, i], idx) => `${idx === 0 ? 'M' : 'L'}${sx(t).toFixed(1)},${sy(i).toFixed(1)}`).join(' ');
  const fillPath = `${path} L${sx(tMax).toFixed(1)},${sy(0).toFixed(1)} L${sx(0).toFixed(1)},${sy(0).toFixed(1)} Z`;

  const yTicks = [0, 1, 2, 3, 4].map((k) => (yMax * k) / 4);
  const fmtUs = (v: number) => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2));
  const labelX = PL + pw + 8;

  const rawLabels: Array<{ y: number; text: string; color: string; weight?: number }> = [
    { y: sy(iPeakMa), text: `Ipeak ${iPeakMa.toFixed(0)} mA`, color: '#0f0f0f', weight: 700 },
    { y: sy(iAvgMa), text: `Iavg ${iAvgMa.toFixed(0)} mA`, color: '#0369a1', weight: 600 },
    { y: sy(iValleyMa), text: isDcm ? 'Ivalley 0 mA (DCM)' : `Ivalley ${iValleyMa.toFixed(0)} mA`, color: '#334155' },
  ];
  if (limitMa !== null) {
    rawLabels.push({ y: sy(limitMa), text: `${limitLabel} ${limitMa.toFixed(0)}`, color: '#dc2626', weight: 700 });
  }
  const sorted = [...rawLabels].sort((a, b) => a.y - b.y);
  let lastY = -Infinity;
  const placed = sorted.map((l) => {
    const y = Math.max(l.y + 3, lastY + 14);
    lastY = y;
    return { ...l, ly: Math.min(y, PT + ph + 4) };
  });

  const bracketX = sx(periodUs + onUs) + 8;
  const bracketInBounds = bracketX < PL + pw - 58;
  const showDeltaBracket = Math.abs(sy(iValleyMa) - sy(iPeakMa)) >= 18;

  return (
    <figure className="rounded-md border border-[#0f0f0f]/20 bg-[#f7f7f5] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0f0f0f] px-3 py-1.5 text-[11px] font-mono text-[#f7f7f5]">
        <span className="font-bold tracking-wide text-[#dafa9c]">
          INDUCTOR CURRENT WAVEFORM · iL(t) @ {fswKhz.toFixed(0)} kHz
        </span>
        <span className="text-[#f7f7f5]/85">
          ΔIL = <strong className="text-[#dafa9c]">{deltaIlMa.toFixed(0)} mA</strong> ·{' '}
          <strong className={isDcm ? 'text-violet-300' : 'text-[#dafa9c]'}>
            {isDcm ? 'DCM (0 A clamp)' : 'CCM'}
          </strong>
        </span>
      </div>
      <div className="p-2.5">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full"
          role="img"
          aria-label={`Inductor current waveform over two switching cycles: peak ${iPeakMa.toFixed(0)} mA, average ${iAvgMa.toFixed(0)} mA, valley ${iValleyMa.toFixed(0)} mA, ripple ${deltaIlMa.toFixed(0)} mA${isDcm ? ', discontinuous conduction mode' : ', continuous conduction mode'}.`}
        >
          <rect x={PL} y={PT} width={pw} height={ph} fill="#ffffff" stroke="#0f0f0f" strokeOpacity={0.14} strokeWidth={1} />

          {[0, 1].map((k) => (
            <rect
              key={`on${k}`}
              x={sx(k * periodUs)}
              y={PT}
              width={Math.max(0, sx(k * periodUs + onUs) - sx(k * periodUs))}
              height={ph}
              fill="#dafa9c"
              opacity={0.38}
            />
          ))}

          {yTicks.map((i) => (
            <g key={`y${i}`}>
              <line x1={PL} x2={PL + pw} y1={sy(i)} y2={sy(i)} stroke="#e5e7eb" strokeWidth={1} />
              <text x={PL - 7} y={sy(i) + 3.5} textAnchor="end" fontSize={10} fill="#0f0f0f" fillOpacity={0.75} fontFamily="monospace">
                {Number(i.toFixed(0))}
              </text>
            </g>
          ))}
          {[0, 1, 2].map((k) => (
            <g key={`t${k}`}>
              <line x1={sx(k * periodUs)} x2={sx(k * periodUs)} y1={PT} y2={PT + ph} stroke="#cbd5e1" strokeWidth={1} strokeDasharray="3 3" />
              <text x={sx(k * periodUs)} y={PT + ph + 15} textAnchor="middle" fontSize={10} fill="#0f0f0f" fillOpacity={0.75} fontFamily="monospace">
                {k === 0 ? '0' : `${fmtUs(k * periodUs)} µs`}
              </text>
            </g>
          ))}

          <text x={sx(onUs / 2)} y={PT + 12} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0f0f0f" fontFamily="monospace">
            ON
          </text>
          {offUs > 0 && (
            <text x={sx(onUs + offUs / 2)} y={PT + 12} textAnchor="middle" fontSize={9.5} fill="#475569" fontFamily="monospace">
              OFF
            </text>
          )}
          {isDcm && onUs + offUs < periodUs - 1e-9 && (
            <text x={sx((onUs + offUs + periodUs) / 2)} y={sy(0) - 6} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#6d28d9" fontFamily="monospace">
              0 A DCM idle
            </text>
          )}

          <path d={fillPath} fill={overLimit ? '#dc2626' : '#dafa9c'} opacity={overLimit ? 0.08 : 0.22} />

          {limitMa !== null && (
            <line x1={PL} x2={PL + pw} y1={sy(limitMa)} y2={sy(limitMa)} stroke="#dc2626" strokeWidth={2} strokeDasharray={overLimit ? undefined : '6 3'} />
          )}
          {overLimit && limitMa !== null && (
            <rect x={PL} y={PT} width={pw} height={Math.max(0, sy(limitMa) - PT)} fill="#dc2626" opacity={0.09} />
          )}

          <line x1={PL} x2={PL + pw} y1={sy(iAvgMa)} y2={sy(iAvgMa)} stroke="#0284c7" strokeWidth={1.5} strokeDasharray="5 3" />
          <line x1={PL} x2={PL + pw} y1={sy(iPeakMa)} y2={sy(iPeakMa)} stroke="#0f0f0f" strokeOpacity={0.4} strokeWidth={0.85} strokeDasharray="2 3" />
          {!isDcm && (
            <line x1={PL} x2={PL + pw} y1={sy(iValleyMa)} y2={sy(iValleyMa)} stroke="#475569" strokeWidth={0.85} strokeDasharray="2 3" />
          )}

          <line x1={PL} x2={PL + pw} y1={sy(0)} y2={sy(0)} stroke={isDcm ? '#6d28d9' : '#0f0f0f'} strokeWidth={isDcm ? 2 : 1.5} />
          <text x={PL + pw - 4} y={sy(0) - 4} textAnchor="end" fontSize={9} fontWeight={700} fill={isDcm ? '#6d28d9' : '#475569'} fontFamily="monospace">
            0 A (CCM/DCM BOUNDARY)
          </text>

          <path d={path} fill="none" stroke={overLimit ? '#dc2626' : '#0f0f0f'} strokeWidth={2.5} strokeLinejoin="round" />

          <circle cx={sx(onUs)} cy={sy(iPeakMa)} r={3.5} fill={overLimit ? '#dc2626' : '#dafa9c'} stroke="#0f0f0f" strokeWidth={1.5} />
          <circle cx={sx(0)} cy={sy(isDcm ? 0 : iValleyMa)} r={3} fill="#0f0f0f" />

          {showDeltaBracket && (
            <g>
              <line
                x1={bracketInBounds ? bracketX : sx(periodUs + onUs) - 10}
                x2={bracketInBounds ? bracketX : sx(periodUs + onUs) - 10}
                y1={sy(iPeakMa)}
                y2={sy(iValleyMa)}
                stroke="#0f0f0f"
                strokeWidth={1.25}
              />
              <line
                x1={(bracketInBounds ? bracketX : sx(periodUs + onUs) - 10) - 3.5}
                x2={(bracketInBounds ? bracketX : sx(periodUs + onUs) - 10) + 3.5}
                y1={sy(iPeakMa)}
                y2={sy(iPeakMa)}
                stroke="#0f0f0f"
                strokeWidth={1.25}
              />
              <line
                x1={(bracketInBounds ? bracketX : sx(periodUs + onUs) - 10) - 3.5}
                x2={(bracketInBounds ? bracketX : sx(periodUs + onUs) - 10) + 3.5}
                y1={sy(iValleyMa)}
                y2={sy(iValleyMa)}
                stroke="#0f0f0f"
                strokeWidth={1.25}
              />
              <text
                x={(bracketInBounds ? bracketX : sx(periodUs + onUs) - 10) + (bracketInBounds ? 5 : -5)}
                y={(sy(iPeakMa) + sy(iValleyMa)) / 2 + 3.5}
                textAnchor={bracketInBounds ? 'start' : 'end'}
                fontSize={9.5}
                fontWeight={700}
                fill="#0f0f0f"
                fontFamily="monospace"
              >
                ΔIL {deltaIlMa.toFixed(0)} mA
              </text>
            </g>
          )}

          {placed.map((l) => (
            <text key={l.text} x={labelX} y={l.ly} fontSize={10} fontWeight={l.weight ?? 500} fill={l.color} fontFamily="monospace">
              {l.text}
            </text>
          ))}

          <line x1={PL} x2={PL} y1={PT} y2={PT + ph} stroke="#0f0f0f" strokeWidth={1.25} />
          <text x={PL + pw / 2} y={H - 5} textAnchor="middle" fontSize={10.5} fill="#0f0f0f" fontWeight={700} fontFamily="monospace">
            Time (2 Switching Cycles @ {fswKhz.toFixed(0)} kHz)
          </text>
          <text x={13} y={PT + ph / 2} textAnchor="middle" fontSize={10.5} fill="#0f0f0f" fontWeight={700} fontFamily="monospace" transform={`rotate(-90 13 ${PT + ph / 2})`}>
            Inductor Current iL (mA)
          </text>
        </svg>
        <figcaption className="px-1 pt-1.5 text-xs text-slate-600">
          Idealized piecewise-linear iL(t) {isDcm ? '(DCM: current clamps at 0 A before the next ON phase)' : '(CCM)'}. Real waveforms
          include ESR, dead-time and slope-compensation effects — use as a review candidate and confirm on the bench.
        </figcaption>
      </div>
    </figure>
  );
}

export function DcdcEfficiencyRippleCalculator({
  initialPreset,
  presets,
  compact,
}: DcdcEfficiencyRippleCalculatorProps) {
  const isCompact = compact ?? presets.length === 0;
  const base: DcdcPreset = initialPreset ?? CUSTOM_DCDC;

  const [activePreset, setActivePreset] = useState<DcdcPreset>(base);
  const [isCustom, setIsCustom] = useState<boolean>(initialPreset === null);
  const [topology, setTopology] = useState<DcdcTopology>(base.topology);
  const [vinStr, setVinStr] = useState<string>(String(defaultVinFor(base)));
  const [voutStr, setVoutStr] = useState<string>(String(base.voutNom));
  const [ioutStr, setIoutStr] = useState<string>(String(defaultIoutFor(base)));
  const [fswStr, setFswStr] = useState<string>(String(base.fswKhz));
  const [inductorStr, setInductorStr] = useState<string>(String(base.inductorUh));
  const [coutStr, setCoutStr] = useState<string>(String(defaultCoutFor(base)));
  const [esrStr, setEsrStr] = useState<string>('10');
  const [effStr, setEffStr] = useState<string>(String(base.efficiencyPct));
  const [ratedStr, setRatedStr] = useState<string>(String(base.ratedCurrentMa));
  const [isSwitchLimit, setIsSwitchLimit] = useState<boolean>(base.isSwitchLimit);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const nextBase = initialPreset ?? CUSTOM_DCDC;
    setActivePreset(nextBase);
    setIsCustom(initialPreset === null);
    setTopology(nextBase.topology);
    setVinStr(String(defaultVinFor(nextBase)));
    setVoutStr(String(nextBase.voutNom));
    setIoutStr(String(defaultIoutFor(nextBase)));
    setFswStr(String(nextBase.fswKhz));
    setInductorStr(String(nextBase.inductorUh));
    setCoutStr(String(defaultCoutFor(nextBase)));
    setEsrStr('10');
    setEffStr(String(nextBase.efficiencyPct));
    setRatedStr(String(nextBase.ratedCurrentMa));
    setIsSwitchLimit(nextBase.isSwitchLimit);
  }, [initialPreset?.opn]);

  const selectedOpn = activePreset.opn;

  const applyPreset = (
    p: DcdcPreset,
    source: 'preset' | 'reset' | 'url' = 'preset',
    custom = false,
  ) => {
    setActivePreset(p);
    setIsCustom(custom);
    setTopology(p.topology);
    setVinStr(String(defaultVinFor(p)));
    setVoutStr(String(p.voutNom));
    setIoutStr(String(defaultIoutFor(p)));
    setFswStr(String(p.fswKhz));
    setInductorStr(String(p.inductorUh));
    setCoutStr(String(defaultCoutFor(p)));
    setEsrStr('10');
    setEffStr(String(p.efficiencyPct));
    setRatedStr(String(p.ratedCurrentMa));
    setIsSwitchLimit(p.isSwitchLimit);
    if (source !== 'url') {
      trackEvent(source === 'reset' ? 'calculator_reset' : 'calculator_preset_select', {
        calculator: CALC_ID,
        opn: p.opn,
        topology: p.topology,
      });
    }
  };

  useEffect(() => {
    if (isCompact || typeof window === 'undefined') return;
    const qs = new URLSearchParams(window.location.search);
    if (qs.toString() === '') return;
    const opnParam = qs.get('opn');
    if (opnParam) {
      const match = presets.find((p) => p.opn.toLowerCase() === opnParam.toLowerCase());
      if (match) applyPreset(match, 'url', false);
    }
    const topo = qs.get('topo');
    if (topo === 'buck' || topo === 'boost' || topo === 'buck-boost') setTopology(topo);
    const num = (key: string, set: (v: string) => void) => {
      const raw = qs.get(key);
      if (raw !== null && raw.trim() !== '' && Number.isFinite(Number(raw))) set(raw);
    };
    num('vin', setVinStr);
    num('vout', setVoutStr);
    num('iout', setIoutStr);
    num('fsw', setFswStr);
    num('l', setInductorStr);
    num('cout', setCoutStr);
    num('esr', setEsrStr);
    num('eff', setEffStr);
    num('rated', setRatedStr);
    const isw = qs.get('isw');
    if (isw === '1' || isw === '0') setIsSwitchLimit(isw === '1');
    trackEvent('calculator_url_state_load', { calculator: CALC_ID, opn: opnParam ?? undefined });
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const results = useMemo(
    () =>
      computeDcdcMetrics(
        activePreset,
        {
          topology,
          vin: parseFinite(vinStr, 5.0),
          vout: parseFinite(voutStr, 3.3),
          ioutMa: parseFinite(ioutStr, 500),
          fswKhz: parseFinite(fswStr, 500),
          lUh: parseFinite(inductorStr, 4.7),
          coutUf: parseFinite(coutStr, 22),
          esrMohm: parseFinite(esrStr, 10),
          effPct: parseFinite(effStr, 90),
          ratedMa: parseFinite(ratedStr, 1000),
          isSwitchLimit,
        },
        !isCustom,
      ),
    [
      topology,
      vinStr,
      voutStr,
      ioutStr,
      fswStr,
      inductorStr,
      coutStr,
      esrStr,
      effStr,
      ratedStr,
      isSwitchLimit,
      isCustom,
      activePreset,
    ],
  );

  const copySimulationLink = async () => {
    if (typeof window === 'undefined') return;
    const qs = new URLSearchParams();
    if (!isCustom) qs.set('opn', selectedOpn);
    qs.set('topo', topology);
    qs.set('vin', vinStr);
    qs.set('vout', voutStr);
    qs.set('iout', ioutStr);
    qs.set('fsw', fswStr);
    qs.set('l', inductorStr);
    qs.set('cout', coutStr);
    qs.set('esr', esrStr);
    qs.set('eff', effStr);
    qs.set('rated', ratedStr);
    qs.set('isw', isSwitchLimit ? '1' : '0');
    const url = `${window.location.origin}${window.location.pathname}?${qs.toString()}`;
    try {
      window.history.replaceState(null, '', url);
    } catch {
      // ignore
    }
    const ok = await copyToClipboard(url);
    setCopyState(ok ? 'copied' : 'error');
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyState('idle'), 2200);
    trackEvent('calculator_share_link', {
      calculator: CALC_ID,
      opn: selectedOpn,
      topology,
      status: results.status,
      copied: ok,
    });
  };

  const utilBar =
    results.currentUtilizationPct > 100
      ? 'bg-rose-600'
      : results.currentUtilizationPct > 85
        ? 'bg-amber-500'
        : 'bg-emerald-600';

  const kpi = (label: string, value: string, unit: string, cls = 'text-slate-950', sub?: string) => (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
      <div className="text-xs font-semibold text-slate-600">{label}</div>
      <div className={`mt-1 font-mono text-lg font-bold tabular-nums ${cls}`}>
        {value} <span className="text-xs font-normal text-slate-600">{unit}</span>
      </div>
      {sub && <div className="mt-0.5 text-xs font-mono text-slate-600">{sub}</div>}
    </div>
  );

  return (
    <div className="rounded-lg border border-slate-300 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <h3 className="text-sm font-bold tracking-tight">
            Interactive DC-DC Inductor Ripple, Peak Current &amp; Output Ripple Calculator
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-amber-200">
            {selectedOpn} · {results.activeModeLabel}
          </span>
          {!isCompact && (
            <button
              type="button"
              onClick={copySimulationLink}
              className="inline-flex items-center gap-1 rounded border border-amber-700 bg-amber-900/50 px-2 py-1 text-xs font-medium text-amber-100 hover:bg-amber-800 cursor-pointer print:hidden"
              title="Copy a shareable link with the current OPN and inputs"
            >
              {copyState === 'copied' ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copyState === 'copied' ? 'Link Copied' : copyState === 'error' ? 'Copy Failed' : 'Copy Link'}
            </button>
          )}
          <button
            type="button"
            onClick={() => applyPreset(activePreset, 'reset', isCustom)}
            className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer print:hidden"
            title={`Restore ${selectedOpn} datasheet defaults`}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>
        </div>
      </div>

      {presets.length > 0 && (
        <PresetSearchBar
          presets={presets}
          selectedOpn={isCustom ? '' : selectedOpn}
          describe={(p) =>
            `${p.topology} · ${p.isSwitchLimit ? 'Isw' : 'Iout'} ${p.ratedCurrentMa} mA · ${p.fswKhz} kHz`
          }
          onSelect={(p) => applyPreset(p, 'preset', false)}
        />
      )}

      <div className="p-4 sm:p-5 space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 mr-1">Topology:</span>
          {(['buck', 'boost', 'buck-boost'] as const).map((topo) => (
            <button
              key={topo}
              type="button"
              onClick={() => {
                setTopology(topo);
                trackEvent('calculator_interact', {
                  calculator: CALC_ID,
                  opn: selectedOpn,
                  topology: topo,
                });
              }}
              className={`rounded-md border px-3 py-1 text-xs font-mono font-bold uppercase cursor-pointer transition-colors print:hidden ${
                topology === topo
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {topo}
            </button>
          ))}
          <span className="hidden print:inline font-mono text-xs font-bold uppercase">{topology}</span>
          <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isSwitchLimit}
              onChange={(e) => {
                setIsSwitchLimit(e.target.checked);
                trackEvent('calculator_interact', {
                  calculator: CALC_ID,
                  opn: selectedOpn,
                  is_switch_limit: e.target.checked,
                });
              }}
              className="rounded border-slate-300"
            />
            Rated current is Peak Switch Limit (Isw)
          </label>
        </div>

        <div
          className="grid grid-cols-2 sm:grid-cols-5 gap-3"
          onBlur={(e) => {
            if (e.target instanceof HTMLInputElement) {
              trackEvent('calculator_interact', {
                calculator: CALC_ID,
                opn: selectedOpn,
                topology,
                status: results.status,
              });
            }
          }}
        >
          <CalcNumberField
            label="Vin (V)"
            value={vinStr}
            onChange={setVinStr}
            step="0.1"
            min="0.1"
            hint={isCustom ? undefined : `rated ${activePreset.vinMin}–${activePreset.vinMax} V`}
          />
          <CalcNumberField label="Vout (V)" value={voutStr} onChange={setVoutStr} step="0.1" min="0.1" />
          <CalcNumberField label="Load Iout (mA)" value={ioutStr} onChange={setIoutStr} step="50" min="1" />
          <CalcNumberField label="fsw (kHz)" value={fswStr} onChange={setFswStr} step="50" min="10" />
          <CalcNumberField label="Inductor L (µH)" value={inductorStr} onChange={setInductorStr} step="0.5" min="0.1" />
          <CalcNumberField
            label="Output Cap Cout (µF)"
            value={coutStr}
            onChange={setCoutStr}
            step="1"
            min="0.1"
            hint={!isCustom && activePreset.minCoutUf ? `min ${activePreset.minCoutUf} µF` : undefined}
          />
          <CalcNumberField label="Cap ESR (mΩ)" value={esrStr} onChange={setEsrStr} step="1" min="0" hint="MLCC typ 5–20 mΩ" />
          <CalcNumberField label="Est. Efficiency η (%)" value={effStr} onChange={setEffStr} step="1" min="30" />
          <CalcNumberField
            label={`Rated ${isSwitchLimit ? 'Switch Limit Isw' : 'Output Iout'} (mA)`}
            value={ratedStr}
            onChange={setRatedStr}
            step="50"
            min="10"
            hint={isSwitchLimit ? 'compared to Ipeak' : 'compared to load Iout'}
            className="col-span-2"
          />
        </div>

        <CalculatorViolationsBanner
          tone={results.status}
          title={results.statusTitle}
          detail={results.statusDetail}
          violations={results.violations}
        />

        {!results.topologyError && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-700">
              <span>
                Rating check: <strong className="text-slate-900">{results.compareLabel}</strong>
              </span>
              <span>
                Iout {results.ioutMa.toFixed(0)} mA · IL,avg {results.ilAvgMa.toFixed(0)} mA · Ipeak{' '}
                {results.iPeakMa.toFixed(0)} mA · Rated {results.ratedMa.toFixed(0)} mA (
                {results.currentUtilizationPct.toFixed(0)}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${utilBar}`}
                style={{ width: `${Math.max(0, Math.min(100, results.currentUtilizationPct))}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-700">Conduction Mode:</span>
                <span
                  className={`rounded px-2 py-0.5 font-mono text-xs font-bold ${
                    results.isDcm
                      ? 'bg-violet-700 text-white'
                      : 'bg-emerald-700 text-white'
                  }`}
                >
                  {results.isDcm ? 'DCM (Discontinuous)' : 'CCM (Continuous)'}
                </span>
              </div>
              <span className="font-mono text-slate-700">
                DCM boundary: {results.isBuckLikeOutput ? 'Iout' : 'IL,avg'} &lt; ΔIL/2 (
                {results.dcmBoundaryIlMa.toFixed(0)} mA
                {!results.isBuckLikeOutput ? ` · load Iout,crit ≈ ${results.dcmBoundaryIoutMa.toFixed(0)} mA` : ''})
              </span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {kpi(`Duty Cycle D${results.isDcm ? ' (DCM)' : ''}`, results.dutyPct.toFixed(1), '%')}
          {kpi('Ripple ΔIL (p-p)', results.deltaIlMa.toFixed(0), 'mA', 'text-slate-950', `${results.rippleRatioPct.toFixed(0)}% of IL,avg`)}
          {kpi('Avg Inductor IL,avg', results.ilAvgMa.toFixed(0), 'mA')}
          {kpi(
            'Peak Ipeak',
            results.iPeakMa.toFixed(0),
            'mA',
            results.iPeakMa > results.ratedMa ? 'text-rose-700' : 'text-slate-950',
          )}
          {kpi('Valley Ivalley', results.iValleyMa.toFixed(0), 'mA')}
          {kpi(
            'Output Ripple ΔVout',
            results.deltaVoutMv.toFixed(1),
            'mVpp',
            results.deltaVoutPct > 3 ? 'text-amber-700' : 'text-slate-950',
            `cap ${results.dvCapMv.toFixed(1)} + ESR ${results.dvEsrMv.toFixed(1)}`,
          )}
          {kpi('Min L (30% ΔIL)', results.minLUh.toFixed(1), 'µH')}
          {kpi('Est. Power Loss', results.pLossMw.toFixed(0), 'mW', 'text-slate-950', `at η ≈ ${results.effPctEffective.toFixed(0)}%`)}
          {kpi('Min Inductor Isat', (results.iPeakMa * 1.25).toFixed(0), 'mA', 'text-sky-800', '1.25× Ipeak')}
          {kpi('Output Power Pout', results.poutMw.toFixed(0), 'mW')}
        </div>

        {results.topologyError ? (
          <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-600">
            Inductor current waveform unavailable — fix the Vin/Vout ratio for the selected topology.
          </div>
        ) : (
          <InductorCurrentWaveform
            fswKhz={results.fswKhz}
            tOnUs={results.tOnUs}
            tOffUs={results.tOffUs}
            iAvgMa={results.ilAvgMa}
            iPeakMa={results.iPeakMa}
            iValleyMa={results.iValleyMa}
            isDcm={results.isDcm}
            limitMa={results.limitMa}
            limitLabel={results.limitLabel}
            overLimit={results.overLimit}
          />
        )}
        {!results.topologyError && !isSwitchLimit && !results.isBuckLikeOutput && (
          <p className="text-xs text-slate-600">
            Note: in boost / buck-boost transition operation, rated continuous output current applies to the load (Iout),
            not the inductor — check the datasheet internal switch current limit (Isw) separately against Ipeak.
          </p>
        )}

        <div className="rounded-md border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-800">
            Setting adjustable <strong className="font-mono">Vout = {voutStr} V</strong> via an external FB resistor
            network?
          </span>
          <Link
            href="/en/tools/feedback-divider/"
            className="inline-flex items-center gap-1 font-semibold text-sky-800 hover:text-sky-950 hover:underline"
          >
            Open Feedback Divider Solver (E96/E24)
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <p className="text-xs font-mono text-slate-600">
          Equations: Buck ΔVout ≈ ΔIL/(8·fsw·Cout) + ΔIL·ESR · Boost/BB ΔVout ≈ (Iout·D)/(fsw·Cout) + Ipeak·ESR · Isat ≥ 1.25×Ipeak
        </p>
        <p className="text-xs text-slate-600 leading-relaxed">
          Engineering estimate only — results are review candidates, not a guarantee. Verify against the manufacturer&apos;s
          official datasheet and bench measurements; safety-critical (medical, automotive, aerospace) designs require
          independent qualification.
        </p>
      </div>
    </div>
  );
}
