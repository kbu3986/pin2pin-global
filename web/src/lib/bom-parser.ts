import type { BomIndexPart, PartCategory } from '@/types/schema';

export const FREE_LINE_LIMIT = 100;

export const SAMPLE_BOM_CSV = [
  'Designator,Qty,MPN,Footprint,Comment',
  'U1,1,CAT6219-330TD-GT3,TSOT-23-5,Rev-A Trap #1: EOL 3.3V Analog Sensor Rail LDO',
  'U2,1,AMS1117-3.3,SOT-223-3,Rev-A Trap #2: SOT-223 Live-VOUT Tab Short & MLCC ESR Trap',
  'U3,2,AP7313-33SRG-7,SOT-23-3,Rev-A Trap #3: SOT-23-3 Reversed Pinout (SOT23R) LDO',
  'U4,1,TPS54302DDCR,SOT-23-6,24V to 5V Synchronous Buck Converter',
  'U5,1,LM2596SX-5.0/NOPB,TO-263-5,Legacy 5V Buck (Active-Low EN)',
  'U6,1,AP2112K-1.8TRG1,SOT-23-5,1.8V RF Sensor LDO (Voltage Check Demo)',
  'U7,1,LM393DR,SOIC-8,Window Fault Comparator (Open-Collector)',
  'U8,1,TPS613221ADBVR,SOT-23-5,Single-Cell 3.3V Boost Rail',
  'U9,1,opa333aidbvr,SOT-23-5,Zero-Drift Sensor Front-End Op-Amp',
  'U10,1,LM358,DIP-8,Signal Buffer Amplifier (Footprint Conflict Demo)',
  '"R1, R2, R3",3,RC0603FR-0710KL,0603,RES 10k 1% Pull-Up',
  '"C1-C6",6,GRM188R71C104KA01D,0603,CAP CER 100nF 16V X7R MLCC',
  '"TP1, TP2",2,TESTPOINT_1MM,TP_1MM,Test Point 3.3V / GND',
].join('\n');

export interface ParsedBomRow {
  lineNumber: number;
  designator: string;
  hasExplicitDesignator: boolean;
  qty: string;
  rawMpn: string;
  footprint: string;
  comment: string;
}

export interface SkippedPassiveRow {
  designator: string;
  rawMpn: string;
  reason: string;
}

export interface ParseMeta {
  formatLabel: string;
  detectedColumns: string[];
  totalRawRows: number;
  skippedPassiveCount: number;
  skippedPassiveSample: SkippedPassiveRow[];
  totalIcLines: number;
  truncatedLines: number;
}

export type MatchTier = 'exact' | 'normalized' | 'family_prefix' | 'unmatched';
export type RiskLevel = 'CRITICAL' | 'WARNING' | 'OK' | 'UNMATCHED';

export interface ExtractedVoltage {
  kind: 'fixed' | 'adj';
  volts: number | null;
  label: string;
}

export interface AuditedBomRow {
  input: ParsedBomRow;
  matchTier: MatchTier;
  matchedPart: BomIndexPart | null;
  familyVariantCount: number;
  voltageMismatch: {
    inputLabel: string;
    dbLabel: string;
    note: string;
  } | null;
  footprintMismatch: {
    bomFootprint: string;
    bomCanonical: string;
    dbPackage: string;
    dbCanonical: string;
  } | null;
  riskLevel: RiskLevel;
  riskBadges: string[];
  hasDropInAlt: boolean;
}

export interface BomAuditKpis {
  totalLines: number;
  matchedCount: number;
  eolNrndCount: number;
  criticalGotchaCount: number;
  mismatchCount: number;
  dropInFoundCount: number;
  anyAltFoundCount: number;
  categoryCounts: Record<PartCategory, number>;
}

export interface BomAuditResult {
  meta: ParseMeta;
  rows: AuditedBomRow[];
  kpis: BomAuditKpis;
}

export interface BomIndexEntry {
  part: BomIndexPart;
  normOpn: string;
  normFam: string;
  normFamStem: string;
}

export interface BomIndexMaps {
  exactMap: Map<string, BomIndexPart>;
  normMap: Map<string, BomIndexPart>;
  familyMap: Map<string, BomIndexPart[]>;
  entries: BomIndexEntry[];
  knownDbStems: Set<string>;
  isKnownDbMpn: (rawMpn: string) => boolean;
}

export function normalizeOpn(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Normalize header cell while preserving `#` as `num` so `Manf#` never collides with `Manf`. */
export function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/#/g, 'num')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Quote-aware RFC 4180 delimiter detector.
 * Scans up to 40 logical records (supporting Altium/PADS preambles and multi-line quoted cells),
 * counts delimiters strictly OUTSIDE quotes, and prefers `\t` when consistently present.
 */
export function detectDelimiter(rawText: string): string {
  const text = rawText.replace(/^\uFEFF/, '');
  const candidates = ['\t', ',', ';'] as const;
  const recordCounts: Array<Record<string, number>> = [];

  let inQuotes = false;
  let fieldLen = 0;
  let counts: Record<string, number> = { '\t': 0, ',': 0, ';': 0 };
  let rowHasContent = false;

  const flushRecord = () => {
    if (rowHasContent) {
      recordCounts.push(counts);
    }
    counts = { '\t': 0, ',': 0, ';': 0 };
    rowHasContent = false;
    fieldLen = 0;
  };

  for (let i = 0; i < text.length && recordCounts.length < 40; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          i++;
        } else {
          inQuotes = false;
        }
      }
      rowHasContent = true;
    } else {
      if (ch === '"' && fieldLen === 0) {
        inQuotes = true;
        rowHasContent = true;
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        flushRecord();
      } else if (ch === '\n') {
        flushRecord();
      } else {
        if (ch === '\t' || ch === ',' || ch === ';') {
          counts[ch]++;
          fieldLen = 0;
          rowHasContent = true;
        } else {
          if (ch.trim().length > 0) {
            fieldLen++;
            rowHasContent = true;
          }
        }
      }
    }
  }
  if (recordCounts.length < 40) flushRecord();

  if (recordCounts.length === 0) return ',';

  const stats = candidates.map((delim) => {
    const freq = new Map<number, number>();
    let rowsWithDelim = 0;
    let totalCount = 0;
    for (const rec of recordCounts) {
      const c = rec[delim];
      if (c > 0) {
        rowsWithDelim++;
        totalCount += c;
        freq.set(c, (freq.get(c) ?? 0) + 1);
      }
    }
    let modeFreq = 0;
    let modeCount = 0;
    for (const [cnt, f] of freq.entries()) {
      if (f > modeFreq || (f === modeFreq && cnt > modeCount)) {
        modeFreq = f;
        modeCount = cnt;
      }
    }
    return { delim, rowsWithDelim, totalCount, modeFreq, modeCount };
  });

  const tabStat = stats[0];
  const commaStat = stats[1];
  const semiStat = stats[2];

  if (tabStat.rowsWithDelim > 0) {
    const tabConsistent =
      (tabStat.modeFreq >= 2 && tabStat.rowsWithDelim >= 2) ||
      (recordCounts.length <= 2 && tabStat.totalCount >= 1);
    if (
      tabConsistent &&
      tabStat.rowsWithDelim >= Math.max(commaStat.rowsWithDelim, semiStat.rowsWithDelim) * 0.6
    ) {
      return '\t';
    }
  }

  let best: string = ',';
  let bestScore = -1;
  for (const s of stats) {
    if (s.totalCount === 0) continue;
    const consistencyBonus = s.rowsWithDelim > 0 ? (s.modeFreq / s.rowsWithDelim) * 10 : 0;
    const tabTieBreaker = s.delim === '\t' ? 2 : 0;
    const score =
      s.modeFreq * 4 + s.rowsWithDelim * 2 + consistencyBonus + Math.min(s.totalCount, 80) * 0.05 + tabTieBreaker;
    if (score > bestScore) {
      bestScore = score;
      best = s.delim;
    }
  }

  return bestScore > 0 ? best : ',';
}

