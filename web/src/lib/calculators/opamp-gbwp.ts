import { formatFreqKhz, formatTimeNs, type CalcViolation } from './calc-utils';

export interface OpampPreset {
  opn: string;
  deviceKind: 'opamp' | 'comparator';
  gbwpMhz: number | null;
  slewRateVus: number | null;
  propDelayNs: number | null;
  vsMax: number;
  vsMin?: number;
  outputType?: 'push-pull' | 'open-collector' | 'open-drain';
  railToRailOut?: boolean;
  railToRailIn?: boolean;
  ioutShortMa?: number | null;
}

export type OpampTopology = 'non-inverting' | 'inverting';
export type OutputStageType = 'push-pull' | 'open-collector' | 'open-drain';

export interface OpampInputParams {
  topology: OpampTopology;
  acl: number;
  fSigKhz: number;
  vs: number;
  vPeak: number;
  gbwpMhz: number;
  srVus: number;
  railToRailOut: boolean;
}

export interface OpampMetrics {
  av: number;
  noiseGain: number;
  fSigKhz: number;
  vs: number;
  vPeak: number;
  gbwpMhz: number;
  srVus: number;
  f3dbKhz: number;
  requiredSrVus: number;
  fpbwKhz: number;
  bwRatio: number;
  srRatio: number;
  headroomToRailV: number;
  violations: CalcViolation[];
  status: 'PASS' | 'CAUTION' | 'DISTORTION';
  statusTitle: string;
  statusDetail: string;
}

export interface ComparatorInputParams {
  tpdNs: number;
  fInKhz: number;
  vs: number;
  cloadPf: number;
  outputStage: OutputStageType;
  vpu: number;
  rpuKohm: number;
  vol: number;
}

export interface ComparatorMetrics {
  tpdNs: number;
  fInKhz: number;
  vs: number;
  cloadPf: number;
  isOpenCollector: boolean;
  vpu: number;
  rpuKohm: number;
  vol: number;
  fMaxKhz: number;
  fEffKhz: number;
  trNs: number;
  iSinkMa: number;
  timingMargin: number;
  rpuMinKohm: number;
  rpuMaxKohm: number;
  rpuWindowValid: boolean;
  violations: CalcViolation[];
  status: 'PASS' | 'CAUTION' | 'DISTORTION';
  statusTitle: string;
  statusDetail: string;
}

export const CUSTOM_OPAMP: OpampPreset = {
  opn: 'Custom Op-Amp',
  deviceKind: 'opamp',
  gbwpMhz: 1.0,
  slewRateVus: 0.5,
  propDelayNs: null,
  vsMax: 16,
  vsMin: 3.0,
  outputType: 'push-pull',
  railToRailOut: false,
  railToRailIn: false,
};

export function defaultVsFor(p: OpampPreset): number {
  const minV = p.vsMin ?? 2.7;
  if (p.vsMax >= 12) return 12;
  if (p.vsMax >= 5) return 5;
  return Number(Math.max(minV, Math.min(3.3, p.vsMax)).toFixed(1));
}

export function defaultVpeakFor(p: OpampPreset, vs: number): number {
  const headroom = p.railToRailOut ? 0.5 : 1.7;
  const safeMax = Math.max(0.2, vs / 2 - headroom);
  return Number(Math.min(1.0, safeMax).toFixed(2));
}

export function defaultCompFreqKhz(propDelayNs: number | null): number {
  const tpd = Math.max(5, propDelayNs ?? 300);
  const fMax = 1e6 / (4 * tpd);
  return Math.max(1, Math.min(5000, Math.round(fMax * 0.25)));
}

