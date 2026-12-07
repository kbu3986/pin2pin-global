'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Check, Gauge, Link2, RotateCcw } from 'lucide-react';
import { trackEvent } from '@/lib/analytics';
import { copyToClipboard } from '@/lib/clipboard';
import {
  formatDecadeHz,
  formatFreqKhz,
  formatTimeNs,
  parseFinite,
} from '@/lib/calculators/calc-utils';
import {
  CUSTOM_OPAMP,
  computeComparatorMetrics,
  computeOpampMetrics,
  defaultCompFreqKhz,
  defaultVpeakFor,
  defaultVsFor,
  type OpampPreset,
  type OpampTopology,
  type OutputStageType,
} from '@/lib/calculators/opamp-gbwp';
import {
  CalcNumberField,
  CalculatorViolationsBanner,
  PresetSearchBar,
} from '@/components/calculators/CalculatorSharedUi';

export type { OpampPreset } from '@/lib/calculators/opamp-gbwp';

export interface OpampGbwpSlewCalculatorProps {
  initialPreset: OpampPreset | null;
  presets: OpampPreset[];
  /**
   * Compact (embedded) mode: hides URL-state reading and the share-link action.
   * Defaults to `true` when `presets` is empty (part-page embed), else `false`.
   */
  compact?: boolean;
}

const CALC_ID = 'opamp_gbwp';

interface BodePlotProps {
  av: number;
  noiseGain: number;
  gbwpMhz: number;
  f3dbKhz: number;
  fpbwKhz: number;
  fSigKhz: number;
  vPeak: number;
  status: 'PASS' | 'CAUTION' | 'DISTORTION';
}