/**
 * Proper RFC 4180 CSV/TSV state-machine parser.
 * - Preserves multi-line quoted cells and escaped `""` quotes.
 * - Does NOT pre-trim lines, preserving leading empty tab/comma columns.
 * - Safely tolerates unquoted inch marks (e.g. `0.1" Header`) mid-field.
 */
export function parseCsvRows(rawText: string, delimiter: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const cleanCell = (raw: string) =>
    raw
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[ \t]*\n[ \t]*/g, ' ')
      .trim();

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"' && currentField.trim().length === 0) {
        currentField = '';
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(cleanCell(currentField));
        currentField = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        currentRow.push(cleanCell(currentField));
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else if (ch === '\n') {
        currentRow.push(cleanCell(currentField));
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(cleanCell(currentField));
    rows.push(currentRow);
  }

  return rows.filter((row) => {
    const firstNonEmpty = row.find((cell) => cell.length > 0);
    if (!firstNonEmpty) return false;
    if (
      firstNonEmpty.startsWith('#') ||
      firstNonEmpty.startsWith('//') ||
      /^DISCLAIMER:/i.test(firstNonEmpty)
    ) {
      return false;
    }
    return true;
  });
}

// Tier 1: Explicit Manufacturer Part Number headers (Manf# -> manfnum, never bare "manf")
const MPN_TIER1_HEADERS = new Set([
  'mpn',
  'mfrpart',
  'mfrpartno',
  'mfrpartnum',
  'mfrpartnumber',
  'mfrpn',
  'mfrnum',
  'manufacturerpart',
  'manufacturerpartno',
  'manufacturerpartnum',
  'manufacturerpartnumber',
  'manufacturerpn',
  'manufacturernum',
  'mfgpart',
  'mfgpartno',
  'mfgpartnum',
  'mfgpartnumber',
  'mfgpn',
  'mfgnum',
  'manfpart',
  'manfpartno',
  'manfpartnum',
  'manfpartnumber',
  'manfpn',
  'manfnum',
  'partnumber',
  'partno',
  'partnum',
  'opn',
  'orderablepart',
  'orderablepartnumber',
]);

// Tier 2: Generic Part / Supplier Part headers
const MPN_TIER2_HEADERS = new Set([
  'part',
  'partname',
  'supplierpart',
  'supplierpartno',
  'supplierpartnum',
  'supplierpartnumber',
  'lcscpart',
  'lcscpartnum',
  'digikeypart',
  'digikeypartnumber',
  'mouserpart',
  'mouserpartnumber',
  'libref',
  'device',
]);

// Tier 3: Fallback value/comment headers when no explicit MPN column exists
const MPN_TIER3_HEADERS = new Set(['comment', 'value', 'component', 'model', 'name', 'item']);

// Bare manufacturer name column (must NEVER be chosen as MPN)
const MANUFACTURER_HEADERS = new Set([
  'manf',
  'manufacturer',
  'mfr',
  'mfg',
  'vendor',
  'brand',
  'maker',
  'supplier',
]);

const DESIGNATOR_HEADERS = new Set([
  'designator',
  'designators',
  'reference',
  'references',
  'refdes',
  'ref',
  'refs',
  'partreference',
  'componentreference',
]);

const QTY_HEADERS = new Set(['qty', 'quantity', 'count', 'amount', 'num', 'pcs']);

const FOOTPRINT_HEADERS = new Set([
  'footprint',
  'package',
  'pkg',
  'case',
  'casepackage',
  'pcbfootprint',
  'landpattern',
  'packagecase',
]);

const COMMENT_HEADERS = new Set(['description', 'desc', 'comment', 'value', 'notes', 'note']);

// Strict whitelist of standard PCB reference designator prefixes
const PASSIVE_REFDES_PREFIXES = new Set([
  'R',
  'RN',
  'RP',
  'RV',
  'RT',
  'C',
  'CP',
  'CN',
  'L',
  'FB',
  'J',
  'JP',
  'P',
  'TP',
  'FID',
  'MH',
  'H',
  'LED',
  'SW',
  'X',
  'Y',
  'BT',
  'F',
  'FU',
  'ANT',
  'NT',
  'CON',
  'CONN',
  'MTG',
  'SH',
  'MP',
]);

const ACTIVE_REFDES_PREFIXES = new Set([
  'U',
  'IC',
  'Q',
  'M',
  'D',
  'CR',
  'VR',
  'REG',
  'A',
  'K',
  'T',
  'Z',
  'E',
  'G',
]);

