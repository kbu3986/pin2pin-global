'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Check, Link2, RotateCcw, Thermometer } from 'lucide-react';
import { trackEvent } from '@/lib/analytics';
import { copyToClipboard } from '@/lib/clipboard';
import { parseFinite } from '@/lib/calculators/calc-utils';
import {
  CUSTOM_LDO,
  computeLdoMetrics,
  computeSharedLdoDefaults,
  defaultIoutFor,
  defaultVinFor,
  type LdoMetrics,
  type LdoPreset,
} from '@/lib/calculators/ldo-thermal';
import {
  CalcNumberField,
  CalculatorViolationsBanner,
  PresetSearchBar,
} from '@/components/calculators/CalculatorSharedUi';
import { ThermalDeratingCurve } from '@/components/calculators/LdoThermalDeratingCurve';

export type { LdoPreset } from '@/lib/calculators/ldo-thermal';

export interface LdoThermalCalculatorProps {
  initialPreset: LdoPreset | null;
  presets: LdoPreset[];
  /**
   * Optional second LDO preset for side-by-side Dual-Part Thermal Delta mode (used on /en/vs/ pages).
   */
  comparePreset?: LdoPreset | null;
  /**
   * Compact (embedded) mode: hides URL-state reading and the share-link action.
   * Defaults to `true` when `presets` is empty (part-page embed), else `false`.
   */
  compact?: boolean;
}

const CALC_ID = 'ldo_thermal';