function OpampBodeMagnitudePlot({
  av,
  noiseGain,
  gbwpMhz,
  f3dbKhz,
  fpbwKhz,
  fSigKhz,
  vPeak,
  status,
}: BodePlotProps) {
  const W = 660;
  const H = 268;
  const PL = 52;
  const PR = 22;
  const PT = 22;
  const PB = 40;
  const pw = W - PL - PR;
  const ph = H - PT - PB;

  const gbwpHz = Math.max(100, gbwpMhz * 1e6);
  const f3dbHz = Math.max(1, f3dbKhz * 1e3);
  const fpbwHz = Math.max(1, fpbwKhz * 1e3);
  const fSigHz = Math.max(1, fSigKhz * 1e3);

  const aclDb = 20 * Math.log10(Math.max(1e-3, av));
  const clGainDb = (fHz: number) => aclDb - 10 * Math.log10(1 + Math.pow(fHz / f3dbHz, 2));
  const olGainDb = (fHz: number) => 20 * Math.log10(gbwpHz / Math.max(1e-3, fHz));

  const rawMinExp = Math.floor(Math.log10(Math.min(fSigHz, f3dbHz, fpbwHz)) - 1);
  const rawMaxExp = Math.ceil(Math.log10(Math.max(gbwpHz * 2, fSigHz * 4, f3dbHz * 10)));
  const maxExp = Math.max(rawMaxExp, rawMinExp + 3);
  const minExp = Math.max(maxExp - 7, Math.min(rawMinExp, maxExp - 3));
  const decades: number[] = [];
  for (let e = minExp; e <= maxExp; e++) decades.push(e);

  const yMin = Math.min(-20, Math.floor((aclDb - 20) / 20) * 20);
  const yMax = Math.max(60, Math.ceil((Math.max(aclDb, 20) + 25) / 20) * 20);
  const yTicks: number[] = [];
  for (let db = yMin; db <= yMax; db += 20) yTicks.push(db);

  const sx = (fHz: number) => {
    const exp = Math.log10(Math.max(Math.pow(10, minExp), Math.min(Math.pow(10, maxExp), fHz)));
    return PL + ((exp - minExp) / (maxExp - minExp)) * pw;
  };
  const sxRaw = (fHz: number) => {
    const exp = Math.log10(Math.max(1e-6, fHz));
    return PL + ((exp - minExp) / (maxExp - minExp)) * pw;
  };
  const sy = (db: number) => PT + (1 - (Math.min(Math.max(db, yMin), yMax) - yMin) / (yMax - yMin)) * ph;
  const syRaw = (db: number) => PT + (1 - (db - yMin) / (yMax - yMin)) * ph;

  const samples = 120;
  const clPts: Array<[number, number]> = [];
  for (let i = 0; i <= samples; i++) {
    const exp = minExp + ((maxExp - minExp) * i) / samples;
    const fHz = Math.pow(10, exp);
    clPts.push([PL + (i / samples) * pw, syRaw(clGainDb(fHz))]);
  }
  const clPath = clPts.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

  const passbandPts = clPts.filter(([x]) => x <= sx(f3dbHz) + 0.5);
  const passbandFill =
    passbandPts.length > 1
      ? `${passbandPts.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} L${sx(f3dbHz).toFixed(1)},${sy(yMin).toFixed(1)} L${PL.toFixed(1)},${sy(yMin).toFixed(1)} Z`
      : '';

  const olStartF = Math.pow(10, minExp);
  const olEndF = Math.pow(10, maxExp);

  const sigGainDb = clGainDb(fSigHz);
  const sigX = sx(fSigHz);
  const sigY = sy(sigGainDb);
  const f3dbX = sx(f3dbHz);
  const f3dbY = sy(aclDb - 3);
  const fpbwX = sxRaw(fpbwHz);
  const fpbwInBounds = fpbwX >= PL && fpbwX <= PL + pw;
  const gbwpX = sxRaw(gbwpHz);
  const gbwpInBounds = gbwpX >= PL && gbwpX <= PL + pw;

  const opDotFill = status === 'DISTORTION' ? '#dc2626' : status === 'CAUTION' ? '#f59e0b' : '#dafa9c';
  const opTextFill = status === 'DISTORTION' ? '#dc2626' : status === 'CAUTION' ? '#b45309' : '#0f0f0f';
  const sigAnchor = sigX > PL + pw * 0.62 ? 'end' : 'start';
  const sigDx = sigAnchor === 'end' ? -9 : 9;

  return (
    <figure className="rounded-md border border-[#0f0f0f]/20 bg-[#f7f7f5] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0f0f0f] px-3 py-1.5 text-[11px] font-mono text-[#f7f7f5]">
        <span className="font-bold tracking-wide text-[#dafa9c]">
          CLOSED-LOOP BODE MAGNITUDE · |H(f)| vs LOG FREQUENCY
        </span>
        <span className="text-[#f7f7f5]/85">
          DC Gain <strong className="text-[#dafa9c]">{aclDb.toFixed(1)} dB</strong> · f_-3dB{' '}
          <strong className="text-[#dafa9c]">{formatFreqKhz(f3dbKhz)}</strong> · FPBW{' '}
          <strong className={fSigKhz > fpbwKhz ? 'text-rose-400' : 'text-[#dafa9c]'}>{formatFreqKhz(fpbwKhz)}</strong>
        </span>
      </div>
      <div className="p-2.5">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full"
          role="img"
          aria-label={`Closed-loop Bode magnitude plot: DC gain ${aclDb.toFixed(1)} dB, -3 dB bandwidth ${formatFreqKhz(f3dbKhz)}, full-power bandwidth ${formatFreqKhz(fpbwKhz)}, signal frequency ${formatFreqKhz(fSigKhz)} at ${sigGainDb.toFixed(1)} dB.`}
        >
          <defs>
            <clipPath id="opamp-bode-clip">
              <rect x={PL} y={PT} width={pw} height={ph} />
            </clipPath>
          </defs>

          <rect x={PL} y={PT} width={pw} height={ph} fill="#ffffff" stroke="#0f0f0f" strokeOpacity={0.14} strokeWidth={1} />

          {yTicks.map((db) => (
            <g key={`db${db}`}>
              <line
                x1={PL}
                x2={PL + pw}
                y1={sy(db)}
                y2={sy(db)}
                stroke={db === 0 ? '#0f0f0f' : '#e5e7eb'}
                strokeOpacity={db === 0 ? 0.35 : 1}
                strokeWidth={db === 0 ? 1.25 : 1}
              />
              <text x={PL - 7} y={sy(db) + 3.5} textAnchor="end" fontSize={10} fill="#0f0f0f" fillOpacity={0.75} fontFamily="monospace">
                {db}
              </text>
            </g>
          ))}

          {decades.map((e) => {
            const x = PL + ((e - minExp) / (maxExp - minExp)) * pw;
            const hz = Math.pow(10, e);
            return (
              <g key={`dec${e}`}>
                <line x1={x} x2={x} y1={PT} y2={PT + ph} stroke="#e5e7eb" strokeWidth={1} />
                <text x={x} y={PT + ph + 15} textAnchor="middle" fontSize={10} fill="#0f0f0f" fillOpacity={0.75} fontFamily="monospace">
                  {formatDecadeHz(hz)}Hz
                </text>
              </g>
            );
          })}

          <g clipPath="url(#opamp-bode-clip)">
            {fpbwX < PL + pw && (
              <rect
                x={Math.max(PL, fpbwX)}
                y={PT}
                width={Math.max(0, PL + pw - Math.max(PL, fpbwX))}
                height={ph}
                fill="#dc2626"
                opacity={0.08}
              />
            )}

            {passbandFill && <path d={passbandFill} fill="#dafa9c" opacity={0.35} />}

            <line
              x1={sxRaw(olStartF)}
              y1={syRaw(olGainDb(olStartF))}
              x2={sxRaw(olEndF)}
              y2={syRaw(olGainDb(olEndF))}
              stroke="#64748b"
              strokeWidth={1.5}
              strokeDasharray="6 4"
            />

            <path d={clPath} fill="none" stroke="#0f0f0f" strokeWidth={2.5} />

            {fpbwInBounds && (
              <line x1={fpbwX} x2={fpbwX} y1={PT} y2={PT + ph} stroke="#dc2626" strokeWidth={1.75} strokeDasharray="4 3" />
            )}

            <line x1={f3dbX} x2={f3dbX} y1={f3dbY} y2={PT + ph} stroke="#0284c7" strokeWidth={1.25} strokeDasharray="3 3" />
            <circle cx={f3dbX} cy={f3dbY} r={4} fill="#0284c7" stroke="#ffffff" strokeWidth={1.5} />

            {gbwpInBounds && (
              <circle cx={gbwpX} cy={sy(0)} r={3.5} fill="#475569" stroke="#ffffff" strokeWidth={1} />
            )}
          </g>

          {fpbwInBounds && (
            <text
              x={fpbwX > PL + pw * 0.78 ? fpbwX - 5 : fpbwX + 5}
              y={PT + 12}
              textAnchor={fpbwX > PL + pw * 0.78 ? 'end' : 'start'}
              fontSize={9.5}
              fontWeight={700}
              fill="#dc2626"
              fontFamily="monospace"
            >
              FPBW {formatFreqKhz(fpbwKhz)} ({vPeak.toFixed(1)}Vp)
            </text>
          )}

          <text
            x={f3dbX > PL + pw * 0.78 ? f3dbX - 6 : f3dbX + 6}
            y={Math.min(PT + ph - 8, Math.max(PT + 24, f3dbY - 6))}
            textAnchor={f3dbX > PL + pw * 0.78 ? 'end' : 'start'}
            fontSize={9.5}
            fontWeight={700}
            fill="#0369a1"
            fontFamily="monospace"
          >
            f_-3dB {formatFreqKhz(f3dbKhz)}
          </text>

          {gbwpInBounds && (
            <text
              x={Math.min(PL + pw - 4, gbwpX + 5)}
              y={sy(0) - 5}
              textAnchor={gbwpX > PL + pw * 0.82 ? 'end' : 'start'}
              fontSize={9}
              fontWeight={600}
              fill="#475569"
              fontFamily="monospace"
            >
              GBWP {gbwpMhz.toFixed(gbwpMhz >= 10 ? 0 : 1)} MHz
            </text>
          )}

          <g>
            <line x1={sigX} x2={sigX} y1={sigY} y2={PT + ph} stroke={opTextFill} strokeWidth={1.25} strokeDasharray="2 2" />
            <circle cx={sigX} cy={sigY} r={6} fill={opDotFill} stroke="#0f0f0f" strokeWidth={2} />
            <text
              x={sigX + sigDx}
              y={Math.min(PT + ph - 8, Math.max(PT + 26, sigY + 15))}
              textAnchor={sigAnchor}
              fontSize={10}
              fontWeight={700}
              fill={opTextFill}
              fontFamily="monospace"
            >
              f_sig {formatFreqKhz(fSigKhz)} ({sigGainDb.toFixed(1)} dB)
            </text>
          </g>

          <line x1={PL} x2={PL} y1={PT} y2={PT + ph} stroke="#0f0f0f" strokeWidth={1.25} />
          <line x1={PL} x2={PL + pw} y1={PT + ph} y2={PT + ph} stroke="#0f0f0f" strokeWidth={1.25} />
          <text x={PL + pw / 2} y={H - 5} textAnchor="middle" fontSize={10.5} fill="#0f0f0f" fontWeight={700} fontFamily="monospace">
            Frequency (Log Scale, Hz) · NG = {noiseGain.toFixed(1)} V/V
          </text>
          <text
            x={13}
            y={PT + ph / 2}
            textAnchor="middle"
            fontSize={10.5}
            fill="#0f0f0f"
            fontWeight={700}
            fontFamily="monospace"
            transform={`rotate(-90 13 ${PT + ph / 2})`}
          >
            Magnitude Gain (dB)
          </text>
        </svg>
        <figcaption className="px-1 pt-1.5 text-xs text-slate-600">
          Single-pole dominant approximation |H(f)| = |Av| / √(1 + (f / f_-3dB)²). Red shaded region above FPBW indicates
          large-signal slew-rate distortion at Vpeak = {vPeak.toFixed(2)} V — verify phase margin and capacitive load stability in the official datasheet.
        </figcaption>
      </div>
    </figure>
  );
}