const ALL_REFDES_PREFIXES = new Set([...PASSIVE_REFDES_PREFIXES, ...ACTIVE_REFDES_PREFIXES]);

function isRefDesTokenWithSet(token: string, prefixSet: Set<string>): boolean {
  const cleaned = token.trim().toUpperCase();
  if (!cleaned) return false;
  const rangeMatch = cleaned.match(
    /^([A-Z]{1,4})(\d{1,4}[A-D]?)\s*(?:-|–|\.\.|~)\s*([A-Z]{0,4})(\d{1,4}[A-D]?)$/,
  );
  if (rangeMatch) {
    const p1 = rangeMatch[1];
    const p2 = rangeMatch[3];
    if (!prefixSet.has(p1)) return false;
    if (p2 && !prefixSet.has(p2)) return false;
    return true;
  }
  const singleMatch = cleaned.match(/^([A-Z]{1,4})(\d{1,4}[A-D]?)$/);
  if (!singleMatch) return false;
  const prefix = singleMatch[1];
  const digitsPart = singleMatch[2].replace(/[A-D]$/, '');
  if (!prefixSet.has(prefix)) return false;
  if (prefix === 'L' && digitsPart.length >= 4 && /^(78|79|29|49)/.test(digitsPart)) {
    return false;
  }
  return true;
}

function isLikelyRefDesCell(value: string, knownDbStems?: Set<string>): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (knownDbStems && knownDbStems.has(normalizeOpn(trimmed))) return false;
  const tokens = trimmed.split(/[,;\s]+/).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.every((tok) => isRefDesTokenWithSet(tok, ALL_REFDES_PREFIXES));
}

function isAllPassiveRefDes(designator: string): boolean {
  const trimmed = designator.trim();
  if (!trimmed || /^LINE-\d+$/i.test(trimmed)) return false;
  const tokens = trimmed.split(/[,;\s]+/).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.every((tok) => isRefDesTokenWithSet(tok, PASSIVE_REFDES_PREFIXES));
}

function isActiveIcRefDes(designator: string): boolean {
  const trimmed = designator.trim();
  if (!trimmed || /^LINE-\d+$/i.test(trimmed)) return false;
  const tokens = trimmed.split(/[,;\s]+/).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.some((tok) => isRefDesTokenWithSet(tok, ACTIVE_REFDES_PREFIXES));
}

const PASSIVE_VALUE_MPN_RE =
  /^(?:\d+(?:\.\d+)?\s*(?:R|OHM|OHMS|K|KR|KOHM|M|MR|MOHM|PF|NF|UF|µF|MF|NH|UH|µH|MH|HZ|KHZ|MHZ)(?:\s+\d+%?)?|\d+(?:\.\d+)?[RKMG]\d*|0(?:201|402|603|805|1206)|1206|1210|DNP|DNI|DO\s*NOT\s*POPULATE|NO\s*STUFF)$/i;

const PASSIVE_KEYWORD_RE =
  /(?:^|[^A-Z0-9])(RES|RESISTOR|CAP|CAPACITOR|MLCC|IND|INDUCTOR|HEADER|TESTPOINT|TEST\s*POINT|CONN|CONNECTOR|FERRITE|BEAD|FIDUCIAL|MOUNTING\s*HOLE|STANDOFF|SPACER|JUMPER|SHUNT|FUSE|CRYSTAL|XTAL|TACTILE|PUSHBUTTON|SWITCH|BATTERY\s*HOLDER|ANTENNA|NET\s*TIE|POTENTIOMETER|THERMISTOR|VARISTOR|LED)(?=$|[^A-Z0-9])/i;

const ACTIVE_IC_CUE_RE =
  /(?:^|[^A-Z0-9])(LDO|BUCK|BOOST|REGULATOR|OPAMP|OP-AMP|COMPARATOR|AMPLIFIER|CONVERTER|MOSFET|TRANSISTOR|DRIVER|MCU|MICROCONTROLLER|FPGA|ASIC|SENSOR|TRANSCEIVER|ISOLATOR|CONTROLLER|PMIC|SUPERVISOR)(?=$|[^A-Z0-9])/i;

function classifyPassiveRow(row: ParsedBomRow): { isPassive: boolean; reason: string } {
  if (row.hasExplicitDesignator && isAllPassiveRefDes(row.designator)) {
    return { isPassive: true, reason: `Passive/Mech RefDes (${row.designator})` };
  }
  if (row.hasExplicitDesignator && isActiveIcRefDes(row.designator)) {
    return { isPassive: false, reason: '' };
  }
  if (PASSIVE_VALUE_MPN_RE.test(row.rawMpn.trim())) {
    return { isPassive: true, reason: `Passive Value (${row.rawMpn.trim()})` };
  }
  const combined = `${row.rawMpn} ${row.comment}`.trim();
  if (!ACTIVE_IC_CUE_RE.test(combined)) {
    const kwMatch = combined.match(PASSIVE_KEYWORD_RE);
    if (kwMatch) {
      return { isPassive: true, reason: `Passive Keyword (${kwMatch[1].toUpperCase()})` };
    }
  }
  return { isPassive: false, reason: '' };
}

/**
 * Normalize PCB footprint / JEDEC package string to a canonical package family
 * for accurate footprint conflict detection (e.g. DIP-8 vs SOIC-8, SOT23-5 vs SOT23-3).
 */
