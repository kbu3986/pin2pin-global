import type { CalcViolation } from './calc-utils';

export interface DcdcPreset {
  opn: string;
  topology: 'buck' | 'boost' | 'buck-boost';
  vinMin: number;
  vinMax: number;
  voutNom: number;
  fswKhz: number;
  inductorUh: number;
  ratedCurrentMa: number;
  isSwitchLimit: boolean;
  synchronous: boolean;
  efficiencyPct: number;
  minCoutUf?: number;
}

export type DcdcTopology = 'buck' | 'boost' | 'buck-boost';
export type DcdcViolation = CalcViolation;

export interface DcdcInputParams {
  topology: DcdcTopology;
  vin: number;
  vout: number;
  ioutMa: number;
  fswKhz: number;
  lUh: number;
  coutUf: number;
  esrMohm: number;
  effPct: number;
  ratedMa: number;
  isSwitchLimit: boolean;
}

export interface DcdcMetrics {
  topologyError: string | null;
  activeModeLabel: string;
  isTransitionRegion: boolean;
  dutyPct: number;
  ilAvgMa: number;
  deltaIlMa: number;
  iPeakMa: number;
  iValleyMa: number;
  ioutMa: number;
  isDcm: boolean;
  dcmBoundaryIlMa: number;
  dcmBoundaryIoutMa: number;
  tOnUs: number;
  tOffUs: number;
  fswKhz: number;
  rippleRatioPct: number;
  minLUh: number;
  deltaVoutMv: number;
  dvCapMv: number;
  dvEsrMv: number;
  deltaVoutPct: number;
  poutMw: number;
  pLossMw: number;
  effPctEffective: number;
  ratedMa: number;
  compareLabel: string;
  currentUtilizationPct: number;
  limitMa: number | null;
  limitLabel: string;
  overLimit: boolean;
  isBuckLikeOutput: boolean;
  violations: DcdcViolation[];
  status: 'SAFE' | 'CAUTION' | 'DANGER';
  statusTitle: string;
  statusDetail: string;
}

export const CUSTOM_DCDC: DcdcPreset = {
  opn: 'Custom DC-DC',
  topology: 'buck',
  vinMin: 4.5,
  vinMax: 28,
  voutNom: 3.3,
  fswKhz: 500,
  inductorUh: 4.7,
  ratedCurrentMa: 2000,
  isSwitchLimit: false,
  synchronous: true,
  efficiencyPct: 90,
  minCoutUf: 22,
};

export function defaultVinFor(preset: DcdcPreset): number {
  if (preset.topology === 'buck') {
    const candidate = Math.max(preset.voutNom * 2.2, preset.vinMin + 1);
    return Number(Math.min(candidate, preset.vinMax).toFixed(1));
  }
  if (preset.topology === 'boost') {
    const candidate = Math.min(preset.voutNom * 0.65, preset.vinMax);
    return Number(Math.max(candidate, preset.vinMin).toFixed(2));
  }
  return Number(Math.min(Math.max(3.6, preset.vinMin), preset.vinMax).toFixed(2));
}

export function defaultIoutFor(preset: DcdcPreset): number {
  const scale = preset.isSwitchLimit ? 0.35 : 0.6;
  return Math.max(50, Math.round(preset.ratedCurrentMa * scale));
}

export function defaultCoutFor(preset: DcdcPreset): number {
  return Math.max(4.7, preset.minCoutUf ?? 22);
}