export function computeOpampMetrics(
  preset: OpampPreset,
  params: OpampInputParams,
  checkBounds: boolean,
): OpampMetrics {
  const { topology, railToRailOut } = params;
  const minGain = topology === 'inverting' ? 0.1 : 1;
  const av = Math.max(minGain, params.acl);
  const noiseGain = topology === 'inverting' ? 1 + av : av;
  const fSigKhz = Math.max(0.01, params.fSigKhz);
  const vs = Math.max(0.5, params.vs);
  const vPeak = Math.max(0.01, params.vPeak);
  const gbwpMhz = Math.max(0.01, params.gbwpMhz);
  const srVus = Math.max(0.005, params.srVus);

  // Closed-loop -3 dB bandwidth governed by Noise Gain (NG = 1 + |Av| for inverting, Av for non-inverting)
  const f3dbKhz = (gbwpMhz * 1000) / noiseGain;
  // Required slew rate (V/µs) = 2π · f_sig · Vpeak
  const requiredSrVus = (2 * Math.PI * fSigKhz * vPeak) / 1000;
  // Full-power bandwidth (kHz) = SR / (2π · Vpeak)
  const fpbwKhz = (srVus * 1000) / (2 * Math.PI * vPeak);

  const bwRatio = f3dbKhz / fSigKhz;
  const srRatio = srVus / requiredSrVus;

  const halfVs = vs / 2;
  const headroomToRailV = halfVs - vPeak;
  const rroRequiredHeadroomV = railToRailOut ? 0.15 : 1.5;

  const overVsMax = checkBounds && vs > preset.vsMax;
  const underVsMin = checkBounds && preset.vsMin !== undefined && vs < preset.vsMin;
  const clipsSupply = vPeak > halfVs || (checkBounds && vPeak > preset.vsMax / 2);
  const tightRailHeadroom = !clipsSupply && headroomToRailV < rroRequiredHeadroomV;

  const violations: CalcViolation[] = [];

  if (overVsMax) {
    violations.push({
      severity: 'DANGER',
      code: 'VS_OVER_MAX',
      title: 'Supply Span Vs Exceeds Rated Vs,max',
      detail: `Supply Vs (${vs.toFixed(1)} V) exceeds rated operating maximum (${preset.vsMax} V) for ${preset.opn}.`,
    });
  }
  if (clipsSupply) {
    violations.push({
      severity: 'DANGER',
      code: 'RAIL_CLIP',
      title: 'Output Amplitude Exceeds Supply Rails (Hard Clipping)',
      detail: `Symmetric sine swing 2·Vpeak (${(2 * vPeak).toFixed(2)} Vpp) exceeds total supply span Vs (${vs.toFixed(1)} V, ±${halfVs.toFixed(2)} V from mid-rail). Reduce Vpeak or increase Vs.`,
    });
  }
  if (srVus < requiredSrVus) {
    violations.push({
      severity: 'DANGER',
      code: 'SLEW_LIMIT',
      title: 'Slew-Rate Limiting (Triangle-Wave Distortion)',
      detail: `Required slew rate (${requiredSrVus.toFixed(3)} V/µs) exceeds amplifier SR (${srVus.toFixed(3)} V/µs). Output sine wave distorts above FPBW = ${formatFreqKhz(fpbwKhz)}.`,
    });
  }
  if (fSigKhz > f3dbKhz) {
    violations.push({
      severity: 'DANGER',
      code: 'BW_EXCEEDED',
      title: 'Signal Exceeds Closed-Loop −3 dB Bandwidth',
      detail: `At ${topology} |Av| = ${av} (Noise Gain NG = ${noiseGain.toFixed(1)}), −3 dB cutoff is ${formatFreqKhz(f3dbKhz)}, below f_sig = ${formatFreqKhz(fSigKhz)}.`,
    });
  }
  if (underVsMin && preset.vsMin !== undefined) {
    violations.push({
      severity: 'CAUTION',
      code: 'VS_UNDER_MIN',
      title: 'Supply Span Vs Below Rated Vs,min',
      detail: `Supply Vs (${vs.toFixed(1)} V) is below rated minimum (${preset.vsMin} V) for ${preset.opn}.`,
    });
  }
  if (tightRailHeadroom) {
    violations.push({
      severity: 'CAUTION',
      code: 'OUTPUT_HEADROOM',
      title: railToRailOut
        ? 'Tight Rail-to-Rail Output Swing Margin'
        : 'Non-RRO Output Headroom Warning (< 1.5 V to Rail)',
      detail: railToRailOut
        ? `Vpeak (${vPeak.toFixed(2)} V) leaves only ${headroomToRailV.toFixed(2)} V to each rail (±${halfVs.toFixed(2)} V from mid-rail). Verify datasheet VOH/VOL under your load resistance.`
        : `${preset.opn} is not rail-to-rail output (RRO). At Vs = ${vs.toFixed(1)} V (±${halfVs.toFixed(2)} V from mid-rail), Vpeak = ${vPeak.toFixed(2)} V leaves only ${headroomToRailV.toFixed(2)} V to each rail (< 1.5 V typical VOH/VOL drop) and is likely to clip.`,
    });
  }
  if (fSigKhz <= f3dbKhz && bwRatio < 5) {
    violations.push({
      severity: 'CAUTION',
      code: 'NARROW_BW',
      title: 'Narrow Closed-Loop Bandwidth Margin (< 5× f_sig)',
      detail: `f_-3dB is only ${bwRatio.toFixed(1)}× above f_sig (Noise Gain NG = ${noiseGain.toFixed(1)}), introducing noticeable gain roll-off and phase lag.`,
    });
  }
  if (srVus >= requiredSrVus && srRatio < 1.5) {
    violations.push({
      severity: 'CAUTION',
      code: 'NARROW_SR',
      title: 'Tight Slew-Rate Headroom (< 1.5×)',
      detail: `Slew-rate margin is ${srRatio.toFixed(2)}× above required minimum (${requiredSrVus.toFixed(3)} V/µs); process/temperature variation may cause distortion.`,
    });
  }

  const dangerCount = violations.filter((v) => v.severity === 'DANGER').length;
  const cautionCount = violations.filter((v) => v.severity === 'CAUTION').length;

  let status: 'PASS' | 'CAUTION' | 'DISTORTION' = 'PASS';
  let statusTitle = 'Candidate Operating Point — Within Estimated Bandwidth, Slew & Headroom Limits';
  let statusDetail = `Closed-loop −3 dB bandwidth (${formatFreqKhz(f3dbKhz)} at NG = ${noiseGain.toFixed(1)}) and Full-Power Bandwidth (${formatFreqKhz(fpbwKhz)}) cleanly exceed ${formatFreqKhz(fSigKhz)}, with ${headroomToRailV.toFixed(2)} V per-rail output headroom.`;

  if (dangerCount > 0) {
    status = 'DISTORTION';
    statusTitle =
      violations.length === 1
        ? violations[0].title
        : `Distortion / Clipping Risks (${dangerCount} Critical${cautionCount > 0 ? `, ${cautionCount} Caution` : ''})`;
    statusDetail = violations[0].detail;
  } else if (cautionCount > 0) {
    status = 'CAUTION';
    statusTitle =
      violations.length === 1
        ? violations[0].title
        : `Caution — ${cautionCount} Headroom / Margin Warnings`;
    statusDetail = violations[0].detail;
  }

  return {
    av,
    noiseGain,
    fSigKhz,
    vs,
    vPeak,
    gbwpMhz,
    srVus,
    f3dbKhz,
    requiredSrVus,
    fpbwKhz,
    bwRatio,
    srRatio,
    headroomToRailV,
    violations,
    status,
    statusTitle,
    statusDetail,
  };
}

