import type {
  CitedNumber,
  CompatibilityBadge,
  CompatibilityLevel,
  DcdcSpecs,
  GoldenPartV2,
  LdoSpecs,
  OpampSpecs,
  PackageCode,
  PackageInfo,
  ParameterMatrixRow,
  PinDiffRow,
  PinEntry,
} from '@/types/schema';

export type EpDiffStatus = 'MATCH' | 'MISMATCH' | 'CAUTION';

export declare const COMPATIBILITY_BADGES: Record<CompatibilityLevel, CompatibilityBadge>;
export declare const LEVEL_PRIORITY: Record<CompatibilityLevel, number>;
export declare const FOOTPRINT_COMPATIBLE_PAIRS: Set<string>;
export declare const OUTPUT_PIN_ROLES: Set<string>;
export declare const GND_EP_SET: Set<string>;
export declare const LIFECYCLE_PENALTY: Record<string, number>;

export interface ExposedPadEval {
  match: boolean;
  caution: boolean;
  status: EpDiffStatus;
  note: string;
}

export interface SinglePinEval extends PinDiffRow {
  roleEquivalent: boolean;
  hardMismatch: boolean;
  pin4NcBypass: boolean;
  enPolarityDiff: boolean;
}

export interface CompatibilityEvaluation {
  compatibility_level: CompatibilityLevel;
  compatibility_badge: CompatibilityBadge;
  same_category: boolean;
  package_match: boolean;
  footprint_compatible: boolean;
  pinout_exact_match: boolean;
  exposed_pad_match: boolean;
  ep_eval: ExposedPadEval;
  pin_diff: PinDiffRow[];
  swap_risks: string[];
  level3Reasons: string[];
  level2Reasons: string[];
}

export interface NormalizedVsPair {
  part_a_slug: string;
  part_b_slug: string;
  slug: string;
}

export declare function normalizePinName(name: string | null | undefined): string;
export declare function isOpenOutput(outputType: string): boolean;
export declare function isLifecycleRestricted(status: string | null | undefined): boolean;
export declare function normalizeEpNet(pkg: PackageInfo): string;
export declare function pinoutSignature(pkg: PackageInfo): string;
export declare function describeOutputStageDifference(sA: OpampSpecs, sB: OpampSpecs): string;
export declare function vinFloorOf(part: GoldenPartV2): CitedNumber;
export declare function vinAbsMaxOf(part: GoldenPartV2): CitedNumber;
export declare function dcdcNominalVout(specs: DcdcSpecs): { value: number; page: number; basis: string };
export declare function fmtNum(val: number | null | undefined, maxDecimals?: number): string;
export declare function fmtCited(cited: CitedNumber | null | undefined, suffix?: string, fallback?: string): string;
export declare function fmtRange(
  minCited: CitedNumber | null | undefined,
  maxCited: CitedNumber | null | undefined,
  unit: string,
): string;
export declare function fmtEsrWindow(specs: LdoSpecs): string;
export declare function compareHigherBetter(
  aVal: number | null | undefined,
  bVal: number | null | undefined,
  relTieTol?: number,
): 'A' | 'B' | 'TIE' | 'CONTEXT';
export declare function compareLowerBetter(
  aVal: number | null | undefined,
  bVal: number | null | undefined,
  relTieTol?: number,
): 'A' | 'B' | 'TIE' | 'CONTEXT';
export declare function compareVoltageRangeCoverage(
  minA: number,
  maxA: number,
  minB: number,
  maxB: number,
): 'A' | 'B' | 'TIE' | 'CONTEXT';
export declare function compareCmrrAndNoise(
  sA: OpampSpecs,
  sB: OpampSpecs,
): 'A' | 'B' | 'TIE' | 'CONTEXT';
export declare function normalizeVsPair(slug1: string, slug2: string): NormalizedVsPair;
export declare function isFootprintCompatible(codeA: PackageCode, codeB: PackageCode): boolean;
export declare function evaluateExposedPad(pkgA: PackageInfo, pkgB: PackageInfo): ExposedPadEval;
export declare function evaluateSinglePin(
  partA: GoldenPartV2,
  partB: GoldenPartV2,
  pinNum: number,
  pinA: PinEntry | undefined,
  pinB: PinEntry | undefined,
): SinglePinEval;
export declare function evaluateCompatibility(
  partA: GoldenPartV2,
  partB: GoldenPartV2,
  options?: { directional?: boolean; allowCrossCategory?: boolean },
): CompatibilityEvaluation;
export declare function evaluateReplacement(
  target: GoldenPartV2,
  cand: GoldenPartV2,
): CompatibilityEvaluation;
export declare function buildLdoParameterMatrix(a: GoldenPartV2, b: GoldenPartV2): ParameterMatrixRow[];
export declare function buildDcdcParameterMatrix(a: GoldenPartV2, b: GoldenPartV2): ParameterMatrixRow[];
export declare function buildOpampParameterMatrix(a: GoldenPartV2, b: GoldenPartV2): ParameterMatrixRow[];
export declare function buildParameterMatrix(a: GoldenPartV2, b: GoldenPartV2): ParameterMatrixRow[];
export declare function buildEngineeringVerdict(
  partA: GoldenPartV2,
  partB: GoldenPartV2,
  evalRes: CompatibilityEvaluation,
): string;