export function normalizeFootprintFamily(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  if (!s) return null;

  const afterColon = s.includes(':') ? s.slice(s.lastIndexOf(':') + 1) : s;
  const compact = afterColon.replace(/[_\s]+/g, '-');

  const dipMatch = compact.match(/(?:^|[^A-Z])(?:P|C|S)?DIP[- ]?(\d{1,2})(?=$|[^0-9])/);
  if (dipMatch) return `DIP-${dipMatch[1]}`;
  if (/(?:^|[^A-Z])PDIP(?=$|[^A-Z0-9])/.test(compact)) return 'DIP';

  const to263 = compact.match(/TO[- ]?263[- ]?(\d)?|D2PAK[- ]?(\d)?|DDPAK[- ]?(\d)?/);
  if (to263) {
    const pins = to263[1] || to263[2] || to263[3];
    return pins ? `TO-263-${pins}` : 'TO-263';
  }
  const to252 = compact.match(/TO[- ]?252[- ]?(\d)?|(?<![A-Z0-9])DPAK[- ]?(\d)?/);
  if (to252) {
    const pins = to252[1] || to252[2];
    return pins ? `TO-252-${pins}` : 'TO-252';
  }
  const to220 = compact.match(/TO[- ]?220[- ]?(\d)?/);
  if (to220) {
    return to220[1] ? `TO-220-${to220[1]}` : 'TO-220';
  }
  if (/TO[- ]?92/.test(compact)) return 'TO-92';

  if (/SOT[- ]?223/.test(compact)) return 'SOT-223';
  if (/SOT[- ]?89/.test(compact)) return 'SOT-89';
  if (/SOT[- ]?563/.test(compact)) return 'SOT-563';

  if (/SC[- ]?70[- ]?5|SOT[- ]?353/.test(compact)) return 'SC-70-5';
  if (/SC[- ]?70[- ]?6|SOT[- ]?363/.test(compact)) return 'SC-70-6';
  if (/SC[- ]?70[- ]?3|SOT[- ]?323/.test(compact)) return 'SC-70-3';

  if (/(?:T?SOT[- ]?23[- ]?8|TSOT28)/.test(compact)) return 'SOT-23-8';
  if (/(?:T?SOT[- ]?23[- ]?6|T?SOT[- ]?26(?=$|[^0-9]))/.test(compact)) return 'SOT-23-6';
  if (/(?:T?SOT[- ]?23[- ]?5|T?SOT[- ]?25(?=$|[^0-9])|TSOP[- ]?5|SC[- ]?74A)/.test(compact))
    return 'SOT-23-5';
  if (/(?:T?SOT[- ]?23A?[- ]?3|SOT[- ]?23R?(?=$|[^0-9-]|-TAB|-R)|TO[- ]?236)/.test(compact))
    return 'SOT-23-3';

  const msop = compact.match(/(?:MSOP|VSSOP|MINISO)[- ]?(\d{1,2})/);
  if (msop) return `MSOP-${msop[1]}`;
  const tssop = compact.match(/TSSOP[- ]?(\d{1,2})/);
  if (tssop) return `TSSOP-${tssop[1]}`;
  const ssop = compact.match(/(?:^|[^T])SSOP[- ]?(\d{1,2})/);
  if (ssop) return `SSOP-${ssop[1]}`;

  const soic = compact.match(/(?:^|[^A-Z])(?:H?SOIC|H?SOP|SO)[- ]?(\d{1,2})[A-Z]?(?=$|[^0-9])/);
  if (soic) return `SOIC-${soic[1]}`;

  const son = compact.match(/(?:U?DFN|WSON|VSON|X2?SON|SON)[- ]?(\d{1,2})/);
  if (son) return `DFN/SON-${son[1]}`;
  const qfn = compact.match(/(?:V|W|U|T)?QFN[- ]?(\d{1,2})/);
  if (qfn) return `QFN-${qfn[1]}`;
  const qfp = compact.match(/(?:L|T|P)?QFP[- ]?(\d{2,3})/);
  if (qfp) return `QFP-${qfp[1]}`;

  return null;
}

export function areFootprintsCompatible(bomCanonical: string, dbCanonical: string): boolean {
  if (bomCanonical === dbCanonical) return true;
  if (
    (bomCanonical === 'TO-263' && dbCanonical.startsWith('TO-263')) ||
    (dbCanonical === 'TO-263' && bomCanonical.startsWith('TO-263'))
  ) {
    return true;
  }
  if (
    (bomCanonical === 'TO-252' && dbCanonical.startsWith('TO-252')) ||
    (dbCanonical === 'TO-252' && bomCanonical.startsWith('TO-252'))
  ) {
    return true;
  }
  return false;
}

function isLikelyFootprintToken(value: string): boolean {
  return normalizeFootprintFamily(value) !== null;
}

const TWO_DIGIT_VOLTAGE_MAP: Record<string, number> = {
  '10': 1.0,
  '12': 1.2,
  '15': 1.5,
  '18': 1.8,
  '25': 2.5,
  '28': 2.8,
  '30': 3.0,
  '33': 3.3,
  '36': 3.6,
  '50': 5.0,
};

const THREE_DIGIT_VOLTAGE_MAP: Record<string, number> = {
  '100': 1.0,
  '120': 1.2,
  '150': 1.5,
  '180': 1.8,
  '250': 2.5,
  '280': 2.8,
  '300': 3.0,
  '330': 3.3,
  '360': 3.6,
  '500': 5.0,
};

/**
 * Extract output voltage specification token from an MPN (after stripping family stem)
 * so e.g. `AMS1117-5.0`, `AP2112K-1.8TRG1`, `AP7313-18SRG-7`, `TLV70018DDCR`, `LM1117-ADJ`
 * never silently match a mismatched DB voltage option.
 */