function StackedThermalGauge({ metrics, label }: { metrics: LdoMetrics; label?: string }) {
  const deltaColor =
    metrics.status === 'DANGER'
      ? 'bg-rose-600'
      : metrics.status === 'CAUTION'
        ? 'bg-amber-500'
        : 'bg-emerald-600';

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-700">
        <span>
          {label ? <strong className="text-slate-900 mr-1.5">{label}</strong> : null}
          Ta: {metrics.ta.toFixed(0)}°C
        </span>
        <span>
          ΔT: +{metrics.deltaT.toFixed(1)}°C → <strong>Tj: {metrics.tj.toFixed(1)}°C</strong>
        </span>
        <span>Tj,max: {metrics.tjMax.toFixed(0)}°C</span>
      </div>
      <div
        className="relative h-3 w-full rounded-full bg-slate-200 overflow-hidden flex"
        role="img"
        aria-label={`Thermal utilization: ambient ${metrics.ta.toFixed(0)}°C plus ${metrics.deltaT.toFixed(1)}°C self-heating equals ${metrics.tj.toFixed(1)}°C junction temperature out of ${metrics.tjMax.toFixed(0)}°C maximum.`}
      >
        <div
          className="h-full bg-sky-500 transition-all duration-200"
          style={{ width: `${metrics.taPct}%` }}
          title={`Ambient base Ta: ${metrics.ta.toFixed(1)}°C`}
        />
        <div
          className={`h-full transition-all duration-200 ${deltaColor}`}
          style={{ width: `${metrics.deltaTPct}%` }}
          title={`Self-heating ΔT: +${metrics.deltaT.toFixed(1)}°C`}
        />
        {metrics.cautionMarkerPct > 0 && metrics.cautionMarkerPct < 100 && (
          <div
            className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-slate-800/70"
            style={{ left: `${metrics.cautionMarkerPct}%` }}
            title={`15°C caution threshold (${(metrics.tjMax - 15).toFixed(0)}°C)`}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-sky-500" aria-hidden="true" />
          Ta ambient ({metrics.ta.toFixed(0)}°C)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className={`inline-block h-2.5 w-2.5 rounded-sm ${deltaColor}`} aria-hidden="true" />
          ΔT self-heating (+{metrics.deltaT.toFixed(1)}°C)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-slate-200 border border-slate-300" aria-hidden="true" />
          Headroom ({metrics.thermalMargin >= 0 ? `${metrics.thermalMargin.toFixed(1)}°C` : `Exceeded by ${Math.abs(metrics.thermalMargin).toFixed(1)}°C`})
        </span>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: 'SAFE' | 'CAUTION' | 'DANGER' }) {
  if (status === 'DANGER') {
    return (
      <span className="rounded bg-rose-700 px-2 py-0.5 font-mono text-xs font-bold text-white">
        CRITICAL
      </span>
    );
  }
  if (status === 'CAUTION') {
    return (
      <span className="rounded bg-amber-600 px-2 py-0.5 font-mono text-xs font-bold text-white">
        CAUTION
      </span>
    );
  }
  return (
    <span className="rounded bg-emerald-700 px-2 py-0.5 font-mono text-xs font-bold text-white">
      CANDIDATE OK
    </span>
  );
}

export function LdoThermalCalculator({
  initialPreset,
  presets,
  comparePreset = null,
  compact,
}: LdoThermalCalculatorProps) {
  const isCompareMode = Boolean(comparePreset);
  const isCompact = compact ?? (presets.length === 0 || isCompareMode);
  const base: LdoPreset = initialPreset ?? CUSTOM_LDO;
  const initShared = computeSharedLdoDefaults(base, comparePreset);

  const [activePreset, setActivePreset] = useState<LdoPreset>(base);
  const [isCustom, setIsCustom] = useState<boolean>(initialPreset === null);
  const [vinStr, setVinStr] = useState<string>(String(initShared.vin));
  const [voutStr, setVoutStr] = useState<string>(String(base.vout));
  const [ioutStr, setIoutStr] = useState<string>(String(initShared.ioutMa));
  const [taStr, setTaStr] = useState<string>('25');
  const [thetaJaStr, setThetaJaStr] = useState<string>(String(base.thetaJa));
  const [thetaJaBStr, setThetaJaBStr] = useState<string>(
    String(comparePreset?.thetaJa ?? base.thetaJa),
  );
  const [tjMaxStr, setTjMaxStr] = useState<string>(String(base.tjMax));
  const [dropoutStr, setDropoutStr] = useState<string>(String(base.dropoutMv));
  const [iqStr, setIqStr] = useState<string>(String(base.iqUa));
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const nextBase = initialPreset ?? CUSTOM_LDO;
    const nextShared = computeSharedLdoDefaults(nextBase, comparePreset);
    setActivePreset(nextBase);
    setIsCustom(initialPreset === null);
    setVinStr(String(nextShared.vin));
    setVoutStr(String(nextBase.vout));
    setIoutStr(String(nextShared.ioutMa));
    setTaStr('25');
    setThetaJaStr(String(nextBase.thetaJa));
    if (comparePreset) setThetaJaBStr(String(comparePreset.thetaJa));
    setTjMaxStr(String(nextBase.tjMax));
    setDropoutStr(String(nextBase.dropoutMv));
    setIqStr(String(nextBase.iqUa));
  }, [initialPreset?.opn, comparePreset?.opn]);

  const selectedOpn = activePreset.opn;

  const applyPreset = (
    p: LdoPreset,
    source: 'preset' | 'reset' | 'url' = 'preset',
    custom = false,
  ) => {
    setActivePreset(p);
    setIsCustom(custom);
    if (comparePreset) {
      const nextShared = computeSharedLdoDefaults(p, comparePreset);
      setVinStr(String(nextShared.vin));
      setIoutStr(String(nextShared.ioutMa));
      setThetaJaBStr(String(comparePreset.thetaJa));
    } else {
      setVinStr(String(defaultVinFor(p)));
      setIoutStr(String(defaultIoutFor(p)));
    }
    setVoutStr(String(p.vout));
    setTaStr('25');
    setThetaJaStr(String(p.thetaJa));
    setTjMaxStr(String(p.tjMax));
    setDropoutStr(String(p.dropoutMv));
    setIqStr(String(p.iqUa));
    if (source !== 'url') {
      trackEvent(source === 'reset' ? 'calculator_reset' : 'calculator_preset_select', {
        calculator: CALC_ID,
        opn: p.opn,
      });
    }
  };

  // Shareable URL state (standalone tool only). Reads window.location directly
  // so static export does not require a Suspense boundary for useSearchParams.
  useEffect(() => {
    if (isCompact || typeof window === 'undefined') return;
    const qs = new URLSearchParams(window.location.search);
    if (qs.toString() === '') return;
    const opnParam = qs.get('opn');
    if (opnParam) {
      const match = presets.find((p) => p.opn.toLowerCase() === opnParam.toLowerCase());
      if (match) applyPreset(match, 'url', false);
    }
    const num = (key: string, set: (v: string) => void) => {
      const raw = qs.get(key);
      if (raw !== null && raw.trim() !== '' && Number.isFinite(Number(raw))) set(raw);
    };
    num('vin', setVinStr);
    num('vout', setVoutStr);
    num('iout', setIoutStr);
    num('ta', setTaStr);
    num('tja', setThetaJaStr);
    num('tjmax', setTjMaxStr);
    num('vdo', setDropoutStr);
    num('iq', setIqStr);
    trackEvent('calculator_url_state_load', { calculator: CALC_ID, opn: opnParam ?? undefined });
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const results = useMemo(() => {
    const vin = Math.max(0, parseFinite(vinStr, 5.0));
    const vout = Math.max(0, parseFinite(voutStr, 3.3));
    const ioutMa = Math.max(0, parseFinite(ioutStr, 150));
    const ta = parseFinite(taStr, 25);
    const thetaJa = Math.max(1, parseFinite(thetaJaStr, activePreset.thetaJa));
    const tjMax = Math.max(50, parseFinite(tjMaxStr, activePreset.tjMax));
    const dropoutMv = Math.max(0, parseFinite(dropoutStr, activePreset.dropoutMv));
    const iqUa = Math.max(0, parseFinite(iqStr, activePreset.iqUa));

    return computeLdoMetrics(
      activePreset,
      { vin, vout, ioutMa, ta, thetaJa, tjMax, dropoutMv, iqUa },
      !isCustom,
    );
  }, [vinStr, voutStr, ioutStr, taStr, thetaJaStr, tjMaxStr, dropoutStr, iqStr, activePreset, isCustom]);

  const compareResults = useMemo(() => {
    if (!comparePreset) return null;
    const vin = Math.max(0, parseFinite(vinStr, 5.0));
    const vout = Math.max(0, parseFinite(voutStr, comparePreset.vout));
    const ioutMa = Math.max(0, parseFinite(ioutStr, 150));
    const ta = parseFinite(taStr, 25);
    const thetaJaB = Math.max(1, parseFinite(thetaJaBStr, comparePreset.thetaJa));

    return computeLdoMetrics(
      comparePreset,
      {
        vin,
        vout,
        ioutMa,
        ta,
        thetaJa: thetaJaB,
        tjMax: comparePreset.tjMax,
        dropoutMv: comparePreset.dropoutMv,
        iqUa: comparePreset.iqUa,
      },
      true,
    );
  }, [comparePreset, vinStr, voutStr, ioutStr, taStr, thetaJaBStr]);

  const copySimulationLink = async () => {
    if (typeof window === 'undefined') return;
    const qs = new URLSearchParams();
    if (!isCustom) qs.set('opn', selectedOpn);
    qs.set('vin', vinStr);
    qs.set('vout', voutStr);
    qs.set('iout', ioutStr);
    qs.set('ta', taStr);
    qs.set('tja', thetaJaStr);
    qs.set('tjmax', tjMaxStr);
    qs.set('vdo', dropoutStr);
    qs.set('iq', iqStr);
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
      status: results.status,
      copied: ok,
    });
  };

  if (comparePreset && compareResults) {
    const tjDiff = compareResults.tj - results.tj;
    const absDiff = Math.abs(tjDiff);
    const coolerOpn = absDiff < 0.1 ? null : tjDiff < 0 ? comparePreset.opn : activePreset.opn;
    const warmerOpn = absDiff < 0.1 ? null : tjDiff < 0 ? activePreset.opn : comparePreset.opn;
    const pdDiffMw = Math.abs(compareResults.pdTotalMw - results.pdTotalMw);

    const renderCompareCard = (
      side: 'Part A' | 'Part B',
      preset: LdoPreset,
      m: LdoMetrics,
      isCooler: boolean,
      accentBorder: string,
    ) => (
      <div className={`rounded-lg border-2 ${accentBorder} bg-white p-4 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              {side}
              {preset.packageCode ? ` · ${preset.packageCode}` : ''}
            </div>
            <div className="font-mono text-sm font-bold text-slate-950">{preset.opn}</div>
          </div>
          <div className="flex items-center gap-1.5">
            {isCooler && (
              <span className="rounded bg-sky-700 px-2 py-0.5 font-mono text-xs font-bold text-white">
                COOLER
              </span>
            )}
            <StatusBadge status={m.status} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="font-semibold text-slate-600">Power Diss. Pd</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-950">
              {m.pdTotalMw.toFixed(1)} mW
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="font-semibold text-slate-600">Self-Heating ΔT</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-950">
              +{m.deltaT.toFixed(1)} °C
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="font-semibold text-slate-600">Est. Junction Tj</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-950">
              {m.tj.toFixed(1)} °C
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="font-semibold text-slate-600">Thermal Margin</div>
            <div
              className={`mt-0.5 font-mono text-base font-bold tabular-nums ${
                m.thermalMargin < 0
                  ? 'text-rose-700'
                  : m.thermalMargin < 15
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              {m.thermalMargin.toFixed(1)} °C
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="font-semibold text-slate-600">Dropout Headroom</div>
            <div
              className={`mt-0.5 font-mono text-base font-bold tabular-nums ${
                m.dropoutOk ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {m.dropoutHeadroomMv >= 0 ? '+' : ''}
              {m.dropoutHeadroomMv.toFixed(0)} mV
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <div className="font-semibold text-slate-600">Max Iout @ Ta</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-950">
              {m.effectiveMaxIoutMa.toFixed(0)} mA
            </div>
            <div className="text-xs font-mono text-slate-600">
              {m.governingLimit === 'datasheet' ? 'Rated Iout cap' : 'Thermal Tj cap'}
            </div>
          </div>
        </div>

        <StackedThermalGauge metrics={m} />

        <div className="text-xs font-mono text-slate-600">
          θJA {m.thetaJa}°C/W · Tj,max {m.tjMax}°C · Vdo {m.dropoutMv} mV · Iq {m.iqUa} µA · Iout,max{' '}
          {preset.ioutMaxMa} mA · Vin {preset.vinMin}–{preset.vinMax} V
        </div>

        {m.violations.length > 0 && (
          <ul className="space-y-1 rounded border border-rose-200 bg-rose-50/70 p-2.5 text-xs text-rose-950">
            {m.violations.map((v) => (
              <li key={v.code}>
                <strong className="font-semibold">
                  [{v.severity === 'DANGER' ? 'Critical' : 'Caution'}] {v.title}:
                </strong>{' '}
                {v.detail}
              </li>
            ))}
          </ul>
        )}
      </div>
    );

    return (
      <div className="rounded-lg border border-slate-300 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-3 text-white">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h3 className="text-sm font-bold tracking-tight">
              Dual-Part LDO Thermal Delta Simulator ({activePreset.opn} vs {comparePreset.opn})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => applyPreset(activePreset, 'reset', false)}
            className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer print:hidden"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            <CalcNumberField label="Shared Vin (V)" value={vinStr} onChange={setVinStr} step="0.1" min="0" />
            <CalcNumberField label="Shared Vout (V)" value={voutStr} onChange={setVoutStr} step="0.1" min="0" />
            <CalcNumberField label="Shared Iout (mA)" value={ioutStr} onChange={setIoutStr} step="10" min="0" />
            <CalcNumberField label="Ambient Ta (°C)" value={taStr} onChange={setTaStr} step="5" />
            <CalcNumberField label={`${activePreset.opn} θJA`} value={thetaJaStr} onChange={setThetaJaStr} step="5" min="1" hint="°C/W" />
            <CalcNumberField label={`${comparePreset.opn} θJA`} value={thetaJaBStr} onChange={setThetaJaBStr} step="5" min="1" hint="°C/W" />
          </div>

          <div className="rounded-md border border-sky-300 bg-sky-50 p-3.5 flex items-start gap-3 text-sky-950">
            <Thermometer className="h-5 w-5 shrink-0 text-sky-700 mt-0.5" aria-hidden="true" />
            <div className="text-xs leading-relaxed">
              {coolerOpn && warmerOpn ? (
                <>
                  <p className="text-sm font-bold">
                    {coolerOpn} runs {absDiff.toFixed(1)} °C cooler than {warmerOpn}
                  </p>
                  <p className="mt-0.5">
                    At Vin = {results.vin.toFixed(2)} V, Vout = {results.vout.toFixed(2)} V, Iout ={' '}
                    {results.ioutMa.toFixed(0)} mA, Ta = {results.ta.toFixed(0)}°C: {activePreset.opn} est. Tj ={' '}
                    <strong className="font-mono">{results.tj.toFixed(1)}°C</strong> vs {comparePreset.opn} est. Tj ={' '}
                    <strong className="font-mono">{compareResults.tj.toFixed(1)}°C</strong> (ΔPd ={' '}
                    {pdDiffMw.toFixed(1)} mW, thermal margin delta ={' '}
                    {(compareResults.thermalMargin - results.thermalMargin >= 0 ? '+' : '') +
                      (compareResults.thermalMargin - results.thermalMargin).toFixed(1)}
                    °C for {comparePreset.opn}).
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-bold">Equal Estimated Junction Temperature (ΔTj &lt; 0.1 °C)</p>
                  <p className="mt-0.5">
                    Both {activePreset.opn} and {comparePreset.opn} settle near{' '}
                    <strong className="font-mono">{results.tj.toFixed(1)}°C</strong> at {results.ioutMa.toFixed(0)} mA.
                    Compare dropout headroom and datasheet rated current limits below.
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {renderCompareCard(
              'Part A',
              activePreset,
              results,
              coolerOpn === activePreset.opn,
              'border-slate-300',
            )}
            {renderCompareCard(
              'Part B',
              comparePreset,
              compareResults,
              coolerOpn === comparePreset.opn,
              'border-sky-300',
            )}
          </div>

          <ThermalDeratingCurve
            vin={results.vin}
            vout={results.vout}
            iqUa={results.iqUa}
            ta={results.ta}
            thetaJa={results.thetaJa}
            tjMax={results.tjMax}
            ioutMa={results.ioutMa}
            tj={results.tj}
            ratedMa={results.ioutRatedLimit}
            thermalLimitMa={results.thermalMaxIoutMa}
            status={results.status}
            opnLabel={activePreset.opn}
            compareSeries={{
              opn: comparePreset.opn,
              iqUa: compareResults.iqUa,
              thetaJa: compareResults.thetaJa,
              tjMax: compareResults.tjMax,
              tj: compareResults.tj,
              ratedMa: compareResults.ioutRatedLimit,
              status: compareResults.status,
            }}
          />

          <p className="text-xs text-slate-600 leading-relaxed">
            Engineering estimate only — side-by-side thermal comparisons are review candidates, not a guarantee of
            equivalence. Datasheet θJA values may reflect different JEDEC test boards; verify on your actual PCB copper
            and qualify independently for safety-critical designs.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-slate-300 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <Thermometer className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h3 className="text-sm font-bold tracking-tight">
            Interactive LDO Thermal &amp; Junction Temperature (Tj) Calculator
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-slate-100">{selectedOpn}</span>
          {!isCompact && (
            <button
              type="button"
              onClick={copySimulationLink}
              className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-900/60 px-2 py-1 text-xs font-medium text-emerald-100 hover:bg-emerald-800 cursor-pointer print:hidden"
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
          describe={(p) => `${p.vout} V · ${p.ioutMaxMa} mA · θJA ${p.thetaJa}`}
          onSelect={(p) => applyPreset(p, 'preset', false)}
          accent="border-slate-900 bg-slate-900"
        />
      )}

      <div className="p-4 sm:p-5 space-y-5">
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-3"
          onBlur={(e) => {
            if (e.target instanceof HTMLInputElement) {
              trackEvent('calculator_interact', {
                calculator: CALC_ID,
                opn: selectedOpn,
                status: results.status,
              });
            }
          }}
        >
          <CalcNumberField
            label="Input Voltage Vin (V)"
            value={vinStr}
            onChange={setVinStr}
            step="0.1"
            hint={isCustom ? undefined : `rated ${activePreset.vinMin}–${activePreset.vinMax} V`}
          />
          <CalcNumberField label="Output Voltage Vout (V)" value={voutStr} onChange={setVoutStr} step="0.1" />
          <CalcNumberField
            label="Load Current Iout (mA)"
            value={ioutStr}
            onChange={setIoutStr}
            step="10"
            min="0"
            hint={isCustom ? undefined : `rated ≤ ${activePreset.ioutMaxMa} mA`}
          />
          <CalcNumberField label="Ambient Temp Ta (°C)" value={taStr} onChange={setTaStr} step="5" />
          <CalcNumberField label="Thermal Res. θJA (°C/W)" value={thetaJaStr} onChange={setThetaJaStr} step="5" min="1" />
          <CalcNumberField label="Max Junction Tj,max (°C)" value={tjMaxStr} onChange={setTjMaxStr} step="5" />
          <CalcNumberField label="Dropout Vdo (mV)" value={dropoutStr} onChange={setDropoutStr} step="10" min="0" />
          <CalcNumberField label="Quiescent Iq (µA)" value={iqStr} onChange={setIqStr} step="1" min="0" />
        </div>

        <CalculatorViolationsBanner
          tone={results.status}
          title={results.statusTitle}
          detail={results.statusDetail}
          violations={results.violations}
        />

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-600">Power Dissipation Pd</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
              {results.pdTotalMw.toFixed(1)} <span className="text-xs font-normal text-slate-600">mW</span>
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-600">Est. Junction Temp Tj</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
              {results.tj.toFixed(1)} <span className="text-xs font-normal text-slate-600">°C</span>
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-600">Thermal Margin</div>
            <div
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                results.thermalMargin < 0
                  ? 'text-rose-700'
                  : results.thermalMargin < 15
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              {results.thermalMargin.toFixed(1)} <span className="text-xs font-normal">°C</span>
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-600">Dropout Headroom</div>
            <div
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                results.dropoutOk ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {results.dropoutHeadroomMv >= 0 ? '+' : ''}
              {results.dropoutHeadroomMv.toFixed(0)} <span className="text-xs font-normal">mV</span>
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 col-span-2 sm:col-span-1">
            <div className="text-xs font-semibold text-slate-600">Max Iout @ Ta</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
              {results.effectiveMaxIoutMa.toFixed(0)} <span className="text-xs font-normal text-slate-600">mA</span>
            </div>
            <div className="mt-0.5 text-xs font-mono text-slate-600">
              {results.governingLimit === 'datasheet'
                ? `Rated cap (thermal ${results.thermalMaxIoutMa.toFixed(0)} mA)`
                : isCustom
                  ? 'Thermal Tj,max cap'
                  : `Thermal cap (rated ${results.ioutRatedLimit} mA)`}
            </div>
          </div>
        </div>

        <StackedThermalGauge metrics={results} />

        <ThermalDeratingCurve
          vin={results.vin}
          vout={results.vout}
          iqUa={results.iqUa}
          ta={results.ta}
          thetaJa={results.thetaJa}
          tjMax={results.tjMax}
          ioutMa={results.ioutMa}
          tj={results.tj}
          ratedMa={results.ioutRatedLimit}
          thermalLimitMa={results.thermalMaxIoutMa}
          status={results.status}
        />

        <p className="text-xs font-mono text-slate-600">
          Equations: Pd = (Vin − Vout)·Iout + Vin·Iq · Tj = Ta + Pd·θJA · Max Iout = min(Iout,thermal, Iout,rated)
        </p>
        <p className="text-xs text-slate-600 leading-relaxed">
          Engineering estimate only — results are review candidates, not a guarantee of thermal performance. Verify
          against the manufacturer&apos;s official datasheet and bench measurements; safety-critical (medical, automotive,
          aerospace) designs require independent qualification.
        </p>
      </div>
    </div>
  );
}