export function OpampGbwpSlewCalculator({
  initialPreset,
  presets,
  compact,
}: OpampGbwpSlewCalculatorProps) {
  const isCompact = compact ?? presets.length === 0;
  const base: OpampPreset = initialPreset ?? CUSTOM_OPAMP;
  const initVs = defaultVsFor(base);

  const [activePreset, setActivePreset] = useState<OpampPreset>(base);
  const [isCustom, setIsCustom] = useState<boolean>(initialPreset === null);
  const [deviceKind, setDeviceKind] = useState<'opamp' | 'comparator'>(base.deviceKind);

  const [opampTopology, setOpampTopology] = useState<OpampTopology>('non-inverting');
  const [aclStr, setAclStr] = useState<string>('10');
  const [fSigStr, setFSigStr] = useState<string>('20');
  const [vsStr, setVsStr] = useState<string>(String(initVs));
  const [vPeakStr, setVPeakStr] = useState<string>(String(defaultVpeakFor(base, initVs)));
  const [gbwpStr, setGbwpStr] = useState<string>(String(base.gbwpMhz ?? 1.0));
  const [srStr, setSrStr] = useState<string>(String(base.slewRateVus ?? 0.5));
  const [railToRailOut, setRailToRailOut] = useState<boolean>(Boolean(base.railToRailOut));

  const [tpdStr, setTpdStr] = useState<string>(String(base.propDelayNs ?? 300));
  const [compFreqStr, setCompFreqStr] = useState<string>(String(defaultCompFreqKhz(base.propDelayNs)));
  const [outputStage, setOutputStage] = useState<OutputStageType>(
    base.outputType ?? (base.deviceKind === 'comparator' ? 'open-collector' : 'push-pull'),
  );
  const [vpuStr, setVpuStr] = useState<string>(String(Math.min(3.3, base.vsMax)));
  const [rpuStr, setRpuStr] = useState<string>('4.7');
  const [cloadStr, setCloadStr] = useState<string>('20');
  const [volStr, setVolStr] = useState<string>('0.2');

  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyPreset = (
    p: OpampPreset,
    source: 'preset' | 'reset' | 'url' = 'preset',
    custom = false,
  ) => {
    const nextVs = defaultVsFor(p);
    setActivePreset(p);
    setIsCustom(custom);
    setDeviceKind(p.deviceKind);
    setVsStr(String(nextVs));

    if (p.deviceKind === 'comparator') {
      setTpdStr(String(p.propDelayNs ?? 300));
      setCompFreqStr(String(defaultCompFreqKhz(p.propDelayNs)));
      setOutputStage(p.outputType ?? 'open-collector');
      setVpuStr(String(Math.min(3.3, p.vsMax)));
      setRpuStr('4.7');
      setCloadStr('20');
      setVolStr('0.2');
    } else {
      setOpampTopology('non-inverting');
      setAclStr('10');
      setFSigStr('20');
      setVPeakStr(String(defaultVpeakFor(p, nextVs)));
      setGbwpStr(String(p.gbwpMhz ?? 1.0));
      setSrStr(String(p.slewRateVus ?? 0.5));
      setRailToRailOut(Boolean(p.railToRailOut));
    }

    if (source !== 'url') {
      trackEvent(source === 'reset' ? 'calculator_reset' : 'calculator_preset_select', {
        calculator: CALC_ID,
        opn: p.opn,
        device_kind: p.deviceKind,
      });
    }
  };

  useEffect(() => {
    const nextBase = initialPreset ?? CUSTOM_OPAMP;
    applyPreset(nextBase, 'url', initialPreset === null);
  }, [initialPreset?.opn]);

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
    if (topo === 'inverting' || topo === 'non-inverting') setOpampTopology(topo);
    const out = qs.get('out');
    if (out === 'push-pull' || out === 'open-collector' || out === 'open-drain') setOutputStage(out);
    const num = (key: string, set: (v: string) => void) => {
      const raw = qs.get(key);
      if (raw !== null && raw.trim() !== '' && Number.isFinite(Number(raw))) set(raw);
    };
    num('av', setAclStr);
    num('fsig', setFSigStr);
    num('vs', setVsStr);
    num('vp', setVPeakStr);
    num('gbwp', setGbwpStr);
    num('sr', setSrStr);
    num('tpd', setTpdStr);
    num('fin', setCompFreqStr);
    num('vpu', setVpuStr);
    num('rpu', setRpuStr);
    num('cload', setCloadStr);
    num('vol', setVolStr);
    trackEvent('calculator_url_state_load', { calculator: CALC_ID, opn: opnParam ?? undefined });
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const selectedOpn = activePreset.opn;

  const opampResults = useMemo(
    () =>
      computeOpampMetrics(
        activePreset,
        {
          topology: opampTopology,
          acl: parseFinite(aclStr, 10),
          fSigKhz: parseFinite(fSigStr, 20),
          vs: parseFinite(vsStr, 5.0),
          vPeak: parseFinite(vPeakStr, 1.0),
          gbwpMhz: parseFinite(gbwpStr, 1.0),
          srVus: parseFinite(srStr, 0.5),
          railToRailOut,
        },
        !isCustom,
      ),
    [opampTopology, aclStr, fSigStr, vsStr, vPeakStr, gbwpStr, srStr, railToRailOut, isCustom, activePreset],
  );

  const compResults = useMemo(
    () =>
      computeComparatorMetrics(
        activePreset,
        {
          tpdNs: parseFinite(tpdStr, activePreset.propDelayNs ?? 300),
          fInKhz: parseFinite(compFreqStr, 100),
          vs: parseFinite(vsStr, 5.0),
          cloadPf: parseFinite(cloadStr, 20),
          outputStage,
          vpu: parseFinite(vpuStr, 3.3),
          rpuKohm: parseFinite(rpuStr, 4.7),
          vol: parseFinite(volStr, 0.2),
        },
        !isCustom,
      ),
    [tpdStr, compFreqStr, vsStr, cloadStr, outputStage, vpuStr, rpuStr, volStr, isCustom, activePreset],
  );

  const activeStatus = deviceKind === 'comparator' ? compResults.status : opampResults.status;
  const activeBannerTone =
    activeStatus === 'DISTORTION' ? 'DANGER' : activeStatus === 'CAUTION' ? 'CAUTION' : 'SAFE';
  const activeStatusTitle =
    deviceKind === 'comparator' ? compResults.statusTitle : opampResults.statusTitle;
  const activeStatusDetail =
    deviceKind === 'comparator' ? compResults.statusDetail : opampResults.statusDetail;
  const activeViolations =
    deviceKind === 'comparator' ? compResults.violations : opampResults.violations;

  const copySimulationLink = async () => {
    if (typeof window === 'undefined') return;
    const qs = new URLSearchParams();
    if (!isCustom) qs.set('opn', selectedOpn);
    qs.set('vs', vsStr);
    if (deviceKind === 'comparator') {
      qs.set('tpd', tpdStr);
      qs.set('fin', compFreqStr);
      qs.set('out', outputStage);
      qs.set('cload', cloadStr);
      if (outputStage !== 'push-pull') {
        qs.set('vpu', vpuStr);
        qs.set('rpu', rpuStr);
        qs.set('vol', volStr);
      }
    } else {
      qs.set('topo', opampTopology);
      qs.set('av', aclStr);
      qs.set('fsig', fSigStr);
      qs.set('vp', vPeakStr);
      qs.set('gbwp', gbwpStr);
      qs.set('sr', srStr);
    }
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
      device_kind: deviceKind,
      status: activeStatus,
      copied: ok,
    });
  };

  return (
    <div className="rounded-lg border border-slate-300 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          {deviceKind === 'comparator' ? (
            <Gauge className="h-4 w-4 text-violet-300" aria-hidden="true" />
          ) : (
            <Activity className="h-4 w-4 text-sky-400" aria-hidden="true" />
          )}
          <h3 className="text-sm font-bold tracking-tight">
            {deviceKind === 'comparator'
              ? 'Interactive Comparator Timing & Pull-Up Output Stage Calculator'
              : 'Interactive Op-Amp GBWP, Noise Gain & Slew Rate Checker'}
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${
              deviceKind === 'comparator'
                ? 'bg-violet-900/80 text-violet-100 border border-violet-600'
                : 'bg-slate-800 text-sky-200'
            }`}
          >
            {selectedOpn} · {deviceKind === 'comparator' ? 'Comparator Mode' : 'Op-Amp Mode'}
          </span>
          {!isCompact && (
            <button
              type="button"
              onClick={copySimulationLink}
              className="inline-flex items-center gap-1 rounded border border-sky-700 bg-sky-900/60 px-2 py-1 text-xs font-medium text-sky-100 hover:bg-sky-800 cursor-pointer print:hidden"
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
            p.deviceKind === 'comparator'
              ? `Comparator · t_pd ${p.propDelayNs ?? '?'} ns · ${p.outputType ?? 'open-collector'}`
              : `Op-Amp · ${p.gbwpMhz ?? '?'} MHz · ${p.slewRateVus ?? '?'} V/µs${p.railToRailOut ? ' · RRO' : ''}`
          }
          onSelect={(p) => applyPreset(p, 'preset', false)}
        />
      )}

      <div className="p-4 sm:p-5 space-y-5">
        {deviceKind === 'comparator' ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700 mr-1">Output Stage:</span>
              {(['open-collector', 'open-drain', 'push-pull'] as const).map((stage) => (
                <button
                  key={stage}
                  type="button"
                  onClick={() => {
                    setOutputStage(stage);
                    trackEvent('calculator_interact', {
                      calculator: CALC_ID,
                      opn: selectedOpn,
                      device_kind: 'comparator',
                      output_stage: stage,
                    });
                  }}
                  className={`rounded-md border px-3 py-1 text-xs font-mono font-bold uppercase cursor-pointer transition-colors ${
                    outputStage === stage
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {stage}
                </button>
              ))}
              <span className="ml-auto text-xs text-slate-600">
                Auto-switched: comparators are open-loop switching devices (t_pd &amp; output pull-up govern speed).
              </span>
            </div>

            <div
              className="grid grid-cols-2 sm:grid-cols-4 gap-3"
              onBlur={(e) => {
                if (e.target instanceof HTMLInputElement) {
                  trackEvent('calculator_interact', {
                    calculator: CALC_ID,
                    opn: selectedOpn,
                    device_kind: 'comparator',
                    status: compResults.status,
                  });
                }
              }}
            >
              <CalcNumberField label="Prop. Delay t_pd (ns)" value={tpdStr} onChange={setTpdStr} step="10" min="1" hint="datasheet typ" />
              <CalcNumberField label="Input Signal f_in (kHz)" value={compFreqStr} onChange={setCompFreqStr} step="10" min="0.01" />
              <CalcNumberField
                label="Supply Span Vs (V)"
                value={vsStr}
                onChange={setVsStr}
                step="0.5"
                min="0.5"
                hint={isCustom ? undefined : `rated ${activePreset.vsMin ?? 2}–${activePreset.vsMax} V`}
              />
              <CalcNumberField label="Load Cap C_load (pF)" value={cloadStr} onChange={setCloadStr} step="5" min="1" hint="pin + trace + probe" />

              {compResults.isOpenCollector && (
                <>
                  <CalcNumberField
                    label="Pull-Up Voltage Vpu (V)"
                    value={vpuStr}
                    onChange={setVpuStr}
                    step="0.1"
                    min="0.5"
                    hint={isCustom ? undefined : `≤ ${activePreset.vsMax} V`}
                  />
                  <CalcNumberField label="Pull-Up Resistor R_pu (kΩ)" value={rpuStr} onChange={setRpuStr} step="0.5" min="0.1" />
                  <CalcNumberField label="Output Low Vol (V)" value={volStr} onChange={setVolStr} step="0.05" min="0" hint="typ 0.15–0.4 V" />
                </>
              )}
            </div>

            <CalculatorViolationsBanner
              tone={activeBannerTone}
              title={activeStatusTitle}
              detail={activeStatusDetail}
              violations={activeViolations}
            />

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-600">Propagation Delay t_pd</div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
                  {formatTimeNs(compResults.tpdNs)}
                </div>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-600">Max Toggle f_max (1/4·t_pd)</div>
                <div
                  className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                    compResults.fInKhz > compResults.fMaxKhz ? 'text-rose-700' : 'text-slate-950'
                  }`}
                >
                  {formatFreqKhz(compResults.fMaxKhz)}
                </div>
                <div className="mt-0.5 text-xs font-mono text-slate-600">
                  {compResults.timingMargin.toFixed(1)}× vs f_in
                </div>
              </div>

              {compResults.isOpenCollector ? (
                <>
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="text-xs font-semibold text-slate-600">Pull-Up Rise Time t_r</div>
                    <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
                      {formatTimeNs(compResults.trNs)}
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-slate-600">
                      combined f_eff ≈ {formatFreqKhz(compResults.fEffKhz)}
                    </div>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="text-xs font-semibold text-slate-600">Output Sink Current I_sink</div>
                    <div
                      className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                        compResults.iSinkMa > 10
                          ? 'text-rose-700'
                          : compResults.iSinkMa > 4
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {compResults.iSinkMa.toFixed(2)} <span className="text-xs font-normal">mA</span>
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-slate-600">
                      Rec. R_pu:{' '}
                      {compResults.rpuWindowValid
                        ? `${compResults.rpuMinKohm.toFixed(1)}–${compResults.rpuMaxKohm.toFixed(1)} kΩ`
                        : `≥ ${compResults.rpuMinKohm.toFixed(1)} kΩ (speed-limited)`}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="text-xs font-semibold text-slate-600">Output Stage</div>
                    <div className="mt-1 font-mono text-lg font-bold text-emerald-700">Push-Pull</div>
                    <div className="mt-0.5 text-xs font-mono text-slate-600">No external R_pu needed</div>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="text-xs font-semibold text-slate-600">Timing Margin</div>
                    <div
                      className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                        compResults.timingMargin < 1
                          ? 'text-rose-700'
                          : compResults.timingMargin < 2
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {compResults.timingMargin.toFixed(2)}×
                    </div>
                  </div>
                </>
              )}
            </div>

            <p className="text-xs font-mono text-slate-600">
              Comparator Equations: f_max ≈ 1 / (4·t_pd)
              {compResults.isOpenCollector
                ? ' · t_r ≈ 2.2·R_pu·C_load · I_sink = (Vpu − Vol) / R_pu'
                : ' · Active push-pull output drives both rising and falling edges'}
            </p>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700 mr-1">Topology:</span>
              {(
                [
                  { id: 'non-inverting', label: 'Non-Inverting (NG = Av)' },
                  { id: 'inverting', label: 'Inverting (NG = 1 + |Av|)' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setOpampTopology(t.id);
                    trackEvent('calculator_interact', {
                      calculator: CALC_ID,
                      opn: selectedOpn,
                      device_kind: 'opamp',
                      topology: t.id,
                    });
                  }}
                  className={`rounded-md border px-3 py-1 text-xs font-mono font-bold cursor-pointer transition-colors ${
                    opampTopology === t.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {t.label}
                </button>
              ))}
              <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={railToRailOut}
                  onChange={(e) => setRailToRailOut(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Rail-to-Rail Output (RRO)
              </label>
            </div>

            <div
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3"
              onBlur={(e) => {
                if (e.target instanceof HTMLInputElement) {
                  trackEvent('calculator_interact', {
                    calculator: CALC_ID,
                    opn: selectedOpn,
                    device_kind: 'opamp',
                    topology: opampTopology,
                    status: opampResults.status,
                  });
                }
              }}
            >
              <CalcNumberField
                label={opampTopology === 'inverting' ? 'Signal Gain |Av|' : 'Closed-Loop Av'}
                value={aclStr}
                onChange={setAclStr}
                step="1"
                min={opampTopology === 'inverting' ? '0.1' : '1'}
                hint={`NG = ${opampResults.noiseGain.toFixed(1)} V/V`}
              />
              <CalcNumberField label="Signal f_sig (kHz)" value={fSigStr} onChange={setFSigStr} step="1" min="0.01" />
              <CalcNumberField
                label="Supply Span Vs (V)"
                value={vsStr}
                onChange={setVsStr}
                step="0.5"
                min="0.5"
                hint={isCustom ? undefined : `rated ${activePreset.vsMin ?? 2.7}–${activePreset.vsMax} V`}
              />
              <CalcNumberField
                label="Output Vpeak (V)"
                value={vPeakStr}
                onChange={setVPeakStr}
                step="0.1"
                min="0.01"
                hint={`±${(opampResults.vs / 2).toFixed(1)} V rail`}
              />
              <CalcNumberField label="Op-Amp GBWP (MHz)" value={gbwpStr} onChange={setGbwpStr} step="0.1" min="0.01" />
              <CalcNumberField label="Slew Rate SR (V/µs)" value={srStr} onChange={setSrStr} step="0.1" min="0.005" />
            </div>

            <CalculatorViolationsBanner
              tone={activeBannerTone}
              title={activeStatusTitle}
              detail={activeStatusDetail}
              violations={activeViolations}
            />

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-600">Closed-Loop −3 dB BW</div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
                  {formatFreqKhz(opampResults.f3dbKhz)}
                </div>
                <div className="mt-0.5 text-xs font-mono text-slate-600">
                  NG = {opampResults.noiseGain.toFixed(1)} · {opampResults.bwRatio.toFixed(1)}× f_sig
                </div>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-600">Required Slew Rate</div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
                  {opampResults.requiredSrVus.toFixed(3)}{' '}
                  <span className="text-xs font-normal text-slate-600">V/µs</span>
                </div>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-600">Full-Power BW (FPBW)</div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-950">
                  {formatFreqKhz(opampResults.fpbwKhz)}
                </div>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-600">Slew Rate Margin</div>
                <div
                  className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                    opampResults.srRatio < 1
                      ? 'text-rose-700'
                      : opampResults.srRatio < 1.5
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {opampResults.srRatio.toFixed(2)}×
                </div>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 col-span-2 sm:col-span-1">
                <div className="text-xs font-semibold text-slate-600">Output Rail Headroom</div>
                <div
                  className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                    opampResults.headroomToRailV < 0
                      ? 'text-rose-700'
                      : opampResults.headroomToRailV < (railToRailOut ? 0.15 : 1.5)
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {opampResults.headroomToRailV >= 0 ? '+' : ''}
                  {opampResults.headroomToRailV.toFixed(2)} <span className="text-xs font-normal">V</span>
                </div>
                <div className="mt-0.5 text-xs font-mono text-slate-600">
                  {railToRailOut ? 'RRO (≥ 0.15 V)' : 'Non-RRO (≥ 1.5 V)'}
                </div>
              </div>
            </div>

            <OpampBodeMagnitudePlot
              av={opampResults.av}
              noiseGain={opampResults.noiseGain}
              gbwpMhz={opampResults.gbwpMhz}
              f3dbKhz={opampResults.f3dbKhz}
              fpbwKhz={opampResults.fpbwKhz}
              fSigKhz={opampResults.fSigKhz}
              vPeak={opampResults.vPeak}
              status={opampResults.status}
            />

            <p className="text-xs font-mono text-slate-600">
              Equations: Noise Gain NG = {opampTopology === 'inverting' ? '1 + |Av|' : 'Av'} · f_-3dB = GBWP / NG ·
              SR_req = 2π·f_sig·Vpeak · FPBW = SR / (2π·Vpeak)
            </p>
          </>
        )}

        <p className="text-xs text-slate-600 leading-relaxed">
          Engineering estimate only — results are review candidates, not a guarantee of AC stability or switching
          performance. Verify open-loop phase margin, VOH/VOL swing under load, and overdrive dispersion in the
          official datasheet; safety-critical designs require independent qualification.
        </p>
      </div>
    </div>
  );
}