export function extractVoltageFromMpn(rawMpn: string, matchedFamily?: string): ExtractedVoltage | null {
  const upper = rawMpn.trim().toUpperCase();
  if (!upper) return null;

  let suffix = upper;
  if (matchedFamily) {
    const famStem = matchedFamily.trim().toUpperCase().replace(/P$/, '');
    const idx = upper.indexOf(famStem);
    if (idx !== -1) {
      suffix = upper.slice(idx + famStem.length);
    }
  }

  // 1. Explicit ADJ token
  if (/(?:^|[-_\s/A-Z])ADJ(?=$|[-_\s/A-Z0-9])/.test(suffix)) {
    return { kind: 'adj', volts: null, label: 'ADJ (Adjustable)' };
  }

  // 2. Explicit decimal voltage (e.g. -3.3, -5.0, -1.8, -2.5, 3.3V, 12.0)
  const decMatch = suffix.match(/(?:^|[-_/\sA-Z])(0\.\d|1\.\d{1,2}|2\.\d{1,2}|3\.\d{1,2}|4\.\d|5\.0|9\.0|12\.0|15\.0)V?(?=$|[^0-9.])/);
  if (decMatch) {
    const volts = Number(decMatch[1]);
    if (Number.isFinite(volts)) {
      return { kind: 'fixed', volts, label: `${volts.toFixed(1)} V` };
    }
  }

  // 3. xVy notation (e.g. 1V8, 2V5, 3V3, 5V0)
  const vNotation = suffix.match(/(?:^|[-_/\sA-Z])([1-9])V([0-9])(?=$|[^0-9])/);
  if (vNotation) {
    const volts = Number(`${vNotation[1]}.${vNotation[2]}`);
    return { kind: 'fixed', volts, label: `${volts.toFixed(1)} V` };
  }

  // 4. 3-digit voltage code (e.g. CAT6219-180TD-GT3, NCP114ASN180T1G, CAT6219-330TD-GT3)
  const threeDigit = suffix.match(/(?:^|[-_/]|[A-Z]{1,3})(100|120|150|180|250|280|300|330|360|500)(?=[A-Z]|$)/);
  if (threeDigit) {
    const volts = THREE_DIGIT_VOLTAGE_MAP[threeDigit[1]];
    if (volts !== undefined) {
      return { kind: 'fixed', volts, label: `${volts.toFixed(1)} V` };
    }
  }

  // 5. Explicit higher-voltage integer after hyphen/slash (e.g. LM2596-12, AMS1117-5, LM2596-15)
  const highInt = suffix.match(/[-_/](5|12|15|24)V?(?=$|[A-Z/]|[^0-9])/);
  if (highInt) {
    const code = highInt[1];
    if (code === '12' && /^(AP73|AP21|AP22|TLV7|TPS7|NCP114|NCP500|CAT62)/.test(upper)) {
      return { kind: 'fixed', volts: 1.2, label: '1.2 V' };
    }
    const volts = Number(code);
    return { kind: 'fixed', volts, label: `${volts.toFixed(1)} V` };
  }

  // 6. 2-digit voltage code in suffix (e.g. -33, -18, -25, -50, TLV70018DDCR, NCP1117ST50T3G)
  const twoDigit = suffix.match(/(?:^|[-_/]|[A-Z]{1,2})(10|12|15|18|25|28|30|33|36|50)(?=[A-Z]|[-_/]|$)/);
  if (twoDigit) {
    const volts = TWO_DIGIT_VOLTAGE_MAP[twoDigit[1]];
    if (volts !== undefined) {
      return { kind: 'fixed', volts, label: `${volts.toFixed(1)} V` };
    }
  }

  return null;
}

export function buildBomIndexMaps(parts: BomIndexPart[]): BomIndexMaps {
  const exactMap = new Map<string, BomIndexPart>();
  const normMap = new Map<string, BomIndexPart>();
  const familyMap = new Map<string, BomIndexPart[]>();
  const knownDbStems = new Set<string>();

  const entries: BomIndexEntry[] = parts.map((part) => {
    const normOpn = normalizeOpn(part.opn);
    const normFam = normalizeOpn(part.fam);
    const normFamStem = normFam.replace(/P$/, '');
    exactMap.set(part.opn.toUpperCase(), part);
    normMap.set(normOpn, part);
    knownDbStems.add(normOpn);
    knownDbStems.add(normFam);
    if (normFamStem.length >= 4) knownDbStems.add(normFamStem);

    const famList = familyMap.get(normFam) ?? [];
    famList.push(part);
    familyMap.set(normFam, famList);

    if (normFamStem !== normFam && normFamStem.length >= 5) {
      const stemList = familyMap.get(normFamStem) ?? [];
      stemList.push(part);
      familyMap.set(normFamStem, stemList);
    }

    return { part, normOpn, normFam, normFamStem };
  });

  const isKnownDbMpn = (rawMpn: string): boolean => {
    const upper = rawMpn.trim().toUpperCase();
    if (exactMap.has(upper)) return true;
    const norm = normalizeOpn(rawMpn);
    if (norm.length < 4) return false;
    if (normMap.has(norm) || familyMap.has(norm)) return true;
    return entries.some(
      (e) =>
        (e.normFam.length >= 4 && norm.startsWith(e.normFam)) ||
        (e.normFamStem.length >= 5 && norm.startsWith(e.normFamStem)),
    );
  };

  return { exactMap, normMap, familyMap, entries, knownDbStems, isKnownDbMpn };
}

