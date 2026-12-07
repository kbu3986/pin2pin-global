import type {
  CompatibilityBadge,
  CompatibilityLevel,
  GoldenPartV2,
  PackageCode,
  ParameterMatrixRow,
  PartCategory,
  PinDiffRow,
  PinRole,
} from '@/types/schema';
import {
  COMPATIBILITY_BADGES,
  GND_EP_SET,
  buildEngineeringVerdict,
  buildParameterMatrix,
  evaluateCompatibility,
  evaluateExposedPad,
  evaluateSinglePin,
  isFootprintCompatible,
  normalizeEpNet,
  normalizeVsPair,
  pinoutSignature,
  type EpDiffStatus,
} from './xref-core.mjs';

export {
  COMPATIBILITY_BADGES,
  evaluateCompatibility,
  evaluateExposedPad,
  evaluateSinglePin,
  isFootprintCompatible,
  normalizeEpNet,
  pinoutSignature,
  type EpDiffStatus,
};

export interface ClientComparisonResult {
  compatibilityLevel: CompatibilityLevel;
  compatibilityBadge: CompatibilityBadge;
  sameCategory: boolean;
  packageMatch: boolean;
  footprintCompatible: boolean;
  pinoutExactMatch: boolean;
  exposedPadMatch: boolean;
  epDiffStatus: EpDiffStatus;
  epNote: string;
  pinDiff: PinDiffRow[];
  diffHighlightsA: Record<number, 'MATCH' | 'MISMATCH' | 'CAUTION'>;
  diffHighlightsB: Record<number, 'MATCH' | 'MISMATCH' | 'CAUTION'>;
  parameterRows: ParameterMatrixRow[];
  swapRisks: string[];
  level3Reasons: string[];
  level2Reasons: string[];
  engineeringVerdict: string;
  canonicalVsSlug: string;
}

/**
 * Deterministic client-side comparison engine backed 100% by the canonical Stage 3 core
 * (`xref-core.mjs`), guaranteeing exact parity with `/en/vs/` pages and A<->B symmetry.
 */
export function comparePartsClient(
  partA: GoldenPartV2,
  partB: GoldenPartV2,
): ClientComparisonResult {
  const evalRes = evaluateCompatibility(partA, partB, { allowCrossCategory: true });
  const diffHighlightsA: Record<number, 'MATCH' | 'MISMATCH' | 'CAUTION'> = {};
  const diffHighlightsB: Record<number, 'MATCH' | 'MISMATCH' | 'CAUTION'> = {};

  for (const row of evalRes.pin_diff) {
    if (row.pin <= partA.package.pin_count) diffHighlightsA[row.pin] = row.status;
    if (row.pin <= partB.package.pin_count) diffHighlightsB[row.pin] = row.status;
  }

  const canonicalVsSlug =
    partA.slug === partB.slug ? '' : normalizeVsPair(partA.slug, partB.slug).slug;

  return {
    compatibilityLevel: evalRes.compatibility_level,
    compatibilityBadge: evalRes.compatibility_badge,
    sameCategory: evalRes.same_category,
    packageMatch: evalRes.package_match,
    footprintCompatible: evalRes.footprint_compatible,
    pinoutExactMatch: evalRes.pinout_exact_match,
    exposedPadMatch: evalRes.exposed_pad_match,
    epDiffStatus: evalRes.ep_eval.status,
    epNote: evalRes.ep_eval.note,
    pinDiff: evalRes.pin_diff,
    diffHighlightsA,
    diffHighlightsB,
    parameterRows: buildParameterMatrix(partA, partB),
    swapRisks: evalRes.swap_risks,
    level3Reasons: evalRes.level3Reasons,
    level2Reasons: evalRes.level2Reasons,
    engineeringVerdict: buildEngineeringVerdict(partA, partB, evalRes),
    canonicalVsSlug,
  };
}