export function computeDcdcMetrics(
  preset: DcdcPreset,
  params: DcdcInputParams,
  checkBounds: boolean,
): DcdcMetrics {
  const { topology, isSwitchLimit } = params;
  const vin = Math.max(0.1, params.vin);
  const vout = Math.max(0.1, params.vout);
  const ioutMa = Math.max(1, params.ioutMa);
  const fswKhz = Math.max(10, params.fswKhz);
  const lUh = Math.max(0.1, params.lUh);
  const coutUf = Math.max(0.1, params.coutUf);
  const esrMohm = Math.max(0, params.esrMohm);
  const effPctInput = Math.max(30, Math.min(99, params.effPct));
  const ratedMa = Math.max(10, params.ratedMa);

  const ioutA = ioutMa / 1000;
  const fHz = fswKhz * 1000;
  const lH = lUh * 1e-6;
  const coutF = coutUf * 1e-6;
  const esrOhm = esrMohm * 1e-3;

  const vRatio = vout / vin;
  const isTransitionRegion = topology === 'buck-boost' && vRatio >= 0.85 && vRatio <= 1.15;
  // Account for extra 4-switch conduction/switching loss (~3%) in buck-boost transition band
  const effPctEffective = isTransitionRegion ? Math.max(30, effPctInput - 3) : effPctInput;
  const eta = effPctEffective / 100;

  let topologyError: string | null = null;
  let duty = 0.5;
  let ilAvgA = ioutA;
  let deltaIlCcmA = 0;
  let minLUh = lUh;
  let activeModeLabel = topology.toUpperCase();
  // Inductor voltage during ON (vUp) and OFF (vDown) phases, for waveform/DCM model.
  let vUp = Math.max(0.05, vin - vout);
  let vDown = Math.max(0.05, vout);
  let isBuckLikeOutput = false;

  if (topology === 'buck') {
    isBuckLikeOutput = true;
    if (vout >= vin) {
      topologyError =
        'Buck converter requires Vin > Vout. Increase Vin or switch topology to Boost / Buck-Boost.';
    } else {
      duty = Math.min(0.99, Math.max(0.01, vout / (vin * eta)));
      ilAvgA = ioutA;
      deltaIlCcmA = (vout * (vin - vout)) / (vin * fHz * lH);
      const targetRippleA = Math.max(0.05, 0.3 * ilAvgA);
      minLUh = ((vout * (vin - vout)) / (vin * fHz * targetRippleA)) * 1e6;
    }
  } else if (topology === 'boost') {
    if (vout <= vin) {
      topologyError =
        'Boost converter requires Vout > Vin. Raise Vout, lower Vin, or use a Buck / Buck-Boost topology.';
    } else {
      duty = Math.min(0.95, Math.max(0.01, 1 - (vin * eta) / vout));
      ilAvgA = (ioutA * vout) / (vin * eta);
      deltaIlCcmA = (vin * duty) / (fHz * lH);
      const targetRippleA = Math.max(0.05, 0.3 * ilAvgA);
      minLUh = ((vin * duty) / (fHz * targetRippleA)) * 1e6;
      vUp = Math.max(0.05, vin);
      vDown = Math.max(0.05, vout - vin);
    }
  } else {
    // 4-Switch Non-Inverting Buck-Boost
    if (isTransitionRegion) {
      // Transition region (0.85 <= Vout/Vin <= 1.15): model true buck-boost switching ripple & losses
      activeModeLabel = 'BUCK-BOOST (Transition Mode)';
      duty = Math.min(0.92, Math.max(0.08, vout / (vin + vout)));
      ilAvgA = Math.max(ioutA, (ioutA * vout) / (vin * eta));
      deltaIlCcmA = (vin * duty) / (fHz * lH);
      const targetRippleA = Math.max(0.05, 0.3 * ilAvgA);
      minLUh = ((vin * duty) / (fHz * targetRippleA)) * 1e6;
      vUp = Math.max(0.05, vin);
      vDown = Math.max(0.05, vout);
    } else if (vRatio < 0.85) {
      isBuckLikeOutput = true;
      activeModeLabel = 'BUCK-BOOST (Buck Mode)';
      duty = Math.min(0.98, Math.max(0.02, vout / (vin * eta)));
      ilAvgA = ioutA;
      deltaIlCcmA = (vout * (vin - vout)) / (vin * fHz * lH);
      const targetRippleA = Math.max(0.05, 0.3 * ilAvgA);
      minLUh = ((vout * (vin - vout)) / (vin * fHz * targetRippleA)) * 1e6;
      vUp = Math.max(0.05, vin - vout);
      vDown = Math.max(0.05, vout);
    } else {
      activeModeLabel = 'BUCK-BOOST (Boost Mode)';
      duty = Math.min(0.94, Math.max(0.02, 1 - (vin * eta) / vout));
      ilAvgA = (ioutA * vout) / (vin * eta);
      deltaIlCcmA = (vin * duty) / (fHz * lH);
      const targetRippleA = Math.max(0.05, 0.3 * ilAvgA);
      minLUh = ((vin * duty) / (fHz * targetRippleA)) * 1e6;
      vUp = Math.max(0.05, vin);
      vDown = Math.max(0.05, vout - vin);
    }
  }

  const dcmBoundaryIlMa = (deltaIlCcmA / 2) * 1000;
  const dcmBoundaryIoutMa = isBuckLikeOutput
    ? dcmBoundaryIlMa
    : dcmBoundaryIlMa * ((vin * eta) / vout);
  const isDcm = !topologyError && ilAvgA < deltaIlCcmA / 2;

  let deltaIlA = deltaIlCcmA;
  let iPeakA: number;
  let iValleyA: number;
  let tOnS: number;
  let tOffS: number;
  if (isDcm) {
    // Ideal DCM triangle: Iavg = Ipk²·L·f·(1/Vup + 1/Vdown)/2 with a 0 A idle interval.
    iPeakA = Math.sqrt((2 * ilAvgA) / (lH * fHz * (1 / vUp + 1 / vDown)));
    iValleyA = 0;
    tOnS = (lH * iPeakA) / vUp;
    tOffS = (lH * iPeakA) / vDown;
    const period = 1 / fHz;
    if (tOnS + tOffS > period) {
      const k = period / (tOnS + tOffS);
      tOnS *= k;
      tOffS *= k;
    }
    duty = tOnS * fHz;
    deltaIlA = iPeakA;
  } else {
    iPeakA = ilAvgA + deltaIlA / 2;
    iValleyA = Math.max(0, ilAvgA - deltaIlA / 2);
    tOnS = duty / fHz;
    tOffS = (1 - duty) / fHz;
  }

  const iPeakMa = iPeakA * 1000;
  const iValleyMa = iValleyA * 1000;
  const deltaIlMa = deltaIlA * 1000;
  const ilAvgMa = ilAvgA * 1000;
  const rippleRatioPct = ilAvgA > 0 ? (deltaIlA / ilAvgA) * 100 : 0;

  // Output voltage ripple ΔVout (capacitive + ESR components)
  const dvCapV = isBuckLikeOutput
    ? deltaIlA / (8 * fHz * coutF)
    : (ioutA * duty) / (fHz * coutF);
  const dvEsrV = isBuckLikeOutput ? deltaIlA * esrOhm : iPeakA * esrOhm;
  const dvCapMv = dvCapV * 1000;
  const dvEsrMv = dvEsrV * 1000;
  const deltaVoutMv = dvCapMv + dvEsrMv;
  const deltaVoutPct = (deltaVoutMv / (vout * 1000)) * 100;

  const poutMw = vout * ioutMa;
  const pinMw = poutMw / eta;
  const pLossMw = pinMw - poutMw;

  // Separated checks: Iout vs rated output current, Ipeak vs switch current limit.
  const compareCurrentMa = isSwitchLimit ? iPeakMa : ioutMa;
  const compareLabel = isSwitchLimit ? 'Ipeak vs Isw limit' : 'Iout vs rated Iout';
  const currentUtilizationPct = (compareCurrentMa / ratedMa) * 100;
  const overIoutRated = !isSwitchLimit && ioutMa > ratedMa;
  const overSwitchLimit = isSwitchLimit && iPeakMa > ratedMa;
  const peakAboveOutputRating = !isSwitchLimit && ioutMa <= ratedMa && iPeakMa > ratedMa;
  const inductanceLow = !topologyError && lUh < minLUh * 0.8;
  const overVinMax = checkBounds && vin > preset.vinMax;
  const underVinMin = checkBounds && vin < preset.vinMin;
  const highVoutRipple = !topologyError && deltaVoutPct > 3.0;

  // Collect ALL simultaneous violations (no else-if masking)
  const violations: DcdcViolation[] = [];

  if (topologyError) {
    violations.push({
      severity: 'DANGER',
      code: 'TOPO_RATIO',
      title: 'Invalid Input/Output Voltage Ratio',
      detail: topologyError,
    });
  }
  if (overVinMax) {
    violations.push({
      severity: 'DANGER',
      code: 'VIN_OVER_MAX',
      title: 'Input Voltage Exceeds Rated Vin,max',
      detail: `Vin (${vin.toFixed(2)} V) exceeds the rated operating maximum (${preset.vinMax} V) for ${preset.opn}.`,
    });
  }
  if (!topologyError && overSwitchLimit) {
    violations.push({
      severity: 'DANGER',
      code: 'ISW_OVER_LIMIT',
      title: 'Peak Switch Current Ipeak Exceeds Rated Isw Limit',
      detail: `Estimated Ipeak (${iPeakMa.toFixed(0)} mA) exceeds switch limit Isw (${ratedMa.toFixed(0)} mA) at Iout = ${ioutMa.toFixed(0)} mA. Cycle-by-cycle current limiting may occur; reduce load, raise L to trim ripple, adjust Vin, or review a higher-current IC.`,
    });
  }
  if (!topologyError && overIoutRated) {
    violations.push({
      severity: 'DANGER',
      code: 'IOUT_OVER_RATED',
      title: 'Load Current Iout Exceeds Rated Output Current',
      detail: `Load Iout (${ioutMa.toFixed(0)} mA) exceeds rated continuous output current (${ratedMa.toFixed(0)} mA). Inductor Ipeak = ${iPeakMa.toFixed(0)} mA; reduce load or evaluate a higher-current IC.`,
    });
  }
  if (underVinMin) {
    violations.push({
      severity: 'CAUTION',
      code: 'VIN_UNDER_MIN',
      title: 'Input Voltage Below Rated Vin,min',
      detail: `Vin (${vin.toFixed(2)} V) is below the datasheet minimum operating input (${preset.vinMin} V) for ${preset.opn}.`,
    });
  }
  if (!topologyError && peakAboveOutputRating) {
    violations.push({
      severity: 'CAUTION',
      code: 'IPEAK_ABOVE_IOUT_RATING',
      title: 'Inductor Peak Current Ipeak Exceeds Rated Output Current',
      detail: `Load Iout (${ioutMa.toFixed(0)} mA) is within the rated continuous output (${ratedMa.toFixed(0)} mA), but inductor Ipeak (${iPeakMa.toFixed(0)} mA) exceeds that figure. Verify the datasheet internal switch current limit Isw separately and size inductor Isat ≥ ${(iPeakMa * 1.25).toFixed(0)} mA.`,
    });
  }
  if (!topologyError && currentUtilizationPct > 85 && currentUtilizationPct <= 100) {
    violations.push({
      severity: 'CAUTION',
      code: 'HIGH_UTIL',
      title: 'Tight Current Margin (> 85% Utilization)',
      detail: `${compareLabel} utilization is ${currentUtilizationPct.toFixed(0)}% of ${ratedMa.toFixed(0)} mA.`,
    });
  }
  if (inductanceLow) {
    violations.push({
      severity: 'CAUTION',
      code: 'LOW_L',
      title: 'Inductance Below 30% Ripple Target',
      detail: `Selected L (${lUh} µH) is below the ~30% ripple target (${minLUh.toFixed(1)} µH), increasing peak/RMS currents and core losses.`,
    });
  }
  if (isDcm) {
    violations.push({
      severity: 'CAUTION',
      code: 'DCM_MODE',
      title: 'Discontinuous Conduction Mode (DCM)',
      detail: `Inductor current reaches 0 A every cycle (IL,avg ${ilAvgMa.toFixed(0)} mA < ΔIL,CCM/2 = ${dcmBoundaryIlMa.toFixed(0)} mA; boundary Iout ≈ ${dcmBoundaryIoutMa.toFixed(0)} mA). Expect pulse-skipping / higher light-load ripple unless forced-PWM.`,
    });
  }
  if (highVoutRipple) {
    violations.push({
      severity: 'CAUTION',
      code: 'HIGH_VOUT_RIPPLE',
      title: 'Elevated Output Voltage Ripple (> 3% of Vout)',
      detail: `Estimated ΔVout (${deltaVoutMv.toFixed(1)} mVpp, ${deltaVoutPct.toFixed(1)}% of Vout) exceeds 3%. Increase Cout or choose lower-ESR ceramic capacitors.`,
    });
  }
  if (!topologyError && isTransitionRegion) {
    violations.push({
      severity: 'CAUTION',
      code: 'BB_TRANSITION',
      title: '4-Switch Buck-Boost Transition Region (0.85 ≤ Vout/Vin ≤ 1.15)',
      detail: `Vin (${vin.toFixed(2)} V) is close to Vout (${vout.toFixed(2)} V). Modeled with buck-boost ripple ΔIL = Vin·D/(fsw·L) at D = Vout/(Vin+Vout) = ${(duty * 100).toFixed(1)}% and ~3% extra 4-switch loss penalty (η_eff ≈ ${effPctEffective.toFixed(0)}%).`,
    });
  }

  const dangerCount = violations.filter((v) => v.severity === 'DANGER').length;
  const cautionCount = violations.filter((v) => v.severity === 'CAUTION').length;

  let status: 'SAFE' | 'CAUTION' | 'DANGER' = 'SAFE';
  let statusTitle = 'Candidate Operating Point — Within Current & Ripple Targets';
  let statusDetail = isSwitchLimit
    ? `Peak switch current Ipeak (${iPeakMa.toFixed(0)} mA) stays below switch limit Isw (${ratedMa.toFixed(0)} mA, ${currentUtilizationPct.toFixed(0)}% utilization). Load Iout = ${ioutMa.toFixed(0)} mA, ripple ratio ${rippleRatioPct.toFixed(0)}%, est. ΔVout = ${deltaVoutMv.toFixed(1)} mVpp.`
    : `Both load Iout (${ioutMa.toFixed(0)} mA) and peak inductor current Ipeak (${iPeakMa.toFixed(0)} mA) stay within the ${ratedMa.toFixed(0)} mA rating (${currentUtilizationPct.toFixed(0)}% load utilization). Size inductor Isat ≥ ${(iPeakMa * 1.25).toFixed(0)} mA; est. ΔVout = ${deltaVoutMv.toFixed(1)} mVpp.`;

  if (dangerCount > 0) {
    status = 'DANGER';
    statusTitle =
      violations.length === 1
        ? violations[0].title
        : `Critical Operating Violations (${dangerCount} Critical${cautionCount > 0 ? `, ${cautionCount} Caution` : ''})`;
    statusDetail = violations[0].detail;
  } else if (cautionCount > 0) {
    status = 'CAUTION';
    statusTitle =
      violations.length === 1
        ? violations[0].title
        : `Caution — ${cautionCount} Design Checks Flagged`;
    statusDetail = violations[0].detail;
  }

  let limitMa: number | null = null;
  let limitLabel = '';
  let overLimit = false;
  if (isSwitchLimit) {
    limitMa = ratedMa;
    limitLabel = 'Isw limit';
    overLimit = overSwitchLimit;
  } else if (isBuckLikeOutput) {
    limitMa = ratedMa;
    limitLabel = 'Rated Iout';
    overLimit = overIoutRated;
  }

  return {
    topologyError,
    activeModeLabel,
    isTransitionRegion,
    dutyPct: duty * 100,
    ilAvgMa,
    deltaIlMa,
    iPeakMa,
    iValleyMa,
    ioutMa,
    isDcm,
    dcmBoundaryIlMa,
    dcmBoundaryIoutMa,
    tOnUs: tOnS * 1e6,
    tOffUs: tOffS * 1e6,
    fswKhz,
    rippleRatioPct,
    minLUh,
    deltaVoutMv,
    dvCapMv,
    dvEsrMv,
    deltaVoutPct,
    poutMw,
    pLossMw,
    effPctEffective,
    ratedMa,
    compareLabel,
    currentUtilizationPct,
    limitMa,
    limitLabel,
    overLimit,
    isBuckLikeOutput,
    violations,
    status,
    statusTitle,
    statusDetail,
  };
}
