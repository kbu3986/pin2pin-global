import type { CalcViolation } from './calc-utils';

export interface LdoPreset {
  opn: string;
  vout: number;
  vinMin: number;
  vinMax: number;
  ioutMaxMa: number;
  iqUa: number;
  dropoutMv: number;
  thetaJa: number;
  tjMax: number;
  packageCode?: string;
}

export type LdoViolation = CalcViolation;

export interface LdoInputParams {
  vin: number;
  vout: number;
  ioutMa: number;
  ta: number;
  thetaJa: number;
  tjMax: number;
  dropoutMv: number;
  iqUa: number;
}

export interface LdoMetrics extends LdoInputParams {
  pdTotalMw: number;
  deltaT: number;
  tj: number;
  thermalMargin: number;
  dropoutHeadroomMv: number;
  dropoutOk: boolean;
  thermalMaxIoutMa: number;
  effectiveMaxIoutMa: number;
  governingLimit: 'datasheet' | 'thermal';
  ioutRatedLimit: number;
  vinMinLimit: number;
  vinMaxLimit: number;
  violations: LdoViolation[];
  status: 'SAFE' | 'CAUTION' | 'DANGER';
  statusTitle: string;
  statusDetail: string;
  taPct: number;
  deltaTPct: number;
  cautionMarkerPct: number;
}

export const CUSTOM_LDO: LdoPreset = {
  opn: 'Custom LDO',
  vout: 3.3,
  vinMin: 3.6,
  vinMax: 6.0,
  ioutMaxMa: 300,
  iqUa: 50,
  dropoutMv: 250,
  thetaJa: 220,
  tjMax: 125,
};

export function defaultVinFor(preset: LdoPreset): number {
  const candidate = Math.max(preset.vout + preset.dropoutMv / 1000 + 1.0, preset.vinMin);
  return Number(Math.min(candidate, preset.vinMax).toFixed(2));
}

export function defaultIoutFor(preset: LdoPreset): number {
  return Math.max(10, Math.round(preset.ioutMaxMa * 0.5));
}

export function computeSharedLdoDefaults(
  base: LdoPreset,
  comparePreset: LdoPreset | null,
): { vin: number; ioutMa: number } {
  if (!comparePreset) {
    return { vin: defaultVinFor(base), ioutMa: defaultIoutFor(base) };
  }
  const vin = Number(
    Math.min(
      Math.max(defaultVinFor(base), defaultVinFor(comparePreset)),
      Math.min(base.vinMax, comparePreset.vinMax),
    ).toFixed(2),
  );
  const ioutMa = Math.min(defaultIoutFor(base), defaultIoutFor(comparePreset));
  return { vin, ioutMa };
}

export function computeLdoJunctionTempC(
  vin: number,
  vout: number,
  ioutMa: number,
  iqUa: number,
  ta: number,
  thetaJa: number,
): number {
  const pdLoadMw = Math.max(0, vin - vout) * ioutMa;
  const pdIqMw = vin * (iqUa / 1000);
  return ta + ((pdLoadMw + pdIqMw) / 1000) * thetaJa;
}