/* -------------------------------------------------------------------------- */
/* Reverse Pinout Matcher & PCB Footprint Finder                              */
/* -------------------------------------------------------------------------- */

export interface PinoutQuery {
  packageCode: PackageCode | 'ALL';
  allowFootprintCompat?: boolean;
  /** Pin number (1-indexed) -> required PinRole or 'ANY' */
  pinRoles: Record<number, PinRole | 'ANY'>;
  exposedPadNet?: 'ANY' | 'NONE' | 'GND_ANY' | 'VOUT' | 'VIN' | 'SW' | 'FLOATING';
  category?: PartCategory | 'ALL';
  activeOnly?: boolean;
  ceramicOnly?: boolean;
  minIoutMa?: number | null;
  maxIqUa?: number | null;
  minVinMaxV?: number | null;
}

export interface PinoutMatchItem {
  part: GoldenPartV2;
  matchKind: 'EXACT' | 'PARTIAL';
  matchedPins: number;
  constrainedPins: number;
  cautionPins: number[];
  mismatchPins: number[];
  epMatched: boolean;
  footprintVariantNote: string | null;
  score: number;
}

function pinRoleMatchesQuery(
  part: GoldenPartV2,
  pinRole: PinRole,
  wanted: PinRole,
): 'EXACT' | 'CAUTION' | 'MISMATCH' {
  if (pinRole === wanted) return 'EXACT';
  if (part.category === 'opamp') {
    if ((pinRole === 'VEE' && wanted === 'GND') || (pinRole === 'GND' && wanted === 'VEE')) {
      return 'EXACT';
    }
    if ((pinRole === 'VCC' && wanted === 'VIN') || (pinRole === 'VIN' && wanted === 'VCC')) {
      return 'EXACT';
    }
  }
  if (
    part.category === 'ldo' &&
    part.specs.vout_fixed &&
    ((pinRole === 'ADJ' && wanted === 'GND') || (pinRole === 'GND' && wanted === 'ADJ'))
  ) {
    return 'CAUTION';
  }
  if ((pinRole === 'NC' && wanted === 'BYPASS') || (pinRole === 'BYPASS' && wanted === 'NC')) {
    return 'CAUTION';
  }
  if (
    part.category === 'dcdc' &&
    ((pinRole === 'FB' && wanted === 'VOUT') || (pinRole === 'VOUT' && wanted === 'FB'))
  ) {
    return 'CAUTION';
  }
  return 'MISMATCH';
}

function getPartCurrentMa(p: GoldenPartV2): number | null {
  if (p.category === 'ldo') return p.specs.iout_max_ma.value;
  if (p.category === 'dcdc') return p.specs.iout_or_isw_max_ma.value;
  return p.specs.iout_short_ma?.value ?? null;
}

function getPartIqUa(p: GoldenPartV2): number {
  if (p.category === 'opamp') return p.specs.iq_per_ch_typ_ua.value;
  return p.specs.iq_typ_ua.value;
}

function getPartVinMax(p: GoldenPartV2): number {
  if (p.category === 'opamp') return p.specs.vs_max_v.value;
  return p.specs.vin_max_v.value;
}