export function parseBomInput(
  rawText: string,
  options: {
    skipPassives: boolean;
    knownDbStems: Set<string>;
    isKnownDbMpn: (rawMpn: string) => boolean;
  },
): { rows: ParsedBomRow[]; meta: ParseMeta } {
  const trimmedRaw = rawText.replace(/^\uFEFF/, '');
  if (!trimmedRaw.trim()) {
    return {
      rows: [],
      meta: {
        formatLabel: 'Empty Input',
        detectedColumns: [],
        totalRawRows: 0,
        skippedPassiveCount: 0,
        skippedPassiveSample: [],
        totalIcLines: 0,
        truncatedLines: 0,
      },
    };
  }

  const delimiter = detectDelimiter(trimmedRaw);
  const grid = parseCsvRows(trimmedRaw, delimiter);

  if (grid.length === 0) {
    return {
      rows: [],
      meta: {
        formatLabel: 'Empty Input',
        detectedColumns: [],
        totalRawRows: 0,
        skippedPassiveCount: 0,
        skippedPassiveSample: [],
        totalIcLines: 0,
        truncatedLines: 0,
      },
    };
  }

  let headerRowIdx = -1;
  let mpnIdx = -1;
  let fallbackMpnIdx = -1;
  let desIdx = -1;
  let qtyIdx = -1;
  let fpIdx = -1;
  let commentIdx = -1;
  let mfgIdx = -1;

  for (let r = 0; r < Math.min(15, grid.length); r++) {
    const row = grid[r];
    if (row.length < 2) continue;

    let score = 0;
    let matchedColTypes = 0;
    let rMpnTier = 99;
    let rMpn = -1;
    let rFallbackMpn = -1;
    let rDes = -1;
    let rQty = -1;
    let rFp = -1;
    let rComment = -1;
    let rMfg = -1;

    row.forEach((cell, cIdx) => {
      const h = normalizeHeader(cell);
      if (!h) return;

      if (MANUFACTURER_HEADERS.has(h)) {
        if (rMfg === -1) {
          rMfg = cIdx;
          score += 1;
          matchedColTypes++;
        }
        return;
      }

      if (MPN_TIER1_HEADERS.has(h)) {
        if (rMpnTier > 1) {
          rMpn = cIdx;
          rMpnTier = 1;
          score += 4;
          matchedColTypes++;
        }
      } else if (MPN_TIER2_HEADERS.has(h)) {
        if (rMpnTier > 2) {
          rMpn = cIdx;
          rMpnTier = 2;
          score += 3;
          matchedColTypes++;
        }
      } else if (MPN_TIER3_HEADERS.has(h)) {
        if (rFallbackMpn === -1) {
          rFallbackMpn = cIdx;
          score += 1;
          matchedColTypes++;
        }
      }

      if (rDes === -1 && DESIGNATOR_HEADERS.has(h)) {
        rDes = cIdx;
        score += 2;
        matchedColTypes++;
      }
      if (rQty === -1 && QTY_HEADERS.has(h)) {
        rQty = cIdx;
        score += 2;
        matchedColTypes++;
      }
      if (rFp === -1 && FOOTPRINT_HEADERS.has(h)) {
        rFp = cIdx;
        score += 2;
        matchedColTypes++;
      }
      if (rComment === -1 && COMMENT_HEADERS.has(h)) {
        rComment = cIdx;
      }
    });

    if (score >= 3 && matchedColTypes >= 2 && (rMpn !== -1 || rFallbackMpn !== -1)) {
      headerRowIdx = r;
      mpnIdx = rMpn;
      fallbackMpnIdx = rFallbackMpn;
      desIdx = rDes;
      qtyIdx = rQty;
      fpIdx = rFp;
      commentIdx = rComment;
      mfgIdx = rMfg;
      break;
    }
  }

  const allRawParsed: ParsedBomRow[] = [];
  const detectedColumns: string[] = [];
  let formatLabel = 'Line-by-Line OPN List';

  if (headerRowIdx !== -1) {
    const headers = grid[headerRowIdx];
    const effectiveMpnIdx = mpnIdx !== -1 ? mpnIdx : fallbackMpnIdx;
    if (desIdx !== -1) detectedColumns.push(`Designator: "${headers[desIdx]}"`);
    if (qtyIdx !== -1) detectedColumns.push(`Qty: "${headers[qtyIdx]}"`);
    if (mfgIdx !== -1) detectedColumns.push(`Mfr: "${headers[mfgIdx]}"`);
    if (effectiveMpnIdx !== -1) detectedColumns.push(`MPN: "${headers[effectiveMpnIdx]}"`);
    if (fpIdx !== -1) detectedColumns.push(`Package: "${headers[fpIdx]}"`);
    if (headerRowIdx > 0) {
      detectedColumns.push(`Skipped ${headerRowIdx} preamble row${headerRowIdx > 1 ? 's' : ''}`);
    }

    const delimName =
      delimiter === '\t' ? 'TSV' : delimiter === ';' ? 'Semicolon CSV' : 'Standard CSV';
    formatLabel = `${delimName} (KiCad / Altium / PADS / EasyEDA Auto-Detected)`;

    for (let r = headerRowIdx + 1; r < grid.length; r++) {
      const cols = grid[r];
      const primaryVal = mpnIdx !== -1 ? (cols[mpnIdx] ?? '').trim() : '';
      const secondaryVal = fallbackMpnIdx !== -1 ? (cols[fallbackMpnIdx] ?? '').trim() : '';
      const rawMpn = primaryVal || secondaryVal;
      if (!rawMpn) continue;

      const rawDes = desIdx !== -1 ? (cols[desIdx] ?? '').trim() : '';
      const hasExplicitDesignator = rawDes.length > 0;
      const designator = hasExplicitDesignator ? rawDes : `LINE-${allRawParsed.length + 1}`;
      const qty = qtyIdx !== -1 && cols[qtyIdx] ? cols[qtyIdx].trim() : '1';
      const footprint = fpIdx !== -1 && cols[fpIdx] ? cols[fpIdx].trim() : '';
      const comment =
        commentIdx !== -1 && cols[commentIdx] && commentIdx !== effectiveMpnIdx
          ? cols[commentIdx].trim()
          : '';

      allRawParsed.push({
        lineNumber: allRawParsed.length + 1,
        designator,
        hasExplicitDesignator,
        qty,
        rawMpn,
        footprint,
        comment,
      });
    }
  } else {
    const delimName =
      delimiter === '\t'
        ? 'Headerless TSV'
        : delimiter === ';'
          ? 'Headerless Semicolon CSV'
          : 'Line-by-Line / Headerless List';
    formatLabel = delimName;
    detectedColumns.push('Auto-detected OPN tokens (headerless mode)');

    const firstCellNorm = grid[0].length === 1 ? normalizeHeader(grid[0][0]) : '';
    const startIdx =
      grid.length > 1 &&
      grid[0].length === 1 &&
      (MPN_TIER1_HEADERS.has(firstCellNorm) ||
        MPN_TIER2_HEADERS.has(firstCellNorm) ||
        MPN_TIER3_HEADERS.has(firstCellNorm))
        ? 1
        : 0;

    for (let rIdx = startIdx; rIdx < grid.length; rIdx++) {
      const cols = grid[rIdx];
      const nonEmptyCols = cols.map((c) => c.trim()).filter(Boolean);
      if (nonEmptyCols.length === 0) continue;

      if (nonEmptyCols.length === 1) {
        allRawParsed.push({
          lineNumber: allRawParsed.length + 1,
          designator: `LINE-${allRawParsed.length + 1}`,
          hasExplicitDesignator: false,
          qty: '1',
          rawMpn: nonEmptyCols[0],
          footprint: '',
          comment: '',
        });
      } else {
        let designator = `LINE-${allRawParsed.length + 1}`;
        let hasExplicitDesignator = false;
        let qty = '1';
        let qtyAssigned = false;
        let rawMpn = '';
        let footprint = '';
        const remaining: string[] = [];

        for (const val of nonEmptyCols) {
          if (!hasExplicitDesignator && isLikelyRefDesCell(val, options.knownDbStems)) {
            designator = val;
            hasExplicitDesignator = true;
          } else if (!qtyAssigned && /^\d{1,5}$/.test(val)) {
            qty = val;
            qtyAssigned = true;
          } else if (!footprint && rawMpn && isLikelyFootprintToken(val)) {
            footprint = val;
          } else if (!rawMpn) {
            if (isLikelyFootprintToken(val) && !footprint) {
              footprint = val;
            } else {
              rawMpn = val;
            }
          } else {
            remaining.push(val);
          }
        }

        if (!rawMpn && hasExplicitDesignator) {
          rawMpn = designator;
          designator = `LINE-${allRawParsed.length + 1}`;
          hasExplicitDesignator = false;
        }
        if (!rawMpn) continue;

        allRawParsed.push({
          lineNumber: allRawParsed.length + 1,
          designator,
          hasExplicitDesignator,
          qty,
          rawMpn,
          footprint: footprint || remaining[0] || '',
          comment: footprint ? remaining.join(' ') : remaining.slice(1).join(' '),
        });
      }
    }
  }

  // Smart Passive-Skip BEFORE applying the 100-IC row limit
  const icRows: ParsedBomRow[] = [];
  const skippedPassiveSample: SkippedPassiveRow[] = [];
  let skippedPassiveCount = 0;

  for (const row of allRawParsed) {
    if (options.skipPassives && !options.isKnownDbMpn(row.rawMpn)) {
      const passiveCheck = classifyPassiveRow(row);
      if (passiveCheck.isPassive) {
        skippedPassiveCount++;
        if (skippedPassiveSample.length < 8) {
          skippedPassiveSample.push({
            designator: row.designator,
            rawMpn: row.rawMpn,
            reason: passiveCheck.reason,
          });
        }
        continue;
      }
    }
    icRows.push({
      ...row,
      lineNumber: icRows.length + 1,
    });
  }

  const totalIcLines = icRows.length;
  const rows = icRows.slice(0, FREE_LINE_LIMIT);
  const truncatedLines = Math.max(0, totalIcLines - rows.length);

  return {
    rows,
    meta: {
      formatLabel,
      detectedColumns,
      totalRawRows: allRawParsed.length,
      skippedPassiveCount,
      skippedPassiveSample,
      totalIcLines,
      truncatedLines,
    },
  };
}