export function computeComparatorMetrics(
  preset: OpampPreset,
  params: ComparatorInputParams,
  checkBounds: boolean,
): ComparatorMetrics {
  const tpdNs = Math.max(1, params.tpdNs);
  const fInKhz = Math.max(0.01, params.fInKhz);
  const vs = Math.max(0.5, params.vs);
  const cloadPf = Math.max(1, params.cloadPf);
  const isOpenCollector =
    params.outputStage === 'open-collector' || params.outputStage === 'open-drain';
  const vpu = Math.max(0.5, params.vpu);
  const rpuKohm = Math.max(0.1, params.rpuKohm);
  const vol = Math.max(0, params.vol);

  // Propagation-delay toggle ceiling: f_max ≈ 1 / (4 · t_pd)
  const fMaxKhz = 1e6 / (4 * tpdNs);
  const periodNs = 1e6 / fInKhz;

  // Open-collector / open-drain pull-up RC rise time & sink current
  // t_r (10%-90%) ≈ 2.2 · R_pu · C_load  (kΩ * pF = ns)
  const trNs = isOpenCollector ? 2.2 * rpuKohm * cloadPf : 0;
  const iSinkMa = isOpenCollector ? Math.max(0, vpu - vol) / rpuKohm : 0;
  const fEffKhz = isOpenCollector ? 1e6 / (4 * tpdNs + 2 * trNs) : fMaxKhz;
  const timingMargin = fMaxKhz / fInKhz;

  // Recommended R_pu range:
  // Lower bound: keep I_sink <= 4 mA (typical guaranteed sink current for LM393/LM339/TLV3701)
  const maxRecommendedSinkMa = preset.ioutShortMa
    ? Math.min(6, Math.max(2, preset.ioutShortMa * 0.35))
    : 4;
  const rpuMinKohm = Math.max(0.47, Math.max(0.2, vpu - vol) / maxRecommendedSinkMa);
  // Upper bound: keep t_r <= 25% of input period (and <= 100 kΩ for noise immunity)
  const rpuMaxForFreqKohm = (0.25 * periodNs) / (2.2 * cloadPf);
  const rpuMaxKohm = Math.min(100, rpuMaxForFreqKohm);
  const rpuWindowValid = rpuMaxKohm >= rpuMinKohm;

  const overVsMax = checkBounds && vs > preset.vsMax;
  const underVsMin = checkBounds && preset.vsMin !== undefined && vs < preset.vsMin;
  const overVpuMax = checkBounds && isOpenCollector && vpu > preset.vsMax;

  const violations: CalcViolation[] = [];

  if (fInKhz > fMaxKhz) {
    violations.push({
      severity: 'DANGER',
      code: 'COMP_FREQ_OVER_FMAX',
      title: 'Input Frequency Exceeds Propagation-Delay Ceiling f_max',
      detail: `f_in (${formatFreqKhz(fInKhz)}) exceeds estimated f_max ≈ 1/(4·t_pd) = ${formatFreqKhz(fMaxKhz)} for t_pd = ${tpdNs.toFixed(0)} ns. Output pulses will be severely delayed or missed.`,
    });
  }
  if (overVsMax) {
    violations.push({
      severity: 'DANGER',
      code: 'COMP_VS_OVER_MAX',
      title: 'Supply Vs Exceeds Rated Vs,max',
      detail: `Supply Vs (${vs.toFixed(1)} V) exceeds rated operating maximum (${preset.vsMax} V) for ${preset.opn}.`,
    });
  }
  if (overVpuMax) {
    violations.push({
      severity: 'DANGER',
      code: 'COMP_VPU_OVER_MAX',
      title: 'Pull-Up Voltage Vpu Exceeds Rated Vs,max',
      detail: `Pull-up Vpu (${vpu.toFixed(1)} V) exceeds ${preset.opn} maximum rating (${preset.vsMax} V). Verify datasheet open-collector/drain standoff limit.`,
    });
  }
  if (isOpenCollector && iSinkMa > 10) {
    violations.push({
      severity: 'DANGER',
      code: 'COMP_SINK_HIGH',
      title: 'Excessive Output Sink Current (> 10 mA)',
      detail: `Pull-up sink current I_sink = (Vpu − Vol)/R_pu = ${iSinkMa.toFixed(2)} mA exceeds typical comparator output sink capability (4–6 mA guaranteed). Output VOL will rise sharply; increase R_pu ≥ ${rpuMinKohm.toFixed(1)} kΩ.`,
    });
  }
  if (underVsMin && preset.vsMin !== undefined) {
    violations.push({
      severity: 'CAUTION',
      code: 'COMP_VS_UNDER_MIN',
      title: 'Supply Vs Below Rated Vs,min',
      detail: `Supply Vs (${vs.toFixed(1)} V) is below rated minimum (${preset.vsMin} V) for ${preset.opn}.`,
    });
  }
  if (fInKhz <= fMaxKhz && fInKhz > fMaxKhz * 0.5) {
    violations.push({
      severity: 'CAUTION',
      code: 'COMP_TIGHT_TIMING',
      title: 'Tight Comparator Switching Margin (< 2× f_max)',
      detail: `f_in (${formatFreqKhz(fInKhz)}) is above 50% of f_max (${formatFreqKhz(fMaxKhz)}). Propagation delay skew at low overdrive may distort duty cycle.`,
    });
  }
  if (isOpenCollector && trNs > 0.25 * periodNs) {
    violations.push({
      severity: 'CAUTION',
      code: 'COMP_SLOW_RISE',
      title: 'Pull-Up RC Rise Time Exceeds 25% of Signal Period',
      detail: `t_r ≈ 2.2·R_pu·C_load = ${formatTimeNs(trNs)} exceeds 25% of the ${formatTimeNs(periodNs)} period (combined f_eff ≈ ${formatFreqKhz(fEffKhz)}). Lower R_pu, reduce C_load, or select a push-pull comparator.`,
    });
  }
  if (isOpenCollector && iSinkMa > 4 && iSinkMa <= 10) {
    violations.push({
      severity: 'CAUTION',
      code: 'COMP_SINK_WARN',
      title: 'Moderate Output Sink Current (> 4 mA)',
      detail: `I_sink = ${iSinkMa.toFixed(2)} mA. Check the datasheet VOL vs I_sink curve to confirm valid logic-LOW voltage.`,
    });
  }
  if (isOpenCollector && rpuKohm > 100) {
    violations.push({
      severity: 'CAUTION',
      code: 'COMP_WEAK_RPU',
      title: 'Weak Pull-Up Resistor (> 100 kΩ)',
      detail: `R_pu = ${rpuKohm.toFixed(1)} kΩ increases sensitivity to board leakage and capacitive coupling.`,
    });
  }

  const dangerCount = violations.filter((v) => v.severity === 'DANGER').length;
  const cautionCount = violations.filter((v) => v.severity === 'CAUTION').length;

  let status: 'PASS' | 'CAUTION' | 'DISTORTION' = 'PASS';
  let statusTitle = 'Candidate Comparator Operating Point — Within Timing & Pull-Up Targets';
  let statusDetail = isOpenCollector
    ? `Target f_in (${formatFreqKhz(fInKhz)}) stays within propagation ceiling f_max (${formatFreqKhz(fMaxKhz)}), RC rise time t_r = ${formatTimeNs(trNs)}, and sink current I_sink = ${iSinkMa.toFixed(2)} mA.`
    : `Target f_in (${formatFreqKhz(fInKhz)}) stays cleanly below propagation ceiling f_max = ${formatFreqKhz(fMaxKhz)} with active push-pull drive (no external pull-up required).`;

  if (dangerCount > 0) {
    status = 'DISTORTION';
    statusTitle =
      violations.length === 1
        ? violations[0].title
        : `Comparator Timing / Rating Violations (${dangerCount} Critical${cautionCount > 0 ? `, ${cautionCount} Caution` : ''})`;
    statusDetail = violations[0].detail;
  } else if (cautionCount > 0) {
    status = 'CAUTION';
    statusTitle =
      violations.length === 1
        ? violations[0].title
        : `Caution — ${cautionCount} Comparator Margin Warnings`;
    statusDetail = violations[0].detail;
  }

  return {
    tpdNs,
    fInKhz,
    vs,
    cloadPf,
    isOpenCollector,
    vpu,
    rpuKohm,
    vol,
    fMaxKhz,
    fEffKhz,
    trNs,
    iSinkMa,
    timingMargin,
    rpuMinKohm,
    rpuMaxKohm,
    rpuWindowValid,
    violations,
    status,
    statusTitle,
    statusDetail,
  };
}