export function matchPinoutQuery(
  parts: GoldenPartV2[],
  query: PinoutQuery,
): { exact: PinoutMatchItem[]; partial: PinoutMatchItem[] } {
  const exact: PinoutMatchItem[] = [];
  const partial: PinoutMatchItem[] = [];

  const activePinConstraints = Object.entries(query.pinRoles)
    .map(([k, v]) => [Number(k), v] as [number, PinRole | 'ANY'])
    .filter(([, v]) => v !== 'ANY');

  for (const part of parts) {
    if (query.category && query.category !== 'ALL' && part.category !== query.category) {
      continue;
    }
    if (query.activeOnly && part.lifecycle_status !== 'Active') {
      continue;
    }
    if (query.ceramicOnly && (part.category !== 'ldo' || !part.specs.ceramic_cap_stable)) {
      continue;
    }
    if (query.minIoutMa !== null && query.minIoutMa !== undefined && query.minIoutMa > 0) {
      const cur = getPartCurrentMa(part);
      if (cur === null || cur < query.minIoutMa) continue;
    }
    if (query.maxIqUa !== null && query.maxIqUa !== undefined && query.maxIqUa > 0) {
      if (getPartIqUa(part) > query.maxIqUa) continue;
    }
    if (query.minVinMaxV !== null && query.minVinMaxV !== undefined && query.minVinMaxV > 0) {
      if (getPartVinMax(part) < query.minVinMaxV) continue;
    }

    let footprintVariantNote: string | null = null;
    if (query.packageCode !== 'ALL') {
      if (part.package.code !== query.packageCode) {
        if (
          query.allowFootprintCompat !== false &&
          isFootprintCompatible(part.package.code, query.packageCode)
        ) {
          footprintVariantNote = `Shared JEDEC land pattern (${part.package.code} vs ${query.packageCode} — verify body height)`;
        } else {
          continue;
        }
      }
    }

    let epMatched = true;
    const epPresent = part.package.exposed_pad.present;
    const epNet = part.package.exposed_pad.net;
    if (query.exposedPadNet && query.exposedPadNet !== 'ANY') {
      if (query.exposedPadNet === 'NONE') {
        epMatched = !epPresent;
      } else if (query.exposedPadNet === 'GND_ANY') {
        epMatched = epPresent && GND_EP_SET.has(epNet);
      } else {
        epMatched = epPresent && epNet === query.exposedPadNet;
      }
    }

    const pinMap = new Map(part.package.pinout.map((p) => [p.pin, p]));
    let matchedPins = 0;
    const cautionPins: number[] = [];
    const mismatchPins: number[] = [];

    for (const [pinNum, wantedRole] of activePinConstraints) {
      if (wantedRole === 'ANY') continue;
      const entry = pinMap.get(pinNum);
      if (!entry) {
        mismatchPins.push(pinNum);
        continue;
      }
      const res = pinRoleMatchesQuery(part, entry.role, wantedRole);
      if (res === 'EXACT') {
        matchedPins += 1;
      } else if (res === 'CAUTION') {
        matchedPins += 1;
        cautionPins.push(pinNum);
      } else {
        mismatchPins.push(pinNum);
      }
    }

    const constrainedPins = activePinConstraints.length;
    const isExact =
      mismatchPins.length === 0 &&
      cautionPins.length === 0 &&
      epMatched &&
      footprintVariantNote === null;

    if (constrainedPins >= 2 && matchedPins === 0) {
      continue;
    }
    if (constrainedPins >= 3 && mismatchPins.length > Math.ceil(constrainedPins / 2)) {
      continue;
    }

    const lifecycleBonus =
      part.lifecycle_status === 'Active' ? 10 : part.lifecycle_status === 'NRND' ? -10 : -20;
    const score =
      (constrainedPins > 0 ? (matchedPins / constrainedPins) * 100 : 100) -
      cautionPins.length * 8 -
      mismatchPins.length * 25 -
      (epMatched ? 0 : 30) -
      (footprintVariantNote ? 5 : 0) +
      lifecycleBonus;

    const item: PinoutMatchItem = {
      part,
      matchKind: isExact ? 'EXACT' : 'PARTIAL',
      matchedPins,
      constrainedPins,
      cautionPins,
      mismatchPins,
      epMatched,
      footprintVariantNote,
      score,
    };

    if (isExact) {
      exact.push(item);
    } else {
      partial.push(item);
    }
  }

  exact.sort((a, b) => b.score - a.score || a.part.opn.localeCompare(b.part.opn));
  partial.sort((a, b) => b.score - a.score || a.part.opn.localeCompare(b.part.opn));

  return { exact, partial };
}