/**
 * Pure BOM audit engine: parses CSV/TSV/list input, matches OPNs with voltage- and footprint-aware
 * ranking, and classifies risks (voltage mismatch & footprint mismatch are both CRITICAL).
 */
export function auditBomText(
  text: string,
  partsOrMaps: BomIndexPart[] | BomIndexMaps,
  shouldSkipPassives = true,
): BomAuditResult {
  const indexMaps = Array.isArray(partsOrMaps) ? buildBomIndexMaps(partsOrMaps) : partsOrMaps;
  const { rows: parsedRows, meta } = parseBomInput(text, {
    skipPassives: shouldSkipPassives,
    knownDbStems: indexMaps.knownDbStems,
    isKnownDbMpn: indexMaps.isKnownDbMpn,
  });

  const auditedRows: AuditedBomRow[] = parsedRows.map((row) => {
    const upperMpn = row.rawMpn.trim().toUpperCase();
    const normMpn = normalizeOpn(row.rawMpn);
    const bomCanonicalFp = normalizeFootprintFamily(row.footprint);

    let matchTier: MatchTier = 'unmatched';
    let matchedPart: BomIndexPart | null = null;
    let familyVariantCount = 0;

    // 1. Exact OPN match
    const exactHit = indexMaps.exactMap.get(upperMpn);
    if (exactHit) {
      matchTier = 'exact';
      matchedPart = exactHit;
    } else if (normMpn.length >= 4) {
      // 2. Normalized OPN match (ignoring case, hyphens, punctuation)
      const normHit = indexMaps.normMap.get(normMpn);
      if (normHit) {
        matchTier = 'normalized';
        matchedPart = normHit;
      } else {
        // 3. Family prefix match
        const directFam = indexMaps.familyMap.get(normMpn);
        let candidates: BomIndexPart[] = directFam ? [...directFam] : [];

        if (candidates.length === 0) {
          const seen = new Set<string>();
          for (const e of indexMaps.entries) {
            const hit =
              (e.normFam.length >= 4 && normMpn.startsWith(e.normFam)) ||
              (e.normFamStem.length >= 5 && normMpn.startsWith(e.normFamStem)) ||
              (normMpn.length >= 5 && e.normOpn.startsWith(normMpn));
            if (hit && !seen.has(e.part.slug)) {
              seen.add(e.part.slug);
              candidates.push(e.part);
            }
          }
        }

        if (candidates.length > 0) {
          candidates.sort((a, b) => {
            const aInV = extractVoltageFromMpn(row.rawMpn, a.fam);
            const bInV = extractVoltageFromMpn(row.rawMpn, b.fam);

            const voltScore = (inV: ExtractedVoltage | null, p: BomIndexPart): number => {
              if (!inV || (p.cat !== 'ldo' && p.cat !== 'dcdc')) return 0;
              if (inV.kind === 'fixed' && p.voutFixed && p.voutV !== null) {
                return Math.abs(p.voutV - (inV.volts ?? -1)) < 0.05 ? 2 : -1;
              }
              if (inV.kind === 'adj' && !p.voutFixed) return 2;
              return -1;
            };

            const aV = voltScore(aInV, a);
            const bV = voltScore(bInV, b);
            if (aV !== bV) return bV - aV;

            const aDbFp = normalizeFootprintFamily(a.pkg);
            const bDbFp = normalizeFootprintFamily(b.pkg);
            const aFp =
              bomCanonicalFp && aDbFp && areFootprintsCompatible(bomCanonicalFp, aDbFp) ? 1 : 0;
            const bFp =
              bomCanonicalFp && bDbFp && areFootprintsCompatible(bomCanonicalFp, bDbFp) ? 1 : 0;
            if (aFp !== bFp) return bFp - aFp;

            return (
              normalizeOpn(b.fam).length - normalizeOpn(a.fam).length ||
              a.opn.localeCompare(b.opn)
            );
          });
          matchTier = 'family_prefix';
          matchedPart = candidates[0];
          familyVariantCount = candidates.length;
        }
      }
    }

    if (!matchedPart) {
      return {
        input: row,
        matchTier: 'unmatched',
        matchedPart: null,
        familyVariantCount: 0,
        voltageMismatch: null,
        footprintMismatch: null,
        riskLevel: 'UNMATCHED',
        riskBadges: [],
        hasDropInAlt: false,
      };
    }

    // 4. Voltage-aware family check (LDO / DC-DC) directly using required voutV / voutFixed
    let voltageMismatch: AuditedBomRow['voltageMismatch'] = null;
    if ((matchedPart.cat === 'ldo' || matchedPart.cat === 'dcdc') && matchTier !== 'exact') {
      const extractedV = extractVoltageFromMpn(row.rawMpn, matchedPart.fam);
      if (extractedV) {
        if (extractedV.kind === 'fixed' && extractedV.volts !== null) {
          if (matchedPart.voutFixed && matchedPart.voutV !== null) {
            if (Math.abs(matchedPart.voutV - extractedV.volts) >= 0.05) {
              voltageMismatch = {
                inputLabel: extractedV.label,
                dbLabel: `${matchedPart.voutV.toFixed(1)} V fixed`,
                note: `Input specifies ${extractedV.label} vs DB ${matchedPart.voutV.toFixed(1)} V (${matchedPart.opn}) — family match only; verify fixed Vout.`,
              };
            }
          } else if (!matchedPart.voutFixed) {
            voltageMismatch = {
              inputLabel: extractedV.label,
              dbLabel: 'Adjustable (ADJ)',
              note: `Input specifies fixed ${extractedV.label} vs adjustable DB OPN (${matchedPart.opn}) — family match only; verify fixed Vout and FB pinout.`,
            };
          }
        } else if (
          extractedV.kind === 'adj' &&
          matchedPart.voutFixed &&
          matchedPart.voutV !== null
        ) {
          voltageMismatch = {
            inputLabel: 'ADJ (Adjustable)',
            dbLabel: `${matchedPart.voutV.toFixed(1)} V fixed`,
            note: `Input specifies ADJ vs fixed ${matchedPart.voutV.toFixed(1)} V DB OPN (${matchedPart.opn}) — family match only; verify fixed Vout vs ADJ pinout.`,
          };
        }
      }
    }

    // 5. Footprint / Package conflict check
    let footprintMismatch: AuditedBomRow['footprintMismatch'] = null;
    const dbCanonicalFp = normalizeFootprintFamily(matchedPart.pkg);
    if (bomCanonicalFp && dbCanonicalFp && !areFootprintsCompatible(bomCanonicalFp, dbCanonicalFp)) {
      footprintMismatch = {
        bomFootprint: row.footprint,
        bomCanonical: bomCanonicalFp,
        dbPackage: matchedPart.pkg,
        dbCanonical: dbCanonicalFp,
      };
    }

    const riskBadges: string[] = [];
    if (matchedPart.life === 'EOL') riskBadges.push('EOL / Obsolete');
    if (matchedPart.life === 'NRND') riskBadges.push('NRND Lifecycle');
    if (footprintMismatch) riskBadges.push('FOOTPRINT MISMATCH');
    if (voltageMismatch) riskBadges.push('VOLTAGE_MISMATCH');
    if (matchedPart.ceramic === false) riskBadges.push('ESR / Non-MLCC Trap');
    if (matchedPart.crit.length > 0) {
      riskBadges.push(
        `${matchedPart.crit.length} Critical Gotcha${matchedPart.crit.length > 1 ? 's' : ''}`,
      );
    }
    if (matchTier === 'family_prefix') {
      riskBadges.push('Verify Exact OPN Suffix');
    }

    const isCritical =
      matchedPart.life === 'EOL' ||
      matchedPart.ceramic === false ||
      matchedPart.crit.length > 0 ||
      footprintMismatch !== null ||
      voltageMismatch !== null;
    const isWarning =
      matchedPart.life === 'NRND' ||
      matchTier === 'family_prefix' ||
      matchedPart.warn.length > 0;

    const riskLevel: RiskLevel = isCritical ? 'CRITICAL' : isWarning ? 'WARNING' : 'OK';
    const hasDropInAlt =
      !voltageMismatch &&
      !footprintMismatch &&
      matchedPart.alts.some((a) => a.lvl === 'LEVEL_1_CANDIDATE_DROP_IN');

    return {
      input: row,
      matchTier,
      matchedPart,
      familyVariantCount,
      voltageMismatch,
      footprintMismatch,
      riskLevel,
      riskBadges,
      hasDropInAlt,
    };
  });

  const matchedCount = auditedRows.filter((r) => r.matchedPart !== null).length;
  const eolNrndCount = auditedRows.filter(
    (r) => r.matchedPart?.life === 'EOL' || r.matchedPart?.life === 'NRND',
  ).length;
  const criticalGotchaCount = auditedRows.filter(
    (r) =>
      r.matchedPart !== null &&
      (r.matchedPart.crit.length > 0 ||
        r.matchedPart.ceramic === false ||
        r.voltageMismatch !== null ||
        r.footprintMismatch !== null),
  ).length;
  const mismatchCount = auditedRows.filter(
    (r) => r.voltageMismatch !== null || r.footprintMismatch !== null,
  ).length;
  const dropInFoundCount = auditedRows.filter((r) => r.hasDropInAlt).length;
  const anyAltFoundCount = auditedRows.filter(
    (r) => r.matchedPart !== null && r.matchedPart.alts.length > 0,
  ).length;

  const categoryCounts: Record<PartCategory, number> = {
    ldo: auditedRows.filter((r) => r.matchedPart?.cat === 'ldo').length,
    dcdc: auditedRows.filter((r) => r.matchedPart?.cat === 'dcdc').length,
    opamp: auditedRows.filter((r) => r.matchedPart?.cat === 'opamp').length,
  };

  return {
    meta,
    rows: auditedRows,
    kpis: {
      totalLines: auditedRows.length,
      matchedCount,
      eolNrndCount,
      criticalGotchaCount,
      mismatchCount,
      dropInFoundCount,
      anyAltFoundCount,
      categoryCounts,
    },
  };
}