export function computeLdoMetrics(
  preset: LdoPreset,
  params: LdoInputParams,
  checkBounds: boolean,
): LdoMetrics {
  const { vin, vout, ioutMa, ta, thetaJa, tjMax, dropoutMv, iqUa } = params;
  const vinMinLimit = preset.vinMin;
  const vinMaxLimit = preset.vinMax;
  const ioutRatedLimit = preset.ioutMaxMa;

  const vDiff = vin - vout;
  const pdLoadMw = Math.max(0, vDiff) * ioutMa;
  const pdIqMw = vin * (iqUa / 1000);
  const pdTotalMw = pdLoadMw + pdIqMw;
  const deltaT = (pdTotalMw / 1000) * thetaJa;
  const tj = ta + deltaT;
  const thermalMargin = tjMax - tj;

  const dropoutHeadroomMv = vDiff * 1000 - dropoutMv;
  const dropoutOk = vDiff * 1000 >= dropoutMv && vin >= vout;

  const pdMaxAllowedW = Math.max(0, (tjMax - ta) / thetaJa);
  const pdIqW = pdIqMw / 1000;
  const thermalMaxIoutMa =
    vDiff > 0.001 ? Math.max(0, ((pdMaxAllowedW - pdIqW) / vDiff) * 1000) : ioutRatedLimit;

  const effectiveMaxIoutMa = checkBounds
    ? Math.min(thermalMaxIoutMa, ioutRatedLimit)
    : thermalMaxIoutMa;
  const governingLimit: 'datasheet' | 'thermal' =
    checkBounds && ioutRatedLimit <= thermalMaxIoutMa ? 'datasheet' : 'thermal';

  const overVinMax = checkBounds && vin > vinMaxLimit;
  const underVinMin = checkBounds && vin < vinMinLimit;
  const overIoutRated = checkBounds && ioutMa > ioutRatedLimit;

  // Collect ALL simultaneous violations (no else-if masking)
  const violations: LdoViolation[] = [];

  if (tj >= tjMax) {
    violations.push({
      severity: 'DANGER',
      code: 'THERMAL_LIMIT',
      title: 'Thermal Shutdown Risk (Tj ≥ Tj,max)',
      detail: `Estimated Tj (${tj.toFixed(1)}°C) meets or exceeds Tj,max (${tjMax}°C). Reduce Vin, lower Iout below ~${effectiveMaxIoutMa.toFixed(0)} mA, increase copper area, or evaluate a buck converter.`,
    });
  }
  if (overVinMax) {
    violations.push({
      severity: 'DANGER',
      code: 'VIN_OVER_MAX',
      title: 'Input Voltage Exceeds Rated Vin,max',
      detail: `Vin (${vin.toFixed(2)} V) exceeds the rated operating maximum (${vinMaxLimit} V) for ${preset.opn}.`,
    });
  }
  if (!dropoutOk) {
    violations.push({
      severity: 'DANGER',
      code: 'DROPOUT_LOST',
      title: 'Insufficient Dropout Headroom (Regulation Lost)',
      detail: `Vin − Vout (${(vDiff * 1000).toFixed(0)} mV) is below the required dropout voltage (${dropoutMv.toFixed(0)} mV). Output voltage may sag out of regulation.`,
    });
  }
  if (overIoutRated) {
    violations.push({
      severity: 'DANGER',
      code: 'IOUT_OVER_MAX',
      title: 'Load Current Exceeds Datasheet Iout,max',
      detail: `Load Iout (${ioutMa.toFixed(0)} mA) exceeds the datasheet maximum current rating (${ioutRatedLimit} mA) for ${preset.opn}.`,
    });
  }
  if (tj < tjMax && tj > 100) {
    violations.push({
      severity: 'CAUTION',
      code: 'HIGH_TJ',
      title: 'Elevated Junction Temperature (> 100°C)',
      detail: `Estimated Tj (${tj.toFixed(1)}°C) exceeds the 100°C conservative derating guideline.`,
    });
  }
  if (tj < tjMax && thermalMargin < 15) {
    violations.push({
      severity: 'CAUTION',
      code: 'LOW_THERMAL_MARGIN',
      title: 'Tight Thermal Margin (< 15°C)',
      detail: `Thermal headroom (${thermalMargin.toFixed(1)}°C) is below the recommended 15°C engineering margin.`,
    });
  }
  if (underVinMin) {
    violations.push({
      severity: 'CAUTION',
      code: 'VIN_UNDER_MIN',
      title: 'Input Voltage Below Rated Vin,min',
      detail: `Vin (${vin.toFixed(2)} V) is below the datasheet minimum operating input (${vinMinLimit} V) for ${preset.opn}.`,
    });
  }

  const dangerCount = violations.filter((v) => v.severity === 'DANGER').length;
  const cautionCount = violations.filter((v) => v.severity === 'CAUTION').length;

  let status: 'SAFE' | 'CAUTION' | 'DANGER' = 'SAFE';
  let statusTitle = 'Candidate Operating Point — Within Estimated Thermal & Rating Limits';
  let statusDetail = `Estimated Tj (${tj.toFixed(1)}°C) stays below Tj,max (${tjMax}°C) with ${thermalMargin.toFixed(1)}°C headroom and valid dropout margin. Review against the official datasheet θJA test board and your actual PCB copper before sign-off.`;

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
        : `Caution — ${cautionCount} Margin Warnings Detected`;
    statusDetail = violations[0].detail;
  }

  const safeTjMax = Math.max(1, tjMax);
  const taPositive = Math.max(0, ta);
  const taPct = Math.max(0, Math.min(100, (taPositive / safeTjMax) * 100));
  const deltaTPct = Math.max(0, Math.min(100 - taPct, (Math.max(0, deltaT) / safeTjMax) * 100));
  const cautionMarkerPct = Math.max(0, Math.min(100, ((safeTjMax - 15) / safeTjMax) * 100));

  return {
    vin,
    vout,
    ioutMa,
    ta,
    thetaJa,
    tjMax,
    dropoutMv,
    iqUa,
    pdTotalMw,
    deltaT,
    tj,
    thermalMargin,
    dropoutHeadroomMv,
    dropoutOk,
    thermalMaxIoutMa,
    effectiveMaxIoutMa,
    governingLimit,
    ioutRatedLimit,
    vinMinLimit,
    vinMaxLimit,
    violations,
    status,
    statusTitle,
    statusDetail,
    taPct,
    deltaTPct,
    cautionMarkerPct,
  };
}
