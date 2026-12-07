/**
 * Single Canonical Cross-Reference & Compatibility Engine Core (AUD-02, AUD-04, AUD-06).
 *
 * Pure ESM (zero Node-only or browser-only imports) shared directly by:
 *   - `pipeline/stage3_xref_engine.mjs` (static VS / ALT generation)
 *   - `web/src/lib/xref-client.ts` (CompareToolClient, CompareWorkbenchClient, PackageTrapMatrixClient, PinoutFinderClient)
 */

export const COMPATIBILITY_BADGES = {
  LEVEL_1_CANDIDATE_DROP_IN:
    'Candidate Drop-In (Verify Datasheet Before Production)',
  LEVEL_2_TUNING_REQUIRED:
    'Functional / Tuning Required (Check Passives & Ratings)',
  LEVEL_3_LAYOUT_CHANGE:
    'PCB Layout Change Required (Pinout or Package Mismatch)',
};

export const LEVEL_PRIORITY = {
  LEVEL_1_CANDIDATE_DROP_IN: 0,
  LEVEL_2_TUNING_REQUIRED: 1,
  LEVEL_3_LAYOUT_CHANGE: 2,
};

/**
 * Package pairs that share a JEDEC PCB land pattern but differ in body height/profile.
 * `package_match` remains strictly `a.package.code === b.package.code`; per AUD-02,
 * cross-package pairs can NEVER be Level 1 Candidate Drop-In (at best Level 2).
 */
export const FOOTPRINT_COMPATIBLE_PAIRS = new Set([
  'SOT-23-5|TSOT-23-5',
  'TSOT-23-5|SOT-23-5',
  'SOT-23-6|TSOT-23-6',
  'TSOT-23-6|SOT-23-6',
  'SOT-23-3|SOT-23A-3',
  'SOT-23A-3|SOT-23-3',
]);

export const OUTPUT_PIN_ROLES = new Set(['OUT', 'OUT_A', 'OUT_B', 'OUT_C', 'OUT_D']);

export const GND_EP_SET = new Set(['GND', 'THERMAL_GND_RECOMMENDED']);

export const LIFECYCLE_PENALTY = { EOL: 35, OBSOLETE: 35, NRND: 20 };

export function normalizePinName(name) {
  return String(name || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function isOpenOutput(outputType) {
  return outputType === 'open-collector' || outputType === 'open-drain';
}

export function isLifecycleRestricted(status) {
  const up = String(status || '').toUpperCase();
  return up === 'EOL' || up === 'OBSOLETE' || up === 'NRND';
}

export function normalizeEpNet(pkg) {
  if (!pkg?.exposed_pad?.present) return 'NONE';
  return pkg.exposed_pad.net === 'THERMAL_GND_RECOMMENDED' ? 'GND' : pkg.exposed_pad.net;
}

/** Role-based normalized pinout signature: `1:VIN,2:GND,...|EP:GND`. */
export function pinoutSignature(pkg) {
  const pins = [...pkg.pinout].sort((x, y) => x.pin - y.pin).map((p) => `${p.pin}:${p.role}`);
  return `${pins.join(',')}|EP:${normalizeEpNet(pkg)}`;
}

/**
 * Accurately describe an op-amp/comparator output-stage difference.
 * Only mentions external pull-up requirements when at least one part actually has an
 * open-collector/open-drain output (push-pull comparators drive both rails actively).
 */
export function describeOutputStageDifference(sA, sB) {
  const parts = [];
  const anyOpen = isOpenOutput(sA.output_type) || isOpenOutput(sB.output_type);
  if (sA.device_kind !== sB.device_kind) {
    parts.push(
      'a comparator is an uncompensated open-loop switching device (no internal Miller/dominant-pole compensation) and will oscillate or latch in a linear negative-feedback op-amp circuit, while an op-amp used as a comparator suffers slow saturation/overdrive recovery and propagation delay far worse than its slew rate implies',
    );
  }
  if (anyOpen) {
    if (sA.output_type !== sB.output_type) {
      parts.push(
        'the open-collector/open-drain output can only sink current and requires an external pull-up resistor to reach logic-high, whereas the push-pull output actively drives both rails (a pull-up tied to a different rail can back-drive a push-pull stage)',
      );
    } else {
      parts.push(
        'both outputs are open-collector/open-drain and require an external pull-up resistor sized for sink current and RC rise time',
      );
    }
  } else if (sA.device_kind !== sB.device_kind) {
    parts.push(
      'both output stages are push-pull (no pull-up resistor required), so the incompatibility is loop compensation, input clamp behavior, and switching dynamics rather than pull-up drive',
    );
  }
  return `${parts.join('; ')}.`;
}

export function vinFloorOf(part) {
  return part.category === 'opamp' ? part.specs.vs_min_v : part.specs.vin_min_v;
}

export function vinAbsMaxOf(part) {
  return part.category === 'opamp' ? part.specs.vs_abs_max_v : part.specs.vin_abs_max_v;
}

export function dcdcNominalVout(specs) {
  if (specs.vout_nom_v && Number.isFinite(specs.vout_nom_v.value)) {
    return { value: specs.vout_nom_v.value, page: specs.vout_nom_v.page, basis: 'vout_nom_v' };
  }
  return {
    value: (specs.vout_min_v.value + specs.vout_max_v.value) / 2,
    page: specs.vout_min_v.page,
    basis: 'midpoint of vout_min_v/vout_max_v',
  };
}

export function fmtNum(val, maxDecimals = 3) {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  if (Math.abs(val) >= 1000 && Number.isInteger(val)) {
    return String(val);
  }
  const rounded = Number(val.toFixed(maxDecimals));
  return String(rounded);
}

export function fmtCited(cited, suffix = '', fallback = 'Not specified') {
  if (!cited || typeof cited.value !== 'number' || !Number.isFinite(cited.value)) {
    return fallback;
  }
  const unitPart = suffix ? ` ${suffix}` : '';
  return `${fmtNum(cited.value)}${unitPart} (p.${cited.page})`;
}

export function fmtRange(minCited, maxCited, unit) {
  if (!minCited || !maxCited) return 'Not specified';
  const pageNote =
    minCited.page === maxCited.page
      ? `p.${minCited.page}`
      : `p.${minCited.page}/p.${maxCited.page}`;
  return `${fmtNum(minCited.value)} to ${fmtNum(maxCited.value)} ${unit} (${pageNote})`;
}

export function fmtEsrWindow(specs) {
  const minE = specs.esr_min_ohm;
  const maxE = specs.esr_max_ohm;
  if (minE && maxE) {
    const pNote =
      minE.page === maxE.page ? `p.${minE.page}` : `p.${minE.page}/p.${maxE.page}`;
    return `${fmtNum(minE.value)}–${fmtNum(maxE.value)} Ω (${pNote})`;
  }
  if (minE) return `>= ${fmtNum(minE.value)} Ω (p.${minE.page})`;
  if (maxE) return `<= ${fmtNum(maxE.value)} Ω (p.${maxE.page})`;
  return specs.ceramic_cap_stable
    ? 'Low-ESR MLCC compatible'
    : 'See datasheet ESR curve';
}

export function compareHigherBetter(aVal, bVal, relTieTol = 0.03) {
  if (aVal === null || aVal === undefined || !Number.isFinite(aVal)) {
    return bVal !== null && bVal !== undefined && Number.isFinite(bVal) ? 'B' : 'CONTEXT';
  }
  if (bVal === null || bVal === undefined || !Number.isFinite(bVal)) return 'A';
  const maxAbs = Math.max(Math.abs(aVal), Math.abs(bVal), 1e-9);
  if (Math.abs(aVal - bVal) / maxAbs <= relTieTol) return 'TIE';
  return aVal > bVal ? 'A' : 'B';
}

export function compareLowerBetter(aVal, bVal, relTieTol = 0.03) {
  if (aVal === null || aVal === undefined || !Number.isFinite(aVal)) {
    return bVal !== null && bVal !== undefined && Number.isFinite(bVal) ? 'B' : 'CONTEXT';
  }
  if (bVal === null || bVal === undefined || !Number.isFinite(bVal)) return 'A';
  const maxAbs = Math.max(Math.abs(aVal), Math.abs(bVal), 1e-9);
  if (Math.abs(aVal - bVal) / maxAbs <= relTieTol) return 'TIE';
  return aVal < bVal ? 'A' : 'B';
}

/**
 * Winner for voltage range [min, max]: A wins ONLY if A strictly covers B's full span
 * (minA <= minB && maxA >= maxB) and is wider on at least one end; B wins symmetrically;
 * identical ranges tie; crossing ranges return 'CONTEXT'.
 */
export function compareVoltageRangeCoverage(minA, maxA, minB, maxB) {
  const tolMin = 0.02;
  const tolMax = Math.max(Math.max(maxA, maxB) * 0.01, 0.05);
  const sameMin = Math.abs(minA - minB) <= tolMin;
  const sameMax = Math.abs(maxA - maxB) <= tolMax;
  if (sameMin && sameMax) return 'TIE';
  const aCoversB = minA <= minB + tolMin && maxA >= maxB - tolMax;
  const bCoversA = minB <= minA + tolMin && maxB >= maxA - tolMax;
  if (aCoversB && !bCoversA) return 'A';
  if (bCoversA && !aCoversB) return 'B';
  return 'CONTEXT';
}

/**
 * Combined CMRR (higher better) & Input Noise (lower better) winner:
 * A wins only if A is better-or-tie on both populated metrics and strictly better on at least one.
 */
export function compareCmrrAndNoise(sA, sB) {
  const cmrrW = compareHigherBetter(sA.cmrr_typ_db?.value, sB.cmrr_typ_db?.value);
  const noiseW = compareLowerBetter(
    sA.input_noise_nv_rt_hz?.value,
    sB.input_noise_nv_rt_hz?.value,
  );
  const hasCmrr = sA.cmrr_typ_db && sB.cmrr_typ_db;
  const hasNoise = sA.input_noise_nv_rt_hz && sB.input_noise_nv_rt_hz;
  if (!hasCmrr && !hasNoise) return 'CONTEXT';
  if (hasCmrr && !hasNoise) return cmrrW;
  if (!hasCmrr && hasNoise) return noiseW;
  if (cmrrW === 'TIE' && noiseW === 'TIE') return 'TIE';
  if ((cmrrW === 'A' || cmrrW === 'TIE') && (noiseW === 'A' || noiseW === 'TIE')) return 'A';
  if ((cmrrW === 'B' || cmrrW === 'TIE') && (noiseW === 'B' || noiseW === 'TIE')) return 'B';
  return 'CONTEXT';
}

export function normalizeVsPair(slug1, slug2) {
  if (slug1 === slug2) {
    throw new Error(`Cannot compare identical slug '${slug1}' against itself.`);
  }
  const [partA, partB] = slug1 < slug2 ? [slug1, slug2] : [slug2, slug1];
  return {
    part_a_slug: partA,
    part_b_slug: partB,
    slug: `${partA}-vs-${partB}`,
  };
}

export function isFootprintCompatible(codeA, codeB) {
  if (codeA === codeB) return true;
  return FOOTPRINT_COMPATIBLE_PAIRS.has(`${codeA}|${codeB}`);
}

export function evaluateExposedPad(pkgA, pkgB) {
  const epA = pkgA.exposed_pad;
  const epB = pkgB.exposed_pad;
  if (!epA.present && !epB.present) {
    return {
      match: true,
      caution: false,
      status: 'MATCH',
      note: 'Neither package has an exposed thermal pad or electrical tab.',
    };
  }
  if (epA.present !== epB.present) {
    return {
      match: false,
      caution: false,
      status: 'MISMATCH',
      note: `Exposed thermal pad/tab mismatch (${pkgA.code}: ${epA.present ? epA.net : 'NONE'} vs ${pkgB.code}: ${epB.present ? epB.net : 'NONE'}); PCB land pattern & solder-mask change required.`,
    };
  }
  if (epA.net === epB.net) {
    return {
      match: true,
      caution: false,
      status: 'MATCH',
      note: `Both exposed thermal pads/tabs connect to ${epA.net}.`,
    };
  }
  if (GND_EP_SET.has(epA.net) && GND_EP_SET.has(epB.net)) {
    return {
      match: true,
      caution: true,
      status: 'CAUTION',
      note: `Both exposed pads tie to ground (${epA.net} vs ${epB.net}); confirm thermal via stitching to PCB GND plane.`,
    };
  }
  return {
    match: false,
    caution: false,
    status: 'MISMATCH',
    note: `CRITICAL SHORT-CIRCUIT HAZARD: Exposed thermal pad/tab net conflict (${epA.net} vs ${epB.net}) — direct swap will short power rails.`,
  };
}

export function evaluateSinglePin(partA, partB, pinNum, pinA, pinB) {
  if (!pinA || !pinB) {
    return {
      pin: pinNum,
      part_a_name: pinA ? pinA.name : '— (No Pin)',
      part_a_role: pinA ? pinA.role : 'NONE',
      part_b_name: pinB ? pinB.name : '— (No Pin)',
      part_b_role: pinB ? pinB.role : 'NONE',
      status: 'MISMATCH',
      note: `Package pin-count mismatch (${partA.package.pin_count}-pin ${partA.package.code} vs ${partB.package.pin_count}-pin ${partB.package.code}).`,
      roleEquivalent: false,
      hardMismatch: true,
      pin4NcBypass: false,
      enPolarityDiff: false,
    };
  }

  const rA = pinA.role;
  const rB = pinB.role;

  // Exact role match (with electrical caveats checked below)
  if (rA === rB) {
    // PinRole === 'OTHER': only MATCH if normalized pin names match; otherwise hard MISMATCH
    if (rA === 'OTHER') {
      const normA = normalizePinName(pinA.name);
      const normB = normalizePinName(pinB.name);
      if (normA && normA === normB) {
        return {
          pin: pinNum,
          part_a_name: pinA.name,
          part_a_role: rA,
          part_b_name: pinB.name,
          part_b_role: rB,
          status: 'MATCH',
          note: `Matching specialized pin (${pinA.name} / ${pinB.name}, role OTHER); verify pin electrical threshold in both datasheets.`,
          roleEquivalent: true,
          hardMismatch: false,
          pin4NcBypass: false,
          enPolarityDiff: false,
        };
      }
      return {
        pin: pinNum,
        part_a_name: pinA.name,
        part_a_role: rA,
        part_b_name: pinB.name,
        part_b_role: rB,
        status: 'MISMATCH',
        note: `PINOUT CONFLICT on specialized pin ${pinNum}: ${partA.opn} assigns ${pinA.name} (OTHER) whereas ${partB.opn} assigns ${pinB.name} (OTHER) — incompatible auxiliary functions require PCB modification.`,
        roleEquivalent: false,
        hardMismatch: true,
        pin4NcBypass: false,
        enPolarityDiff: false,
      };
    }

    // Check EN polarity inversion
    if (
      rA === 'EN' &&
      (partA.category === 'ldo' || partA.category === 'dcdc') &&
      (partB.category === 'ldo' || partB.category === 'dcdc')
    ) {
      const enA = partA.specs.en_active_high;
      const enB = partB.specs.en_active_high;
      if (enA !== null && enB !== null && enA !== enB) {
        return {
          pin: pinNum,
          part_a_name: pinA.name,
          part_a_role: rA,
          part_b_name: pinB.name,
          part_b_role: rB,
          status: 'CAUTION',
          note: `Enable polarity inverted: ${partA.opn} is ${enA ? 'Active-High' : 'Active-Low'} while ${partB.opn} is ${enB ? 'Active-High' : 'Active-Low'}.`,
          roleEquivalent: true,
          hardMismatch: false,
          pin4NcBypass: false,
          enPolarityDiff: true,
        };
      }
    }

    // Check Adjustable LDO ADJ pin when reference voltage Vref (vout_v) differs > 2%
    if (
      partA.category === 'ldo' &&
      partB.category === 'ldo' &&
      rA === 'ADJ' &&
      !partA.specs.vout_fixed &&
      !partB.specs.vout_fixed
    ) {
      const vrefA = partA.specs.vout_v?.value;
      const vrefB = partB.specs.vout_v?.value;
      if (
        typeof vrefA === 'number' &&
        typeof vrefB === 'number' &&
        Math.abs(vrefA - vrefB) / Math.max(Math.abs(vrefA), Math.abs(vrefB), 1e-9) > 0.02
      ) {
        return {
          pin: pinNum,
          part_a_name: pinA.name,
          part_a_role: rA,
          part_b_name: pinB.name,
          part_b_role: rB,
          status: 'CAUTION',
          note: `Adjustable LDO reference voltage Vref differs (${fmtNum(vrefA)} V vs ${fmtNum(vrefB)} V): recalculate external R1/R2 divider to maintain target VOUT.`,
          roleEquivalent: true,
          hardMismatch: false,
          pin4NcBypass: false,
          enPolarityDiff: false,
        };
      }
    }

    // Check Op-Amp vs Comparator or output-stage difference on output pins
    if (
      partA.category === 'opamp' &&
      partB.category === 'opamp' &&
      OUTPUT_PIN_ROLES.has(rA) &&
      (partA.specs.output_type !== partB.specs.output_type ||
        partA.specs.device_kind !== partB.specs.device_kind)
    ) {
      const kindMismatch = partA.specs.device_kind !== partB.specs.device_kind;
      return {
        pin: pinNum,
        part_a_name: pinA.name,
        part_a_role: rA,
        part_b_name: pinB.name,
        part_b_role: rB,
        status: kindMismatch ? 'MISMATCH' : 'CAUTION',
        note: `CRITICAL OUTPUT STAGE DIFFERENCE: ${partA.opn} is ${partA.specs.device_kind} (${partA.specs.output_type}) vs ${partB.opn} ${partB.specs.device_kind} (${partB.specs.output_type}); ${describeOutputStageDifference(partA.specs, partB.specs)}`,
        roleEquivalent: !kindMismatch,
        hardMismatch: kindMismatch,
        pin4NcBypass: false,
        enPolarityDiff: false,
      };
    }

    // Check DC-DC FB pin when one is fixed and one is adjustable or Vref differs
    if (partA.category === 'dcdc' && partB.category === 'dcdc' && rA === 'FB') {
      if (partA.specs.vout_fixed !== partB.specs.vout_fixed) {
        return {
          pin: pinNum,
          part_a_name: pinA.name,
          part_a_role: rA,
          part_b_name: pinB.name,
          part_b_role: rB,
          status: 'CAUTION',
          note: `Feedback network difference: one device has fixed internal divider while the other requires external R1/R2 feedback resistors (PCB divider footprint change).`,
          roleEquivalent: false,
          hardMismatch: false,
          pin4NcBypass: false,
          enPolarityDiff: false,
        };
      }
      if (
        partA.specs.vref_v &&
        partB.specs.vref_v &&
        Math.abs(partA.specs.vref_v.value - partB.specs.vref_v.value) /
          Math.max(partA.specs.vref_v.value, partB.specs.vref_v.value) >
          0.02
      ) {
        return {
          pin: pinNum,
          part_a_name: pinA.name,
          part_a_role: rA,
          part_b_name: pinB.name,
          part_b_role: rB,
          status: 'CAUTION',
          note: `Reference voltage differs (${partA.specs.vref_v.value} V vs ${partB.specs.vref_v.value} V): recalculate external R1/R2 divider to maintain target VOUT.`,
          roleEquivalent: true,
          hardMismatch: false,
          pin4NcBypass: false,
          enPolarityDiff: false,
        };
      }
    }

    return {
      pin: pinNum,
      part_a_name: pinA.name,
      part_a_role: rA,
      part_b_name: pinB.name,
      part_b_role: rB,
      status: 'MATCH',
      note:
        pinA.name === pinB.name
          ? `Identical pin assignment (${pinA.name} / ${rA}).`
          : `Functionally identical ${rA} pin (${pinA.name} vs ${pinB.name}).`,
      roleEquivalent: true,
      hardMismatch: false,
      pin4NcBypass: false,
      enPolarityDiff: false,
    };
  }

  // Op-amp rail naming equivalences (GND <-> VEE, VIN <-> VCC)
  if (partA.category === 'opamp' && partB.category === 'opamp') {
    const negRails = new Set(['GND', 'VEE']);
    const posRails = new Set(['VIN', 'VCC']);
    if (negRails.has(rA) && negRails.has(rB)) {
      return {
        pin: pinNum,
        part_a_name: pinA.name,
        part_a_role: rA,
        part_b_name: pinB.name,
        part_b_role: rB,
        status: 'MATCH',
        note: `Negative supply rail equivalent (${pinA.name}/${rA} vs ${pinB.name}/${rB}); verify split-rail vs single-supply voltage bounds.`,
        roleEquivalent: true,
        hardMismatch: false,
        pin4NcBypass: false,
        enPolarityDiff: false,
      };
    }
    if (posRails.has(rA) && posRails.has(rB)) {
      return {
        pin: pinNum,
        part_a_name: pinA.name,
        part_a_role: rA,
        part_b_name: pinB.name,
        part_b_role: rB,
        status: 'MATCH',
        note: `Positive supply rail equivalent (${pinA.name}/${rA} vs ${pinB.name}/${rB}); verify Vs,max rating.`,
        roleEquivalent: true,
        hardMismatch: false,
        pin4NcBypass: false,
        enPolarityDiff: false,
      };
    }
  }

  // LDO SOT-23-5 / TSOT-23-5 Pin 4 NC <-> BYPASS rule (AUD-02/AUD-04)
  if (
    partA.category === 'ldo' &&
    partB.category === 'ldo' &&
    pinNum === 4 &&
    ((rA === 'NC' && rB === 'BYPASS') || (rA === 'BYPASS' && rB === 'NC'))
  ) {
    return {
      pin: pinNum,
      part_a_name: pinA.name,
      part_a_role: rA,
      part_b_name: pinB.name,
      part_b_role: rB,
      status: 'CAUTION',
      note: `Pin 4 differs (${pinA.name}/${rA} vs ${pinB.name}/${rB}): safe only if PCB leaves Pin 4 floating or decoupled via 10 nF to GND; if PCB ties NC pin directly to GND/VIN, trace cut is mandatory.`,
      roleEquivalent: false,
      hardMismatch: false,
      pin4NcBypass: true,
      enPolarityDiff: false,
    };
  }

  // LDO fixed 1117 family Pin 1 ADJ vs GND naming normalization when BOTH are fixed output
  if (
    partA.category === 'ldo' &&
    partB.category === 'ldo' &&
    partA.specs.vout_fixed &&
    partB.specs.vout_fixed &&
    ((rA === 'GND' && rB === 'ADJ') || (rA === 'ADJ' && rB === 'GND'))
  ) {
    return {
      pin: pinNum,
      part_a_name: pinA.name,
      part_a_role: rA,
      part_b_name: pinB.name,
      part_b_role: rB,
      status: 'CAUTION',
      note: `Fixed-voltage variant ground reference (${pinA.name}/${rA} vs ${pinB.name}/${rB}); confirm Pin 1 ties directly to GND with no divider resistors.`,
      roleEquivalent: true,
      hardMismatch: false,
      pin4NcBypass: false,
      enPolarityDiff: false,
    };
  }

  // DC-DC fixed VOUT sense vs adjustable FB on same pin
  if (
    partA.category === 'dcdc' &&
    partB.category === 'dcdc' &&
    ((rA === 'FB' && rB === 'VOUT') || (rA === 'VOUT' && rB === 'FB'))
  ) {
    return {
      pin: pinNum,
      part_a_name: pinA.name,
      part_a_role: rA,
      part_b_name: pinB.name,
      part_b_role: rB,
      status: 'CAUTION',
      note: `Output sense pin differs (${pinA.name}/${rA} vs ${pinB.name}/${rB}): adjustable variant requires R1/R2 divider footprint whereas fixed variant senses VOUT directly.`,
      roleEquivalent: false,
      hardMismatch: false,
      pin4NcBypass: false,
      enPolarityDiff: false,
    };
  }

  // Otherwise hard pinout mismatch (requires PCB layout change)
  return {
    pin: pinNum,
    part_a_name: pinA.name,
    part_a_role: rA,
    part_b_name: pinB.name,
    part_b_role: rB,
    status: 'MISMATCH',
    note: `PINOUT CONFLICT on Pin ${pinNum}: ${partA.opn} assigns ${pinA.name} (${rA}) whereas ${partB.opn} assigns ${pinB.name} (${rB}) — direct drop-in risks rail short or IC destruction.`,
    roleEquivalent: false,
    hardMismatch: true,
    pin4NcBypass: false,
    enPolarityDiff: false,
  };
}

/**
 * Deterministic compatibility engine enforcing AUD-02 & AUD-04 rules.
 *
 * When `directional === false` (default, used for symmetric 1:1 `/en/vs/` and web comparator),
 * downgrades in either direction (A->B or B->A) trigger Level 2 cautions, guaranteeing A<->B symmetry.
 * When `directional === true` (via `evaluateReplacement(target, cand)` for `/en/alt/` hubs),
 * strictly superior upgrades are NOT falsely penalized into Level 2, while downgrades ARE penalized.
 * When `allowCrossCategory === true` (used by freeform web comparators), cross-category pairs
 * return Level 3 cleanly instead of throwing.
 */
export function evaluateCompatibility(
  partA,
  partB,
  { directional = false, allowCrossCategory = false } = {},
) {
  const sameCategory = partA.category === partB.category;
  if (!sameCategory && !allowCrossCategory) {
    throw new Error(
      `Cross-category comparison unsupported (${partA.opn}:${partA.category} vs ${partB.opn}:${partB.category}).`,
    );
  }

  const pkgA = partA.package;
  const pkgB = partB.package;
  const packageMatch = pkgA.code === pkgB.code;
  const footprintCompatible = isFootprintCompatible(pkgA.code, pkgB.code);
  const pinCountMatch = pkgA.pin_count === pkgB.pin_count;

  const epEval = evaluateExposedPad(pkgA, pkgB);
  const exposedPadMatch = epEval.match;

  const mapA = new Map(pkgA.pinout.map((p) => [p.pin, p]));
  const mapB = new Map(pkgB.pinout.map((p) => [p.pin, p]));
  const maxPins = Math.max(pkgA.pin_count, pkgB.pin_count);

  const pinDiff = [];
  let hardPinMismatch = false;
  let hasPin4NcBypass = false;
  let hasEnPolarityDiff = false;
  let allRolesEquivalent = pinCountMatch;

  for (let pin = 1; pin <= maxPins; pin++) {
    const res = evaluateSinglePin(partA, partB, pin, mapA.get(pin), mapB.get(pin));
    pinDiff.push({
      pin: res.pin,
      part_a_name: res.part_a_name,
      part_a_role: res.part_a_role,
      part_b_name: res.part_b_name,
      part_b_role: res.part_b_role,
      status: res.status,
      note: res.note,
    });
    if (res.hardMismatch) hardPinMismatch = true;
    if (res.pin4NcBypass) hasPin4NcBypass = true;
    if (res.enPolarityDiff) hasEnPolarityDiff = true;
    if (!res.roleEquivalent) allRolesEquivalent = false;
  }

  const isOpampVsComparator =
    sameCategory &&
    partA.category === 'opamp' &&
    partA.specs.device_kind !== partB.specs.device_kind;
  // Cross-category and Op-Amp vs Comparator MUST NEVER report pinout_exact_match = true
  const pinoutExactMatch =
    sameCategory && pinCountMatch && allRolesEquivalent && !isOpampVsComparator;

  const swapRisks = [];
  const level3Reasons = [];
  const level2Reasons = [];

  if (!sameCategory) {
    level3Reasons.push(`cross-category (${partA.category} vs ${partB.category})`);
    swapRisks.push(
      `CRITICAL CATEGORY MISMATCH: ${partA.opn} (${partA.category.toUpperCase()}) and ${partB.opn} (${partB.category.toUpperCase()}) belong to different IC families and are not direct substitutes.`,
    );
  }

  // Structural / Physical Layout checks (Level 3 triggers)
  if (!pinCountMatch || !footprintCompatible) {
    const msg = `CRITICAL PACKAGE MISMATCH: ${partA.opn} uses ${pkgA.code} (${pkgA.pin_count}-pin, ${pkgA.mfg_package_code}) while ${partB.opn} uses ${pkgB.code} (${pkgB.pin_count}-pin, ${pkgB.mfg_package_code}); PCB footprint redesign is mandatory.`;
    level3Reasons.push('package/footprint mismatch');
    swapRisks.push(msg);
  } else if (!packageMatch && footprintCompatible) {
    // AUD-02: different package codes can NEVER be Level 1 Candidate Drop-In, even when
    // the JEDEC land pattern is shared (e.g. TSOT-23-5 vs SOT-23-5).
    level2Reasons.push(
      `package code differs (${pkgA.code} vs ${pkgB.code}; same land pattern, different body profile)`,
    );
    swapRisks.push(
      `CAUTION PACKAGE HEIGHT/PROFILE: ${partA.opn} (${pkgA.code}) vs ${partB.opn} (${pkgB.code}) share the same JEDEC land pattern pitch, but thin-profile TSOT (~1.0 mm) vs standard SOT (~1.45 mm) differs in body height; verify enclosure Z-clearance, SMT nozzle height, and solder fillet spec.`,
    );
  }

  if (pkgA.pinout_view !== pkgB.pinout_view) {
    swapRisks.push(
      `CAUTION DATASHEET VIEW ORIENTATION: ${partA.opn} pinout is drawn ${pkgA.pinout_view} (p.${pkgA.pinout_source_page}) while ${partB.opn} is drawn ${pkgB.pinout_view} (p.${pkgB.pinout_source_page}); double-check Pin 1 index mirroring in CAD footprints.`,
    );
  }

  if (hardPinMismatch && !isOpampVsComparator) {
    const conflicts = pinDiff
      .filter((d) => d.status === 'MISMATCH')
      .map((d) => `Pin ${d.pin} (${d.part_a_role} vs ${d.part_b_role})`)
      .join(', ');
    level3Reasons.push(`pinout mismatch on ${conflicts}`);
    swapRisks.push(
      `CRITICAL PINOUT CONFLICT: Incompatible pin assignments on ${conflicts}. Soldering ${partB.opn} onto a ${partA.opn} footprint (or vice versa) without rerouting copper can short VIN/VOUT/GND and permanently damage the board.`,
    );
  } else if (hardPinMismatch && isOpampVsComparator) {
    const nonOutputConflicts = pinDiff
      .filter((d) => d.status === 'MISMATCH' && !OUTPUT_PIN_ROLES.has(d.part_a_role))
      .map((d) => `Pin ${d.pin} (${d.part_a_role} vs ${d.part_b_role})`);
    if (nonOutputConflicts.length > 0) {
      level3Reasons.push(`pinout mismatch on ${nonOutputConflicts.join(', ')}`);
      swapRisks.push(
        `CRITICAL PINOUT CONFLICT: Incompatible pin assignments on ${nonOutputConflicts.join(', ')} in addition to the op-amp vs comparator class conflict.`,
      );
    }
  }

  if (!exposedPadMatch) {
    level3Reasons.push('exposed pad / thermal tab net mismatch');
    swapRisks.push(epEval.note);
  } else if (epEval.caution) {
    swapRisks.push(`CAUTION EXPOSED PAD: ${epEval.note}`);
  }

  if (hasPin4NcBypass) {
    level2Reasons.push('Pin 4 NC vs BYPASS difference');
    swapRisks.push(
      `HIGH PIN 4 (NC vs BYPASS/NR) CHECK: One device uses Pin 4 as an internal bandgap bypass/noise-reduction node while the other is NC. Verify Pin 4 is NOT tied to GND or VIN on the existing PCB before swapping; add a 10 nF bypass cap if low noise is required.`,
    );
  }

  if (hasEnPolarityDiff) {
    level2Reasons.push('Enable (EN) polarity inversion');
    swapRisks.push(
      `CRITICAL ENABLE POLARITY: Active-High vs Active-Low EN pin mismatch — existing MCU GPIO or pull-up/pull-down resistor will invert regulator ON/OFF state.`,
    );
  }

  // Category-specific electrical & stability rules (same-category pairs only)
  if (sameCategory && partA.category === 'ldo') {
    const sA = partA.specs;
    const sB = partB.specs;

    // Fixed-vs-adjustable or fixed Vout rail mismatch (> 0.05 V) -> LEVEL_3_LAYOUT_CHANGE
    // Adjustable-vs-adjustable Vref (vout_v) mismatch (> 2%) -> LEVEL_2_TUNING_REQUIRED
    if (sA.vout_fixed !== sB.vout_fixed) {
      level3Reasons.push('fixed vs adjustable LDO feedback configuration mismatch');
      swapRisks.push(
        `CRITICAL OUTPUT CONFIGURATION MISMATCH: ${partA.opn} is ${sA.vout_fixed ? `fixed ${sA.vout_v.value} V` : `adjustable (Vref=${sA.vout_v.value} V)`} (p.${sA.vout_v.page}) whereas ${partB.opn} is ${sB.vout_fixed ? `fixed ${sB.vout_v.value} V` : `adjustable (Vref=${sB.vout_v.value} V)`} (p.${sB.vout_v.page}); PCB resistor-divider footprint change is required.`,
      );
    } else if (sA.vout_fixed && sB.vout_fixed && Math.abs(sA.vout_v.value - sB.vout_v.value) > 0.05) {
      level3Reasons.push(
        `fixed LDO output voltage rail mismatch (${fmtNum(sA.vout_v.value)} V vs ${fmtNum(sB.vout_v.value)} V)`,
      );
      swapRisks.push(
        `CRITICAL OUTPUT VOLTAGE RAIL MISMATCH: ${partA.opn} is a fixed ${fmtNum(sA.vout_v.value)} V LDO (p.${sA.vout_v.page}) vs ${partB.opn} at fixed ${fmtNum(sB.vout_v.value)} V (p.${sB.vout_v.page}); swapping delivers the wrong rail voltage and risks damaging downstream loads.`,
      );
    } else if (
      !sA.vout_fixed &&
      !sB.vout_fixed &&
      Math.abs(sA.vout_v.value - sB.vout_v.value) /
        Math.max(Math.abs(sA.vout_v.value), Math.abs(sB.vout_v.value), 1e-9) >
        0.02
    ) {
      level2Reasons.push(
        `adjustable LDO reference voltage Vref differs (${fmtNum(sA.vout_v.value)} V vs ${fmtNum(sB.vout_v.value)} V)`,
      );
      swapRisks.push(
        `HIGH VREF MISMATCH (ADJUSTABLE LDO): Internal reference Vref differs (${partA.opn}: ${fmtNum(sA.vout_v.value)} V p.${sA.vout_v.page} vs ${partB.opn}: ${fmtNum(sB.vout_v.value)} V p.${sB.vout_v.page}); dropping in without recalculating external R1/R2 feedback resistors will regulate to the wrong output voltage.`,
      );
    }

    // Ceramic capacitor stability & Min Cout (>= 2.0x)
    const ceramicDowngrade = directional
      ? sA.ceramic_cap_stable && !sB.ceramic_cap_stable
      : sA.ceramic_cap_stable !== sB.ceramic_cap_stable;
    if (ceramicDowngrade) {
      level2Reasons.push('ceramic output capacitor ESR stability difference');
      const nonCer = sA.ceramic_cap_stable ? partB : partA;
      const cer = sA.ceramic_cap_stable ? partA : partB;
      swapRisks.push(
        `CRITICAL CAPACITOR ESR OSCILLATION RISK: ${cer.opn} is stable with low-ESR ceramic MLCCs (>= ${cer.specs.min_cout_uf.value} µF, p.${cer.specs.min_cout_uf.page}), whereas ${nonCer.opn} is NOT ceramic-cap stable (ESR window: ${fmtEsrWindow(nonCer.specs)}). Using an ultra-low-ESR MLCC on ${nonCer.opn} can trigger control-loop oscillation.`,
      );
    } else if (directional && !sA.ceramic_cap_stable && sB.ceramic_cap_stable) {
      swapRisks.push(
        `INFO CAPACITOR UPGRADE: ${partB.opn} is ceramic MLCC stable (>= ${sB.min_cout_uf.value} µF, p.${sB.min_cout_uf.page}); confirm any legacy high-ESR tantalum output capacitor remains within ${partB.opn}'s upper ESR limit (${fmtEsrWindow(sB)}).`,
      );
    }

    const coutTriggered = directional
      ? sB.min_cout_uf.value / Math.max(sA.min_cout_uf.value, 0.01) >= 2.0
      : Math.max(sA.min_cout_uf.value, sB.min_cout_uf.value) /
          Math.max(Math.min(sA.min_cout_uf.value, sB.min_cout_uf.value), 0.01) >=
        2.0;
    if (coutTriggered) {
      const coutRatio = directional
        ? sB.min_cout_uf.value / Math.max(sA.min_cout_uf.value, 0.01)
        : Math.max(sA.min_cout_uf.value, sB.min_cout_uf.value) /
          Math.max(Math.min(sA.min_cout_uf.value, sB.min_cout_uf.value), 0.01);
      level2Reasons.push(`minimum output capacitance requirement differs ${fmtNum(coutRatio, 1)}x`);
      swapRisks.push(
        `CAUTION OUTPUT CAPACITANCE: Minimum Cout differs by ${fmtNum(coutRatio, 1)}x (${partA.opn}: ${sA.min_cout_uf.value} µF p.${sA.min_cout_uf.page} vs ${partB.opn}: ${sB.min_cout_uf.value} µF p.${sB.min_cout_uf.page}); account for MLCC DC-bias derating.`,
      );
    }

    // Numeric ESR window overlap check whenever BOTH parts publish numeric ESR bounds
    const hasBoundsA = !!(sA.esr_min_ohm || sA.esr_max_ohm);
    const hasBoundsB = !!(sB.esr_min_ohm || sB.esr_max_ohm);
    if (hasBoundsA && hasBoundsB) {
      const loA = sA.esr_min_ohm?.value ?? 0;
      const hiA = sA.esr_max_ohm?.value ?? Number.POSITIVE_INFINITY;
      const loB = sB.esr_min_ohm?.value ?? 0;
      const hiB = sB.esr_max_ohm?.value ?? Number.POSITIVE_INFINITY;
      if (Math.max(loA, loB) > Math.min(hiA, hiB)) {
        level2Reasons.push('output capacitor ESR stability windows do not overlap');
        swapRisks.push(
          `CRITICAL ESR STABILITY WINDOW: ${partA.opn} (${fmtEsrWindow(sA)}) and ${partB.opn} (${fmtEsrWindow(sB)}) have non-overlapping ESR stability windows — no single output capacitor satisfies both parts.`,
        );
      }
    } else if (!sA.ceramic_cap_stable && !sB.ceramic_cap_stable && hasBoundsA !== hasBoundsB) {
      const unpub = hasBoundsA ? partB : partA;
      level2Reasons.push('ESR-constrained output capacitor window unverified on one part');
      swapRisks.push(
        `CAUTION ESR STABILITY WINDOW: Both parts are ESR-constrained, but ${unpub.opn} omits explicit numeric ESR bounds (${fmtEsrWindow(sA)} vs ${fmtEsrWindow(sB)}); verify the datasheet ESR-vs-Iout curve.`,
      );
    }

    // Vin,max rating check (<= 0.8)
    const vinTriggered = directional
      ? sB.vin_max_v.value / Math.max(sA.vin_max_v.value, 1e-9) <= 0.8
      : Math.min(sA.vin_max_v.value, sB.vin_max_v.value) /
          Math.max(sA.vin_max_v.value, sB.vin_max_v.value, 1e-9) <=
        0.8;
    if (vinTriggered) {
      const lowerVin = sA.vin_max_v.value < sB.vin_max_v.value ? partA : partB;
      const higherVin = lowerVin === partA ? partB : partA;
      level2Reasons.push('Vin,max rating drops >=20%');
      swapRisks.push(
        `HIGH INPUT VOLTAGE RATING DROP: ${lowerVin.opn} is rated to only ${lowerVin.specs.vin_max_v.value} V rec. (${lowerVin.specs.vin_abs_max_v.value} V abs max, p.${lowerVin.specs.vin_abs_max_v.page}) vs ${higherVin.opn} at ${higherVin.specs.vin_max_v.value} V rec. (${higherVin.specs.vin_abs_max_v.value} V abs max, p.${higherVin.specs.vin_abs_max_v.page}). Verify worst-case input transient spikes.`,
      );
    }

    // Iout,max rating check (<= 0.8)
    const ioutTriggered = directional
      ? sB.iout_max_ma.value / Math.max(sA.iout_max_ma.value, 1e-9) <= 0.8
      : Math.min(sA.iout_max_ma.value, sB.iout_max_ma.value) /
          Math.max(sA.iout_max_ma.value, sB.iout_max_ma.value, 1e-9) <=
        0.8;
    if (ioutTriggered) {
      const lowerI = sA.iout_max_ma.value < sB.iout_max_ma.value ? partA : partB;
      const higherI = lowerI === partA ? partB : partA;
      level2Reasons.push('Iout,max rating drops >=20%');
      swapRisks.push(
        `HIGH LOAD CURRENT DERATING: ${lowerI.opn} supplies up to ${lowerI.specs.iout_max_ma.value} mA (p.${lowerI.specs.iout_max_ma.page}) compared to ${higherI.opn} at ${higherI.specs.iout_max_ma.value} mA (p.${higherI.specs.iout_max_ma.page}); confirm peak inrush and thermal dissipation margin.`,
      );
    }

    // Dropout voltage check (>= 150 mV OR >= 1.8x)
    const dropDiff = directional
      ? sB.dropout_typ_mv.value - sA.dropout_typ_mv.value
      : Math.abs(sA.dropout_typ_mv.value - sB.dropout_typ_mv.value);
    const dropRatio = directional
      ? sB.dropout_typ_mv.value / Math.max(sA.dropout_typ_mv.value, 1)
      : Math.max(sA.dropout_typ_mv.value, sB.dropout_typ_mv.value) /
        Math.max(Math.min(sA.dropout_typ_mv.value, sB.dropout_typ_mv.value), 1);
    if (dropDiff >= 150 || dropRatio >= 1.8) {
      level2Reasons.push(
        `dropout voltage headroom differs (${Math.round(Math.abs(sA.dropout_typ_mv.value - sB.dropout_typ_mv.value))} mV / ${fmtNum(dropRatio, 1)}x)`,
      );
      swapRisks.push(
        `CAUTION DROPOUT HEADROOM: Typical dropout differs (${partA.opn}: ${sA.dropout_typ_mv.value} mV p.${sA.dropout_typ_mv.page} vs ${partB.opn}: ${sB.dropout_typ_mv.value} mV p.${sB.dropout_typ_mv.page}); verify Vin,min - Vout >= Vdo across temperature and load corners.`,
      );
    }

    if (
      sA.en_active_high !== null &&
      sB.en_active_high !== null &&
      sA.en_active_high !== sB.en_active_high &&
      !hasEnPolarityDiff
    ) {
      level2Reasons.push('EN polarity differs');
      swapRisks.push(
        `CRITICAL ENABLE POLARITY: ${partA.opn} EN is ${sA.en_active_high ? 'active-high' : 'active-low'} whereas ${partB.opn} EN is ${sB.en_active_high ? 'active-high' : 'active-low'}.`,
      );
    }
  } else if (sameCategory && partA.category === 'dcdc') {
    const sA = partA.specs;
    const sB = partB.specs;

    if (sA.topology !== sB.topology) {
      level3Reasons.push(`DC-DC topology mismatch (${sA.topology} vs ${sB.topology})`);
      swapRisks.push(
        `CRITICAL TOPOLOGY DIFFERENCE: ${partA.opn} is a ${sA.topology} converter whereas ${partB.opn} is a ${sB.topology} converter; power-stage architecture, inductor placement, and startup behavior differ fundamentally — this is a power-path redesign, not a component swap.`,
      );
    }

    // Synchronous vs non-synchronous -> LEVEL_3_LAYOUT_CHANGE (external Schottky diode footprint)
    if (sA.synchronous !== sB.synchronous) {
      const asyncPart = sA.synchronous ? partB : partA;
      level3Reasons.push('synchronous vs non-synchronous rectification mismatch (external Schottky footprint)');
      swapRisks.push(
        `CRITICAL RECTIFICATION LAYOUT DIFFERENCE: ${asyncPart.opn} is non-synchronous and requires an external Schottky catch/freewheeling diode footprint near SW, whereas the counterpart integrates a synchronous low-side MOSFET.`,
      );
    }

    // Fixed vs adjustable output configuration -> LEVEL_3_LAYOUT_CHANGE (R1/R2 divider footprint)
    if (sA.vout_fixed !== sB.vout_fixed) {
      level3Reasons.push('fixed vs adjustable output feedback footprint mismatch (R1/R2 divider)');
      swapRisks.push(
        `CRITICAL FEEDBACK LAYOUT DIFFERENCE: One converter is fixed-output while the other is adjustable; adding or removing the external R1/R2 feedback divider and feedforward capacitor requires a PCB layout change.`,
      );
    } else if (sA.vout_fixed && sB.vout_fixed) {
      // Fixed DC-DC Vout diff > 0.05 V -> LEVEL_3_LAYOUT_CHANGE
      const vA = dcdcNominalVout(sA);
      const vB = dcdcNominalVout(sB);
      if (Math.abs(vA.value - vB.value) > 0.05) {
        level3Reasons.push(
          `fixed DC-DC output voltage rail mismatch (${fmtNum(vA.value)} V vs ${fmtNum(vB.value)} V)`,
        );
        swapRisks.push(
          `CRITICAL OUTPUT VOLTAGE RAIL MISMATCH: ${partA.opn} is a fixed ${fmtNum(vA.value)} V converter (${vA.basis}, p.${vA.page}) whereas ${partB.opn} is a fixed ${fmtNum(vB.value)} V converter (${vB.basis}, p.${vB.page}); swapping delivers the wrong rail voltage and can destroy downstream loads.`,
        );
      }
    } else if (!sA.vout_fixed && !sB.vout_fixed) {
      // Adjustable DC-DC: Vout,max drop (<= 0.8) -> L2 + explicit switch-voltage overstress risk
      const voutMaxTriggered = directional
        ? sB.vout_max_v.value / Math.max(sA.vout_max_v.value, 1e-9) <= 0.8
        : Math.min(sA.vout_max_v.value, sB.vout_max_v.value) /
            Math.max(sA.vout_max_v.value, sB.vout_max_v.value, 1e-9) <=
          0.8;
      if (voutMaxTriggered) {
        const lowP = sA.vout_max_v.value < sB.vout_max_v.value ? partA : partB;
        const highP = lowP === partA ? partB : partA;
        level2Reasons.push(
          `adjustable Vout,max ceiling drops >=20% (${fmtNum(lowP.specs.vout_max_v.value)} V vs ${fmtNum(highP.specs.vout_max_v.value)} V — switch-voltage overstress risk)`,
        );
        swapRisks.push(
          `CRITICAL SWITCH-VOLTAGE OVERSTRESS RISK: ${lowP.opn} is rated up to only ${fmtNum(lowP.specs.vout_max_v.value)} V output (p.${lowP.specs.vout_max_v.page}) vs ${highP.opn} up to ${fmtNum(highP.specs.vout_max_v.value)} V (p.${highP.specs.vout_max_v.page}); exceeding the internal switch BVdss ceiling destroys the SW MOSFET.`,
        );
      }

      // Adjustable DC-DC: Vout,min increase (>= 0.1 V)
      const voutMinTriggered = directional
        ? sB.vout_min_v.value - sA.vout_min_v.value >= 0.1
        : Math.abs(sA.vout_min_v.value - sB.vout_min_v.value) >= 0.1;
      if (voutMinTriggered) {
        const hiMinP = sA.vout_min_v.value > sB.vout_min_v.value ? partA : partB;
        const loMinP = hiMinP === partA ? partB : partA;
        level2Reasons.push(
          `minimum programmable Vout,min rises (${fmtNum(loMinP.specs.vout_min_v.value)} V vs ${fmtNum(hiMinP.specs.vout_min_v.value)} V)`,
        );
        swapRisks.push(
          `HIGH MINIMUM OUTPUT VOLTAGE FLOOR: ${hiMinP.opn} cannot regulate below ${fmtNum(hiMinP.specs.vout_min_v.value)} V (p.${hiMinP.specs.vout_min_v.page}) vs ${loMinP.opn} down to ${fmtNum(loMinP.specs.vout_min_v.value)} V (p.${loMinP.specs.vout_min_v.page}); verify your target rail sits above the higher Vout,min floor.`,
        );
      }

      // Adjustable Vref mismatch (> 2%)
      if (
        sA.vref_v &&
        sB.vref_v &&
        Math.abs(sA.vref_v.value - sB.vref_v.value) /
          Math.max(sA.vref_v.value, sB.vref_v.value) >
          0.02
      ) {
        level2Reasons.push('feedback reference voltage Vref differs');
        swapRisks.push(
          `HIGH VREF MISMATCH: Feedback reference differs (${partA.opn}: ${sA.vref_v.value} V p.${sA.vref_v.page} vs ${partB.opn}: ${sB.vref_v.value} V p.${sB.vref_v.page}); dropping in without recalculating R1/R2 will output the wrong voltage rail.`,
        );
      }
    }

    if (
      sA.en_active_high !== null &&
      sB.en_active_high !== null &&
      sA.en_active_high !== sB.en_active_high &&
      !hasEnPolarityDiff
    ) {
      level2Reasons.push('EN polarity differs');
      swapRisks.push(
        `CRITICAL ENABLE POLARITY: ${partA.opn} EN is ${sA.en_active_high ? 'active-high' : 'active-low'} whereas ${partB.opn} EN is ${sB.en_active_high ? 'active-high' : 'active-low'}; the existing enable drive will invert converter ON/OFF state.`,
      );
    }

    const fswRelDiff =
      Math.abs(sA.fsw_typ_khz.value - sB.fsw_typ_khz.value) /
      Math.max(sA.fsw_typ_khz.value, sB.fsw_typ_khz.value);
    if (fswRelDiff > 0.3) {
      level2Reasons.push('switching frequency differs >30%');
      swapRisks.push(
        `HIGH SWITCHING FREQUENCY SHIFT: fsw differs by ${Math.round(fswRelDiff * 100)}% (${partA.opn}: ${sA.fsw_typ_khz.value} kHz p.${sA.fsw_typ_khz.page} vs ${partB.opn}: ${sB.fsw_typ_khz.value} kHz p.${sB.fsw_typ_khz.page}); re-evaluate inductor core loss, ripple current ΔIL, output capacitor ESR ripple, and EMI harmonics.`,
      );
    }

    const indRelDiff =
      Math.abs(sA.inductor_typ_uh.value - sB.inductor_typ_uh.value) /
      Math.max(sA.inductor_typ_uh.value, sB.inductor_typ_uh.value);
    if (indRelDiff > 0.2) {
      level2Reasons.push('recommended inductor value differs >20%');
      swapRisks.push(
        `CAUTION INDUCTOR RETUNING: Typical inductor differs (${partA.opn}: ${sA.inductor_typ_uh.value} µH p.${sA.inductor_typ_uh.page} vs ${partB.opn}: ${sB.inductor_typ_uh.value} µH p.${sB.inductor_typ_uh.page}); check inductor Isat against peak switch current limit.`,
      );
    }

    const vinTriggered = directional
      ? sB.vin_max_v.value / Math.max(sA.vin_max_v.value, 1e-9) <= 0.8
      : Math.min(sA.vin_max_v.value, sB.vin_max_v.value) /
          Math.max(sA.vin_max_v.value, sB.vin_max_v.value, 1e-9) <=
        0.8;
    if (vinTriggered) {
      level2Reasons.push('Vin,max rating drops >=20%');
      swapRisks.push(
        `HIGH INPUT VOLTAGE RANGE SHIFT: Recommended Vin,max differs (${partA.opn}: ${sA.vin_max_v.value} V p.${sA.vin_max_v.page} vs ${partB.opn}: ${sB.vin_max_v.value} V p.${sB.vin_max_v.page}); verify line transients stay below Vin,abs,max.`,
      );
    }

    const basisMismatch = sA.is_switch_limit !== sB.is_switch_limit;
    const iTriggered = basisMismatch
      ? true
      : directional
        ? sB.iout_or_isw_max_ma.value / Math.max(sA.iout_or_isw_max_ma.value, 1e-9) <= 0.8
        : Math.min(sA.iout_or_isw_max_ma.value, sB.iout_or_isw_max_ma.value) /
            Math.max(sA.iout_or_isw_max_ma.value, sB.iout_or_isw_max_ma.value, 1e-9) <=
          0.8;
    if (iTriggered) {
      level2Reasons.push('current rating or switch-limit basis differs');
      const hasBoostOrIsw =
        sA.topology === 'boost' ||
        sB.topology === 'boost' ||
        sA.is_switch_limit ||
        sB.is_switch_limit;
      const boostNote = hasBoostOrIsw
        ? ' Remember boost/switch-limited Iout,max is strictly less than Isw due to duty-cycle and inductor ripple scaling.'
        : ' Verify continuous load current and peak inductor saturation margin (Isat >= Iout + ΔIL/2).';
      swapRisks.push(
        `CAUTION CURRENT RATING BASIS: ${partA.opn} specifies ${sA.iout_or_isw_max_ma.value} mA (${sA.is_switch_limit ? 'switch current limit Isw' : 'continuous Iout'}, p.${sA.iout_or_isw_max_ma.page}) vs ${partB.opn} ${sB.iout_or_isw_max_ma.value} mA (${sB.is_switch_limit ? 'switch current limit Isw' : 'continuous Iout'}, p.${sB.iout_or_isw_max_ma.page}).${boostNote}`,
      );
    }
  } else if (sameCategory && partA.category === 'opamp') {
    const sA = partA.specs;
    const sB = partB.specs;

    // CRITICAL Op-Amp vs Comparator guard (AUD-02/AUD-04) -> LEVEL_3_LAYOUT_CHANGE
    if (sA.device_kind !== sB.device_kind) {
      level3Reasons.push(
        `device kind mismatch (${sA.device_kind}/${sA.output_type} vs ${sB.device_kind}/${sB.output_type}) — circuit redesign required`,
      );
      const anyOpen = isOpenOutput(sA.output_type) || isOpenOutput(sB.output_type);
      swapRisks.push(
        `CRITICAL OP-AMP VS COMPARATOR TRAP: ${partA.opn} is a ${sA.device_kind} with ${sA.output_type} output while ${partB.opn} is a ${sB.device_kind} with ${sB.output_type} output. Even with identical pinouts, a comparator is an uncompensated switching device: dropping it into a linear negative-feedback op-amp circuit (buffer, gain stage, filter) causes oscillation or latch-up, and an op-amp used as a comparator suffers slow overdrive/saturation recovery.${anyOpen ? ' In addition, the open-collector/open-drain output requires an external pull-up resistor to swing high.' : ' Both outputs are push-pull (no external pull-up required) — the incompatibility is loop compensation and switching behavior, not pull-up drive.'}`,
      );
    } else if (sA.output_type !== sB.output_type) {
      level2Reasons.push(`output stage differs (${sA.output_type} vs ${sB.output_type})`);
      swapRisks.push(
        `CRITICAL OUTPUT STAGE DIFFERENCE: ${partA.opn} (${sA.output_type}) vs ${partB.opn} (${sB.output_type}): ${describeOutputStageDifference(sA, sB)}`,
      );
    }

    const vsTriggered = directional
      ? sB.vs_max_v.value / Math.max(sA.vs_max_v.value, 1e-9) <= 0.8
      : Math.min(sA.vs_max_v.value, sB.vs_max_v.value) /
          Math.max(sA.vs_max_v.value, sB.vs_max_v.value, 1e-9) <=
        0.8;
    if (vsTriggered) {
      const lowV = sA.vs_max_v.value < sB.vs_max_v.value ? partA : partB;
      const highV = lowV === partA ? partB : partA;
      level2Reasons.push('supply voltage Vs,max drops >=20%');
      swapRisks.push(
        `CRITICAL SUPPLY VOLTAGE RATING: ${lowV.opn} is limited to ${lowV.specs.vs_max_v.value} V max (${lowV.specs.vs_abs_max_v.value} V abs max, p.${lowV.specs.vs_abs_max_v.page}) whereas ${highV.opn} supports up to ${highV.specs.vs_max_v.value} V (${highV.specs.vs_abs_max_v.value} V abs max, p.${highV.specs.vs_abs_max_v.page}). Installing a 5.5 V CMOS part on a 12 V–24 V rail causes instant breakdown.`,
      );
    }

    const rrDowngrade = directional
      ? (sA.rail_to_rail_in && !sB.rail_to_rail_in) ||
        (sA.rail_to_rail_out && !sB.rail_to_rail_out)
      : sA.rail_to_rail_in !== sB.rail_to_rail_in ||
        sA.rail_to_rail_out !== sB.rail_to_rail_out;
    if (rrDowngrade) {
      level2Reasons.push('rail-to-rail input/output swing differs');
      swapRisks.push(
        `HIGH HEADROOM / CLIPPING RISK: Rail-to-rail capability differs (${partA.opn}: IN=${sA.rail_to_rail_in ? 'RR' : 'Non-RR'}, OUT=${sA.rail_to_rail_out ? 'RR' : 'Non-RR'} vs ${partB.opn}: IN=${sB.rail_to_rail_in ? 'RR' : 'Non-RR'}, OUT=${sB.rail_to_rail_out ? 'RR' : 'Non-RR'}); verify input common-mode range (Vicm) and output voltage swing against ADC full-scale range.`,
      );
    }

    if (sA.gbwp_mhz && sB.gbwp_mhz) {
      const gbwpRatio =
        Math.max(sA.gbwp_mhz.value, sB.gbwp_mhz.value) /
        Math.max(Math.min(sA.gbwp_mhz.value, sB.gbwp_mhz.value), 0.001);
      if (gbwpRatio >= 3.0) {
        level2Reasons.push(`GBWP differs ${fmtNum(gbwpRatio, 1)}x`);
        swapRisks.push(
          `CAUTION BANDWIDTH & PHASE MARGIN: GBWP differs by ${fmtNum(gbwpRatio, 1)}x (${partA.opn}: ${sA.gbwp_mhz.value} MHz p.${sA.gbwp_mhz.page} vs ${partB.opn}: ${sB.gbwp_mhz.value} MHz p.${sB.gbwp_mhz.page}); higher-bandwidth replacements can oscillate with capacitive loads or stray feedback capacitance without an isolation resistor.`,
        );
      }
    }

    if (sA.slew_rate_v_per_us && sB.slew_rate_v_per_us) {
      const srTriggered = directional
        ? sA.slew_rate_v_per_us.value / Math.max(sB.slew_rate_v_per_us.value, 0.001) >= 3.0
        : Math.max(sA.slew_rate_v_per_us.value, sB.slew_rate_v_per_us.value) /
            Math.max(Math.min(sA.slew_rate_v_per_us.value, sB.slew_rate_v_per_us.value), 0.001) >=
          3.0;
      if (srTriggered) {
        const srRatio =
          Math.max(sA.slew_rate_v_per_us.value, sB.slew_rate_v_per_us.value) /
          Math.max(Math.min(sA.slew_rate_v_per_us.value, sB.slew_rate_v_per_us.value), 0.001);
        level2Reasons.push(`slew rate differs ${fmtNum(srRatio, 1)}x`);
        swapRisks.push(
          `CAUTION SLEW RATE DIFFERENCE: Slew rate differs by ${fmtNum(srRatio, 1)}x (${partA.opn}: ${sA.slew_rate_v_per_us.value} V/µs p.${sA.slew_rate_v_per_us.page} vs ${partB.opn}: ${sB.slew_rate_v_per_us.value} V/µs p.${sB.slew_rate_v_per_us.page}); check full-power bandwidth SR / (2π·Vpeak).`,
        );
      }
    }

    // Comparator propagation delay gate (>= 2.0x)
    if (sA.device_kind === 'comparator' && sB.device_kind === 'comparator' && sA.prop_delay_ns && sB.prop_delay_ns) {
      const tpdTriggered = directional
        ? sB.prop_delay_ns.value / Math.max(sA.prop_delay_ns.value, 0.1) >= 2.0
        : Math.max(sA.prop_delay_ns.value, sB.prop_delay_ns.value) /
            Math.max(Math.min(sA.prop_delay_ns.value, sB.prop_delay_ns.value), 0.1) >=
          2.0;
      if (tpdTriggered) {
        const tpdRatio =
          Math.max(sA.prop_delay_ns.value, sB.prop_delay_ns.value) /
          Math.max(Math.min(sA.prop_delay_ns.value, sB.prop_delay_ns.value), 0.1);
        level2Reasons.push(`comparator propagation delay differs ${fmtNum(tpdRatio, 1)}x`);
        swapRisks.push(
          `HIGH SWITCHING TIMING SHIFT: Propagation delay differs by ${fmtNum(tpdRatio, 1)}x (${partA.opn}: ${sA.prop_delay_ns.value} ns p.${sA.prop_delay_ns.page} vs ${partB.opn}: ${sB.prop_delay_ns.value} ns p.${sB.prop_delay_ns.page}); verify overcurrent/zero-crossing trip latency and hysteresis timing.`,
        );
      }
    }

    const vosTriggered = directional
      ? sB.vos_max_mv.value / Math.max(sA.vos_max_mv.value, 0.001) >= 10
      : Math.max(sA.vos_max_mv.value, sB.vos_max_mv.value) /
          Math.max(Math.min(sA.vos_max_mv.value, sB.vos_max_mv.value), 0.001) >=
        10;
    if (vosTriggered) {
      const vosRatio =
        Math.max(sA.vos_max_mv.value, sB.vos_max_mv.value) /
        Math.max(Math.min(sA.vos_max_mv.value, sB.vos_max_mv.value), 0.001);
      level2Reasons.push(`input offset voltage Vos differs ${fmtNum(vosRatio, 0)}x`);
      swapRisks.push(
        `CAUTION PRECISION OFFSET SHIFT: Maximum Vos differs by ${fmtNum(vosRatio, 0)}x (${partA.opn}: ${sA.vos_max_mv.value} mV p.${sA.vos_max_mv.page} vs ${partB.opn}: ${sB.vos_max_mv.value} mV p.${sB.vos_max_mv.page}); high-gain DC sensor stages may lose accuracy or require zero-drift chopper filtering.`,
      );
    }

    // Input bias current gate (>= 10x — catches CMOS pA vs Bipolar nA!)
    const ibTriggered = directional
      ? sB.ib_typ_pa.value / Math.max(sA.ib_typ_pa.value, 0.1) >= 10
      : Math.max(sA.ib_typ_pa.value, sB.ib_typ_pa.value) /
          Math.max(Math.min(sA.ib_typ_pa.value, sB.ib_typ_pa.value), 0.1) >=
        10;
    if (ibTriggered) {
      const ibRatio =
        Math.max(sA.ib_typ_pa.value, sB.ib_typ_pa.value) /
        Math.max(Math.min(sA.ib_typ_pa.value, sB.ib_typ_pa.value), 0.1);
      level2Reasons.push(`input bias current Ib differs ${fmtNum(ibRatio, 0)}x (significant input bias current delta — check high-impedance source error)`);
      swapRisks.push(
        `HIGH INPUT BIAS CURRENT SHIFT: Typical Ib differs by ${fmtNum(ibRatio, 0)}x (${partA.opn}: ${fmtNum(sA.ib_typ_pa.value)} pA p.${sA.ib_typ_pa.page} vs ${partB.opn}: ${fmtNum(sB.ib_typ_pa.value)} pA p.${sB.ib_typ_pa.page}); high-impedance sensor dividers (>100 kΩ) suffer severe Ib·R DC offset error with higher input bias current.`,
      );
    }

    // Quiescent current per channel gate (>= 2.0x)
    const iqTriggered = directional
      ? sB.iq_per_ch_typ_ua.value / Math.max(sA.iq_per_ch_typ_ua.value, 0.01) >= 2.0
      : Math.max(sA.iq_per_ch_typ_ua.value, sB.iq_per_ch_typ_ua.value) /
          Math.max(Math.min(sA.iq_per_ch_typ_ua.value, sB.iq_per_ch_typ_ua.value), 0.01) >=
        2.0;
    if (iqTriggered) {
      const iqRatio =
        Math.max(sA.iq_per_ch_typ_ua.value, sB.iq_per_ch_typ_ua.value) /
        Math.max(Math.min(sA.iq_per_ch_typ_ua.value, sB.iq_per_ch_typ_ua.value), 0.01);
      level2Reasons.push(`quiescent supply current Iq/ch differs ${fmtNum(iqRatio, 1)}x`);
      swapRisks.push(
        `CAUTION QUIESCENT CURRENT SHIFT: Supply current per channel differs by ${fmtNum(iqRatio, 1)}x (${partA.opn}: ${fmtNum(sA.iq_per_ch_typ_ua.value)} µA/ch p.${sA.iq_per_ch_typ_ua.page} vs ${partB.opn}: ${fmtNum(sB.iq_per_ch_typ_ua.value)} µA/ch p.${sB.iq_per_ch_typ_ua.page}); verify battery budget and total power dissipation across all channels.`,
      );
    }
  }

  // Cross-category engineering gates (applies across LDO, DC-DC, Op-Amp)

  // 1. Absolute maximum input/supply voltage gate (>= 15% diff, same category)
  if (sameCategory) {
    const absA = vinAbsMaxOf(partA);
    const absB = vinAbsMaxOf(partB);
    if (absA && absB) {
      const absTriggered = directional
        ? absB.value / Math.max(absA.value, 1e-9) <= 0.85
        : Math.min(absA.value, absB.value) / Math.max(absA.value, absB.value, 1e-9) <= 0.85;
      if (absTriggered) {
        const lowAbs = absA.value < absB.value ? partA : partB;
        const highAbs = lowAbs === partA ? partB : partA;
        const lowCited = lowAbs === partA ? absA : absB;
        const highCited = highAbs === partA ? absA : absB;
        const absLabel = partA.category === 'opamp' ? 'Vs,abs,max' : 'Vin,abs,max';
        level2Reasons.push(
          `${absLabel} drops >=15% (${fmtNum(lowCited.value)} V vs ${fmtNum(highCited.value)} V)`,
        );
        swapRisks.push(
          `HIGH ABSOLUTE-MAX SURGE MARGIN: ${lowAbs.opn} has a lower ${absLabel} rating (${fmtNum(lowCited.value)} V, p.${lowCited.page}) than ${highAbs.opn} (${fmtNum(highCited.value)} V, p.${highCited.page}); verify hot-plug, inductive kickback, and TVS clamp peaks stay safely below ${fmtNum(lowCited.value)} V.`,
        );
      }
    }
  }

  // 2. Thermal resistance gate (>= 25% diff -> Level 2)
  const thetaA = pkgA.theta_ja_c_per_w.value;
  const thetaB = pkgB.theta_ja_c_per_w.value;
  const thetaDiffRatio = directional
    ? (thetaB - thetaA) / Math.max(thetaA, 1e-9)
    : (Math.max(thetaA, thetaB) - Math.min(thetaA, thetaB)) /
      Math.max(Math.min(thetaA, thetaB), 1e-9);
  if (thetaDiffRatio >= 0.25) {
    const worseP = thetaA > thetaB ? partA : partB;
    level2Reasons.push(
      `θJA worsens ${Math.round(thetaDiffRatio * 100)}% (thermal derating verification required)`,
    );
    swapRisks.push(
      `HIGH THERMAL MARGIN: Package θJA is ${Math.round(thetaDiffRatio * 100)}% higher on ${worseP.opn} (${partA.opn}: ${thetaA} °C/W p.${pkgA.theta_ja_c_per_w.page} vs ${partB.opn}: ${thetaB} °C/W p.${pkgB.theta_ja_c_per_w.page}); re-check Tj = Ta + Pd × θJA against Tj,max.`,
    );
  }

  // 3. Minimum supply / input floor gate (Vin,min or Vs,min diff >= 0.5 V -> Level 2, same category)
  if (sameCategory) {
    const floorA = vinFloorOf(partA);
    const floorB = vinFloorOf(partB);
    if (floorA && floorB) {
      const floorDelta = directional
        ? floorB.value - floorA.value
        : Math.abs(floorA.value - floorB.value);
      if (floorDelta >= 0.5) {
        const higherFloorP = floorA.value > floorB.value ? partA : partB;
        const hf = higherFloorP === partA ? floorA : floorB;
        const lf = higherFloorP === partA ? floorB : floorA;
        const label = partA.category === 'opamp' ? 'Vs,min' : 'Vin,min';
        level2Reasons.push(`${label} floor rises ${fmtNum(floorDelta, 2)} V`);
        swapRisks.push(
          `HIGH MINIMUM SUPPLY FLOOR: ${higherFloorP.opn} requires ${label} >= ${fmtNum(hf.value)} V (p.${hf.page}) vs ${fmtNum(lf.value)} V on the counterpart; confirm low-battery / brown-out operation still clears the higher floor.`,
        );
      }
    }
  }

  // 4. Operating ambient temperature grade gate (any ta_min or ta_max diff -> Level 2)
  const tgA = partA.temp_grade;
  const tgB = partB.temp_grade;
  const tempGradeTriggered = directional
    ? tgB.ta_min_c > tgA.ta_min_c || tgB.ta_max_c < tgA.ta_max_c
    : tgA.ta_min_c !== tgB.ta_min_c || tgA.ta_max_c !== tgB.ta_max_c;
  if (tempGradeTriggered) {
    const narrower = [];
    if (tgA.ta_min_c !== tgB.ta_min_c) {
      const p = tgA.ta_min_c > tgB.ta_min_c ? partA : partB;
      narrower.push(`${p.opn} cold limit only ${p.temp_grade.ta_min_c} °C`);
    }
    if (tgA.ta_max_c !== tgB.ta_max_c) {
      const p = tgA.ta_max_c < tgB.ta_max_c ? partA : partB;
      narrower.push(`${p.opn} hot limit only ${p.temp_grade.ta_max_c} °C`);
    }
    level2Reasons.push(
      `ambient temperature grade differs (${tgA.ta_min_c}..${tgA.ta_max_c} °C vs ${tgB.ta_min_c}..${tgB.ta_max_c} °C)`,
    );
    swapRisks.push(
      `HIGH TEMPERATURE GRADE MISMATCH: Rated ambient range differs (${partA.opn}: ${tgA.ta_min_c}..${tgA.ta_max_c} °C ${tgA.grade_label} vs ${partB.opn}: ${tgB.ta_min_c}..${tgB.ta_max_c} °C ${tgB.grade_label}); ${narrower.join(', ')} — verify product ambient qualification before swapping.`,
    );
  }

  // 5. Lifecycle status caution (NRND / EOL sourcing risk)
  for (const p of [partA, partB]) {
    if (isLifecycleRestricted(p.lifecycle_status)) {
      swapRisks.push(
        `CAUTION LIFECYCLE STATUS (${p.lifecycle_status}): ${p.opn} is flagged ${p.lifecycle_status} by ${p.manufacturer}; do not design into new production layouts — evaluate Active alternatives.`,
      );
    }
  }

  // 6. v2.1 optional trap fields (LDO / DC-DC same-category pairs)
  if (sameCategory && (partA.category === 'ldo' || partA.category === 'dcdc')) {
    const sA = partA.specs;
    const sB = partB.specs;
    if (
      sA.en_default_floating &&
      sB.en_default_floating &&
      sA.en_default_floating !== sB.en_default_floating
    ) {
      level2Reasons.push('EN floating default differs');
      swapRisks.push(
        `CRITICAL EN FLOATING BEHAVIOR: An unconnected EN pin defaults to '${sA.en_default_floating}' on ${partA.opn} but '${sB.en_default_floating}' on ${partB.opn}; boards relying on internal EN pull resistors will change power-up state.`,
      );
    }

    // EN absolute maximum rating check:
    // Demote to Level 2 if en_abs_max_v < counterpart vin_max_v OR drops >= 15% when both are present.
    // Keep warning when only one side publishes en_abs_max_v (and does not violate counterpart vin_max_v).
    const enAbsA = sA.en_abs_max_v ?? null;
    const enAbsB = sB.en_abs_max_v ?? null;
    if (enAbsA || enAbsB) {
      const aBelowBVin = enAbsA !== null && enAbsA.value < sB.vin_max_v.value;
      const bBelowAVin = enAbsB !== null && enAbsB.value < sA.vin_max_v.value;
      const enBelowVin = directional ? bBelowAVin : aBelowBVin || bBelowAVin;

      const enDrop15 =
        enAbsA !== null &&
        enAbsB !== null &&
        (directional
          ? enAbsB.value / Math.max(enAbsA.value, 1e-9) <= 0.85
          : Math.min(enAbsA.value, enAbsB.value) /
              Math.max(enAbsA.value, enAbsB.value, 1e-9) <=
            0.85);

      if (enBelowVin || enDrop15) {
        const triggers = [];
        if (enBelowVin) {
          const offenders = [];
          if (!directional && aBelowBVin) {
            offenders.push(
              `${partA.opn} EN abs max ${fmtNum(enAbsA.value)} V (p.${enAbsA.page}) < ${partB.opn} Vin,max ${fmtNum(sB.vin_max_v.value)} V`,
            );
          }
          if (bBelowAVin) {
            offenders.push(
              `${partB.opn} EN abs max ${fmtNum(enAbsB.value)} V (p.${enAbsB.page}) < ${partA.opn} Vin,max ${fmtNum(sA.vin_max_v.value)} V`,
            );
          }
          triggers.push(`EN abs max below counterpart Vin,max (${offenders.join('; ')})`);
        }
        if (enDrop15) {
          const lowEn = enAbsA.value < enAbsB.value ? partA : partB;
          const highEn = lowEn === partA ? partB : partA;
          const lowVal = Math.min(enAbsA.value, enAbsB.value);
          const highVal = Math.max(enAbsA.value, enAbsB.value);
          triggers.push(
            `EN abs max drops >=15% (${lowEn.opn}: ${fmtNum(lowVal)} V vs ${highEn.opn}: ${fmtNum(highVal)} V)`,
          );
        }
        level2Reasons.push(triggers.join('; '));
        swapRisks.push(
          `CRITICAL EN ABS MAX CLIFF: ${triggers.join('; ')} — tying EN directly to VIN (or an unattenuated bus pull-up) can permanently destroy the EN input clamp; use a resistor divider or open-drain driver.`,
        );
      } else if (enAbsA && enAbsB) {
        const lo = Math.min(enAbsA.value, enAbsB.value);
        const hi = Math.max(enAbsA.value, enAbsB.value);
        if (hi - lo >= 0.5) {
          swapRisks.push(
            `CAUTION EN ABS MAX: EN pin absolute maximum differs (${partA.opn}: ${fmtNum(enAbsA.value)} V vs ${partB.opn}: ${fmtNum(enAbsB.value)} V); tying EN directly to VIN may exceed the lower rating.`,
          );
        }
      } else {
        const pubPart = enAbsA ? partA : partB;
        const pubVal = enAbsA ?? enAbsB;
        const otherPart = enAbsA ? partB : partA;
        swapRisks.push(
          `CAUTION EN ABS MAX: ${pubPart.opn} specifies EN abs max ${fmtNum(pubVal.value)} V (p.${pubVal.page}), whereas ${otherPart.opn} omits a separate en_abs_max_v record; verify ${otherPart.opn}'s EN pin absolute maximum in its official datasheet before tying EN directly to VIN.`,
        );
      }
    }

    if (
      typeof sA.active_discharge === 'boolean' &&
      typeof sB.active_discharge === 'boolean' &&
      sA.active_discharge !== sB.active_discharge
    ) {
      swapRisks.push(
        `CAUTION OUTPUT DISCHARGE: Active output discharge is ${sA.active_discharge ? 'present' : 'absent'} on ${partA.opn} vs ${sB.active_discharge ? 'present' : 'absent'} on ${partB.opn}; power-sequencing and shutdown-to-restart timing will differ.`,
      );
    }
    for (const [p, other] of [
      [partA, partB],
      [partB, partA],
    ]) {
      if (p.specs.max_cout_uf && other.specs.min_cout_uf.value > p.specs.max_cout_uf.value) {
        level2Reasons.push('output capacitance outside stable Cout window');
        swapRisks.push(
          `CRITICAL COUT WINDOW: ${other.opn} requires >= ${fmtNum(other.specs.min_cout_uf.value)} µF but ${p.opn} is only stable up to ${fmtNum(p.specs.max_cout_uf.value)} µF (p.${p.specs.max_cout_uf.page}).`,
        );
      }
    }
  }

  // Determine final Compatibility Level (strict AUD-02 & AUD-04 hierarchy)
  let compatibilityLevel;
  if (level3Reasons.length > 0) {
    compatibilityLevel = 'LEVEL_3_LAYOUT_CHANGE';
  } else if (level2Reasons.length > 0) {
    compatibilityLevel = 'LEVEL_2_TUNING_REQUIRED';
  } else {
    compatibilityLevel = 'LEVEL_1_CANDIDATE_DROP_IN';
  }

  // Ensure at least 2 concrete risks/checks (schema min(2))
  if (swapRisks.length < 2) {
    swapRisks.push(
      `BENCH VERIFICATION: Confirm thermal dissipation margin using θJA (${partA.opn}: ${pkgA.theta_ja_c_per_w.value} °C/W vs ${partB.opn}: ${pkgB.theta_ja_c_per_w.value} °C/W) and worst-case ambient temperature (${partA.temp_grade.ta_min_c}..${partA.temp_grade.ta_max_c} °C vs ${partB.temp_grade.ta_min_c}..${partB.temp_grade.ta_max_c} °C).`,
    );
  }
  if (swapRisks.length < 2) {
    swapRisks.push(
      `DATASHEET REVISION CHECK (AUD-04): Verify latest official manufacturer datasheets (${partA.datasheet.revision} vs ${partB.datasheet.revision}) for part-marking codes, transient load response, and qualification status before production release.`,
    );
  }

  return {
    compatibility_level: compatibilityLevel,
    compatibility_badge: COMPATIBILITY_BADGES[compatibilityLevel],
    same_category: sameCategory,
    package_match: packageMatch,
    footprint_compatible: footprintCompatible,
    pinout_exact_match: pinoutExactMatch,
    exposed_pad_match: exposedPadMatch,
    ep_eval: epEval,
    pin_diff: pinDiff,
    swap_risks: swapRisks,
    level3Reasons,
    level2Reasons,
  };
}

/**
 * Directional replacement evaluator for `/en/alt/` hubs ("replace `target` with `cand`").
 */
export function evaluateReplacement(target, cand) {
  return evaluateCompatibility(target, cand, { directional: true });
}

export function buildLdoParameterMatrix(a, b) {
  const sA = a.specs;
  const sB = b.specs;
  const pA = a.package;
  const pB = b.package;

  return [
    {
      metric: 'Package & Exposed Pad',
      unit: '—',
      part_a_value: `${pA.code} (${pA.mfg_package_code}, EP: ${pA.exposed_pad.present ? pA.exposed_pad.net : 'None'}, p.${pA.pinout_source_page})`,
      part_b_value: `${pB.code} (${pB.mfg_package_code}, EP: ${pB.exposed_pad.present ? pB.exposed_pad.net : 'None'}, p.${pB.pinout_source_page})`,
      winner: pA.code === pB.code && pA.exposed_pad.net === pB.exposed_pad.net ? 'TIE' : 'CONTEXT',
      note: pA.code === pB.code ? 'Same JEDEC package outline.' : 'Check PCB land pattern & height profile.',
    },
    {
      metric: 'Input Voltage Range (Rec.)',
      unit: 'V',
      part_a_value: fmtRange(sA.vin_min_v, sA.vin_max_v, 'V'),
      part_b_value: fmtRange(sB.vin_min_v, sB.vin_max_v, 'V'),
      winner: compareVoltageRangeCoverage(
        sA.vin_min_v.value,
        sA.vin_max_v.value,
        sB.vin_min_v.value,
        sB.vin_max_v.value,
      ),
      note: 'A part wins only if its operating Vin range strictly encompasses the counterpart on both ends.',
    },
    {
      metric: 'Absolute Max Input Voltage',
      unit: 'V',
      part_a_value: fmtCited(sA.vin_abs_max_v, 'V'),
      part_b_value: fmtCited(sB.vin_abs_max_v, 'V'),
      winner: compareHigherBetter(sA.vin_abs_max_v.value, sB.vin_abs_max_v.value),
      note: 'Higher Vin,abs improves survivability against hot-plug and inductive bus spikes.',
    },
    {
      metric: 'Output Voltage & Accuracy',
      unit: 'V / %',
      part_a_value: `${fmtNum(sA.vout_v.value)} V ±${fmtNum(sA.vout_tolerance_pct.value)}% (p.${sA.vout_tolerance_pct.page})`,
      part_b_value: `${fmtNum(sB.vout_v.value)} V ±${fmtNum(sB.vout_tolerance_pct.value)}% (p.${sB.vout_tolerance_pct.page})`,
      winner:
        sA.vout_fixed === sB.vout_fixed && Math.abs(sA.vout_v.value - sB.vout_v.value) <= 0.05
          ? compareLowerBetter(sA.vout_tolerance_pct.value, sB.vout_tolerance_pct.value)
          : 'CONTEXT',
      note: 'Tighter Vout tolerance improves ADC reference and digital rail margin.',
    },
    {
      metric: 'Max Output Current (Iout)',
      unit: 'mA',
      part_a_value: fmtCited(sA.iout_max_ma, 'mA'),
      part_b_value: fmtCited(sB.iout_max_ma, 'mA'),
      winner: compareHigherBetter(sA.iout_max_ma.value, sB.iout_max_ma.value),
      note: 'Actual usable continuous Iout is also bounded by package θJA thermal derating.',
    },
    {
      metric: 'Quiescent Current (Iq, typ)',
      unit: 'µA',
      part_a_value: fmtCited(sA.iq_typ_ua, 'µA'),
      part_b_value: fmtCited(sB.iq_typ_ua, 'µA'),
      winner: compareLowerBetter(sA.iq_typ_ua.value, sB.iq_typ_ua.value),
      note: 'Lower Iq directly extends sleep-mode battery life in always-on IoT/portable rails.',
    },
    {
      metric: 'Dropout Voltage (Vdo, typ)',
      unit: 'mV',
      part_a_value: fmtCited(sA.dropout_typ_mv, 'mV'),
      part_b_value: fmtCited(sB.dropout_typ_mv, 'mV'),
      winner: compareLowerBetter(sA.dropout_typ_mv.value, sB.dropout_typ_mv.value),
      note: 'Lower dropout allows regulation deeper into Li-ion / 3.7 V discharge curves.',
    },
    {
      metric: 'Ceramic Cap Stability & Min Cout',
      unit: 'µF / Ω',
      part_a_value: `${sA.ceramic_cap_stable ? 'Ceramic OK' : 'ESR-Sensitive'} · >=${fmtNum(sA.min_cout_uf.value)} µF · ${fmtEsrWindow(sA)}`,
      part_b_value: `${sB.ceramic_cap_stable ? 'Ceramic OK' : 'ESR-Sensitive'} · >=${fmtNum(sB.min_cout_uf.value)} µF · ${fmtEsrWindow(sB)}`,
      winner:
        sA.ceramic_cap_stable === sB.ceramic_cap_stable
          ? compareLowerBetter(sA.min_cout_uf.value, sB.min_cout_uf.value, 0.1)
          : sA.ceramic_cap_stable
            ? 'A'
            : 'B',
      note: 'Non-ceramic-stable LDOs oscillate with low-ESR MLCCs unless series resistance or tantalum is used.',
    },
    {
      metric: 'PSRR (typ)',
      unit: 'dB',
      part_a_value: fmtCited(sA.psrr_db, 'dB'),
      part_b_value: fmtCited(sB.psrr_db, 'dB'),
      winner: compareHigherBetter(sA.psrr_db?.value, sB.psrr_db?.value),
      note: 'Higher PSRR attenuates upstream switching-converter ripple on analog/RF rails.',
    },
    {
      metric: 'Output Noise (typ)',
      unit: 'µVrms',
      part_a_value: fmtCited(sA.output_noise_uvrms, 'µVrms'),
      part_b_value: fmtCited(sB.output_noise_uvrms, 'µVrms'),
      winner: compareLowerBetter(sA.output_noise_uvrms?.value, sB.output_noise_uvrms?.value),
      note: 'Critical for RF VCOs, low-noise ADCs, and precision sensor excitation.',
    },
    {
      metric: 'Thermal Resistance (θJA)',
      unit: '°C/W',
      part_a_value: fmtCited(pA.theta_ja_c_per_w, '°C/W'),
      part_b_value: fmtCited(pB.theta_ja_c_per_w, '°C/W'),
      winner: compareLowerBetter(pA.theta_ja_c_per_w.value, pB.theta_ja_c_per_w.value),
      note: 'Lower θJA yields lower junction temperature rise ΔTj = (Vin - Vout) × Iout × θJA.',
    },
    {
      metric: 'Max Junction Temp (Tj,max)',
      unit: '°C',
      part_a_value: fmtCited(pA.tj_max_c, '°C'),
      part_b_value: fmtCited(pB.tj_max_c, '°C'),
      winner: compareHigherBetter(pA.tj_max_c.value, pB.tj_max_c.value, 0.01),
      note: 'Keep steady-state Tj at least 15–25 °C below Tj,max for production reliability.',
    },
  ];
}

export function buildDcdcParameterMatrix(a, b) {
  const sA = a.specs;
  const sB = b.specs;
  const pA = a.package;
  const pB = b.package;
  const hasBoostOrIsw =
    sA.topology === 'boost' ||
    sB.topology === 'boost' ||
    sA.is_switch_limit ||
    sB.is_switch_limit;

  return [
    {
      metric: 'Topology & Rectification',
      unit: '—',
      part_a_value: `${sA.topology} (${sA.synchronous ? 'Synchronous' : 'Non-Sync Diode'})`,
      part_b_value: `${sB.topology} (${sB.synchronous ? 'Synchronous' : 'Non-Sync Diode'})`,
      winner:
        sA.topology === sB.topology && sA.synchronous !== sB.synchronous
          ? sA.synchronous
            ? 'A'
            : 'B'
          : sA.topology === sB.topology
            ? 'TIE'
            : 'CONTEXT',
      note: 'Synchronous rectification eliminates external Schottky diode loss and PCB area.',
    },
    {
      metric: 'Package & Exposed Pad',
      unit: '—',
      part_a_value: `${pA.code} (${pA.mfg_package_code}, EP: ${pA.exposed_pad.present ? pA.exposed_pad.net : 'None'}, p.${pA.pinout_source_page})`,
      part_b_value: `${pB.code} (${pB.mfg_package_code}, EP: ${pB.exposed_pad.present ? pB.exposed_pad.net : 'None'}, p.${pB.pinout_source_page})`,
      winner: pA.code === pB.code && pA.exposed_pad.net === pB.exposed_pad.net ? 'TIE' : 'CONTEXT',
      note: 'Compact WSON/VSON/SOT-563 packages demand tight hot-loop layout and thermal vias.',
    },
    {
      metric: 'Input Voltage Range (Rec.)',
      unit: 'V',
      part_a_value: fmtRange(sA.vin_min_v, sA.vin_max_v, 'V'),
      part_b_value: fmtRange(sB.vin_min_v, sB.vin_max_v, 'V'),
      winner: compareVoltageRangeCoverage(
        sA.vin_min_v.value,
        sA.vin_max_v.value,
        sB.vin_min_v.value,
        sB.vin_max_v.value,
      ),
      note: 'A part wins only if its operating Vin range strictly encompasses the counterpart on both ends.',
    },
    {
      metric: 'Absolute Max Input Voltage',
      unit: 'V',
      part_a_value: fmtCited(sA.vin_abs_max_v, 'V'),
      part_b_value: fmtCited(sB.vin_abs_max_v, 'V'),
      winner: compareHigherBetter(sA.vin_abs_max_v.value, sB.vin_abs_max_v.value),
      note: 'Provides transient overshoot margin above nominal DC supply bus.',
    },
    {
      metric: 'Output Voltage Range',
      unit: 'V',
      part_a_value: `${fmtRange(sA.vout_min_v, sA.vout_max_v, 'V')} (${sA.vout_fixed ? 'Fixed' : 'Adj'})`,
      part_b_value: `${fmtRange(sB.vout_min_v, sB.vout_max_v, 'V')} (${sB.vout_fixed ? 'Fixed' : 'Adj'})`,
      winner:
        !sA.vout_fixed && !sB.vout_fixed
          ? compareVoltageRangeCoverage(
              sA.vout_min_v.value,
              sA.vout_max_v.value,
              sB.vout_min_v.value,
              sB.vout_max_v.value,
            )
          : 'CONTEXT',
      note: 'Fixed-output variants save divider BOM; adjustable parts allow arbitrary rail tuning up to switch BVdss limits.',
    },
    {
      metric: 'Max Current (Iout or Isw Limit)',
      unit: 'mA',
      part_a_value: `${fmtCited(sA.iout_or_isw_max_ma, 'mA')} [${sA.is_switch_limit ? 'Isw limit' : 'Iout max'}]`,
      part_b_value: `${fmtCited(sB.iout_or_isw_max_ma, 'mA')} [${sB.is_switch_limit ? 'Isw limit' : 'Iout max'}]`,
      winner:
        sA.is_switch_limit === sB.is_switch_limit
          ? compareHigherBetter(sA.iout_or_isw_max_ma.value, sB.iout_or_isw_max_ma.value)
          : 'CONTEXT',
      note: hasBoostOrIsw
        ? 'For boost/switch-limited converters, usable Iout ≈ Isw × (Vin / Vout) × η minus half ripple ΔIL/2.'
        : 'Continuous DC output current rating; verify inductor Isat >= Iout + ΔIL/2 and thermal margin.',
    },
    {
      metric: 'Quiescent Current (Iq, typ)',
      unit: 'µA',
      part_a_value: fmtCited(sA.iq_typ_ua, 'µA'),
      part_b_value: fmtCited(sB.iq_typ_ua, 'µA'),
      winner: compareLowerBetter(sA.iq_typ_ua.value, sB.iq_typ_ua.value),
      note: 'Dominates light-load efficiency and standby battery runtime.',
    },
    {
      metric: 'Switching Frequency (fsw, typ)',
      unit: 'kHz',
      part_a_value: fmtCited(sA.fsw_typ_khz, 'kHz'),
      part_b_value: fmtCited(sB.fsw_typ_khz, 'kHz'),
      winner: 'CONTEXT',
      note: 'Higher fsw shrinks inductor footprint; lower fsw reduces switching losses & high-band EMI.',
    },
    {
      metric: 'Peak Efficiency',
      unit: '%',
      part_a_value: fmtCited(sA.efficiency_peak_pct, '%'),
      part_b_value: fmtCited(sB.efficiency_peak_pct, '%'),
      winner: compareHigherBetter(sA.efficiency_peak_pct?.value, sB.efficiency_peak_pct?.value, 0.01),
      note: 'Check datasheet efficiency curve at your exact Vin/Vout/Iout operating point.',
    },
    {
      metric: 'Recommended Inductor (L, typ)',
      unit: 'µH',
      part_a_value: fmtCited(sA.inductor_typ_uh, 'µH'),
      part_b_value: fmtCited(sB.inductor_typ_uh, 'µH'),
      winner: 'CONTEXT',
      note: 'Ensure inductor Isat exceeds worst-case peak switch current by >= 20–30%.',
    },
    {
      metric: 'Feedback Reference (Vref)',
      unit: 'V',
      part_a_value: fmtCited(sA.vref_v, 'V', 'N/A (Fixed)'),
      part_b_value: fmtCited(sB.vref_v, 'V', 'N/A (Fixed)'),
      winner: 'CONTEXT',
      note: 'Any Vref discrepancy requires recalculating feedback divider R1/R2.',
    },
    {
      metric: 'Thermal Resistance (θJA) & Tj,max',
      unit: '°C/W · °C',
      part_a_value: `${fmtNum(pA.theta_ja_c_per_w.value)} °C/W (p.${pA.theta_ja_c_per_w.page}) · ${fmtNum(pA.tj_max_c.value)} °C`,
      part_b_value: `${fmtNum(pB.theta_ja_c_per_w.value)} °C/W (p.${pB.theta_ja_c_per_w.page}) · ${fmtNum(pB.tj_max_c.value)} °C`,
      winner: compareLowerBetter(pA.theta_ja_c_per_w.value, pB.theta_ja_c_per_w.value),
      note: 'Lower θJA improves continuous load thermal headroom on compact 2-layer PCBs.',
    },
  ];
}

export function buildOpampParameterMatrix(a, b) {
  const sA = a.specs;
  const sB = b.specs;
  const pA = a.package;
  const pB = b.package;

  const dynA =
    sA.device_kind === 'comparator'
      ? `tpd: ${fmtCited(sA.prop_delay_ns, 'ns')}`
      : `SR: ${fmtCited(sA.slew_rate_v_per_us, 'V/µs')}`;
  const dynB =
    sB.device_kind === 'comparator'
      ? `tpd: ${fmtCited(sB.prop_delay_ns, 'ns')}`
      : `SR: ${fmtCited(sB.slew_rate_v_per_us, 'V/µs')}`;

  const dynWinner =
    sA.device_kind === 'opamp' && sB.device_kind === 'opamp'
      ? compareHigherBetter(sA.slew_rate_v_per_us?.value, sB.slew_rate_v_per_us?.value)
      : sA.device_kind === 'comparator' && sB.device_kind === 'comparator'
        ? compareLowerBetter(sA.prop_delay_ns?.value, sB.prop_delay_ns?.value)
        : 'CONTEXT';

  const rrScore = (s) => (s.rail_to_rail_in ? 1 : 0) + (s.rail_to_rail_out ? 1 : 0);

  return [
    {
      metric: 'Device Kind & Output Stage',
      unit: '—',
      part_a_value: `${sA.device_kind} (${sA.output_type})`,
      part_b_value: `${sB.device_kind} (${sB.output_type})`,
      winner:
        sA.device_kind === sB.device_kind && sA.output_type === sB.output_type
          ? 'TIE'
          : 'CONTEXT',
      note: 'Op-amps (internally compensated for linear feedback) and comparators (uncompensated open-loop switching) are NOT drop-in interchangeable.',
    },
    {
      metric: 'Package & Channel Count',
      unit: '—',
      part_a_value: `${pA.code} · ${sA.channels} ch (${pA.mfg_package_code}, p.${pA.pinout_source_page})`,
      part_b_value: `${pB.code} · ${sB.channels} ch (${pB.mfg_package_code}, p.${pB.pinout_source_page})`,
      winner: pA.code === pB.code && sA.channels === sB.channels ? 'TIE' : 'CONTEXT',
      note: 'Single SOT-23-5 op-amps vary in pin ordering across vendors; verify Pin 1–5.',
    },
    {
      metric: 'Supply Voltage Range (Rec.)',
      unit: 'V',
      part_a_value: fmtRange(sA.vs_min_v, sA.vs_max_v, 'V'),
      part_b_value: fmtRange(sB.vs_min_v, sB.vs_max_v, 'V'),
      winner: compareVoltageRangeCoverage(
        sA.vs_min_v.value,
        sA.vs_max_v.value,
        sB.vs_min_v.value,
        sB.vs_max_v.value,
      ),
      note: 'A part wins only if its recommended Vs range strictly encompasses the counterpart on both ends.',
    },
    {
      metric: 'Absolute Max Supply (Vs,abs)',
      unit: 'V',
      part_a_value: fmtCited(sA.vs_abs_max_v, 'V'),
      part_b_value: fmtCited(sB.vs_abs_max_v, 'V'),
      winner: compareHigherBetter(sA.vs_abs_max_v.value, sB.vs_abs_max_v.value),
      note: 'Exceeding Vs,abs causes immediate gate-oxide or junction breakdown.',
    },
    {
      metric: 'Gain-Bandwidth Product (GBWP)',
      unit: 'MHz',
      part_a_value: fmtCited(
        sA.gbwp_mhz,
        'MHz',
        sA.device_kind === 'comparator' ? 'N/A (Comparator)' : 'Not specified',
      ),
      part_b_value: fmtCited(
        sB.gbwp_mhz,
        'MHz',
        sB.device_kind === 'comparator' ? 'N/A (Comparator)' : 'Not specified',
      ),
      winner:
        sA.device_kind === 'opamp' && sB.device_kind === 'opamp'
          ? compareHigherBetter(sA.gbwp_mhz?.value, sB.gbwp_mhz?.value)
          : 'CONTEXT',
      note: 'Closed-loop -3 dB bandwidth scales as f_-3dB = GBWP / Acl.',
    },
    {
      metric: 'Slew Rate / Propagation Delay',
      unit: 'V/µs · ns',
      part_a_value: dynA,
      part_b_value: dynB,
      winner: dynWinner,
      note: 'Controls large-signal full-power bandwidth SR / (2π·Vpeak) or comparator switching speed.',
    },
    {
      metric: 'Input Offset Voltage (Vos, max)',
      unit: 'mV',
      part_a_value: fmtCited(sA.vos_max_mv, 'mV'),
      part_b_value: fmtCited(sB.vos_max_mv, 'mV'),
      winner: compareLowerBetter(sA.vos_max_mv.value, sB.vos_max_mv.value),
      note: 'Lower Vos minimizes DC error in current-shunt and sensor bridge amplifiers.',
    },
    {
      metric: 'Input Bias Current (Ib, typ)',
      unit: 'pA',
      part_a_value: fmtCited(sA.ib_typ_pa, 'pA'),
      part_b_value: fmtCited(sB.ib_typ_pa, 'pA'),
      winner: compareLowerBetter(sA.ib_typ_pa.value, sB.ib_typ_pa.value),
      note: 'CMOS/JFET pA-class inputs avoid offset voltage drops across high-impedance (>100 kΩ) sensors.',
    },
    {
      metric: 'Quiescent Current / Ch (Iq)',
      unit: 'µA/ch',
      part_a_value: fmtCited(sA.iq_per_ch_typ_ua, 'µA/ch'),
      part_b_value: fmtCited(sB.iq_per_ch_typ_ua, 'µA/ch'),
      winner: compareLowerBetter(sA.iq_per_ch_typ_ua.value, sB.iq_per_ch_typ_ua.value),
      note: 'Multiply by channel count for total IC standby current draw.',
    },
    {
      metric: 'Rail-to-Rail Input / Output',
      unit: '—',
      part_a_value: `IN: ${sA.rail_to_rail_in ? 'Yes' : 'No'} · OUT: ${sA.rail_to_rail_out ? 'Yes' : 'No'}`,
      part_b_value: `IN: ${sB.rail_to_rail_in ? 'Yes' : 'No'} · OUT: ${sB.rail_to_rail_out ? 'Yes' : 'No'}`,
      winner:
        rrScore(sA) === rrScore(sB) ? 'TIE' : rrScore(sA) > rrScore(sB) ? 'A' : 'B',
      note: 'RRIO prevents clipping on low-voltage 3.3 V single-supply ADC buffers.',
    },
    {
      metric: 'CMRR (typ) & Input Noise',
      unit: 'dB · nV/√Hz',
      part_a_value: `${fmtCited(sA.cmrr_typ_db, 'dB')} · ${fmtCited(sA.input_noise_nv_rt_hz, 'nV/√Hz')}`,
      part_b_value: `${fmtCited(sB.cmrr_typ_db, 'dB')} · ${fmtCited(sB.input_noise_nv_rt_hz, 'nV/√Hz')}`,
      winner: compareCmrrAndNoise(sA, sB),
      note: 'Winner requires superiority on both CMRR (higher) and input voltage noise (lower); mixed tradeoffs stay CONTEXT.',
    },
    {
      metric: 'Thermal Resistance (θJA) & Tj,max',
      unit: '°C/W · °C',
      part_a_value: `${fmtNum(pA.theta_ja_c_per_w.value)} °C/W (p.${pA.theta_ja_c_per_w.page}) · ${fmtNum(pA.tj_max_c.value)} °C`,
      part_b_value: `${fmtNum(pB.theta_ja_c_per_w.value)} °C/W (p.${pB.theta_ja_c_per_w.page}) · ${fmtNum(pB.tj_max_c.value)} °C`,
      winner: compareLowerBetter(pA.theta_ja_c_per_w.value, pB.theta_ja_c_per_w.value),
      note: 'Important when driving heavy resistive loads or high supply rails.',
    },
  ];
}

export function buildParameterMatrix(a, b) {
  if (a.category === b.category) {
    if (a.category === 'ldo') return buildLdoParameterMatrix(a, b);
    if (a.category === 'dcdc') return buildDcdcParameterMatrix(a, b);
    return buildOpampParameterMatrix(a, b);
  }
  const pA = a.package;
  const pB = b.package;
  return [
    {
      metric: 'Device Category',
      unit: '—',
      part_a_value: `${a.category.toUpperCase()} (${a.sub_topology})`,
      part_b_value: `${b.category.toUpperCase()} (${b.sub_topology})`,
      winner: 'CONTEXT',
      note: 'Cross-category comparison — parts serve different circuit functions.',
    },
    {
      metric: 'Package & Exposed Pad',
      unit: '—',
      part_a_value: `${pA.code} (${pA.mfg_package_code}, EP: ${pA.exposed_pad.present ? pA.exposed_pad.net : 'None'}, p.${pA.pinout_source_page})`,
      part_b_value: `${pB.code} (${pB.mfg_package_code}, EP: ${pB.exposed_pad.present ? pB.exposed_pad.net : 'None'}, p.${pB.pinout_source_page})`,
      winner: pA.code === pB.code && pA.exposed_pad.net === pB.exposed_pad.net ? 'TIE' : 'CONTEXT',
      note: 'Verify PCB land pattern and thermal tab net.',
    },
    {
      metric: 'Thermal Resistance (θJA)',
      unit: '°C/W',
      part_a_value: fmtCited(pA.theta_ja_c_per_w, '°C/W'),
      part_b_value: fmtCited(pB.theta_ja_c_per_w, '°C/W'),
      winner: compareLowerBetter(pA.theta_ja_c_per_w.value, pB.theta_ja_c_per_w.value),
      note: 'Lower θJA yields lower junction temperature rise at equal power dissipation.',
    },
    {
      metric: 'Max Junction Temp (Tj,max)',
      unit: '°C',
      part_a_value: fmtCited(pA.tj_max_c, '°C'),
      part_b_value: fmtCited(pB.tj_max_c, '°C'),
      winner: compareHigherBetter(pA.tj_max_c.value, pB.tj_max_c.value, 0.01),
      note: 'Keep steady-state Tj at least 15–25 °C below Tj,max.',
    },
    {
      metric: 'Ambient Temp Grade',
      unit: '°C',
      part_a_value: `${a.temp_grade.ta_min_c}..${a.temp_grade.ta_max_c} °C (${a.temp_grade.grade_label})`,
      part_b_value: `${b.temp_grade.ta_min_c}..${b.temp_grade.ta_max_c} °C (${b.temp_grade.grade_label})`,
      winner: compareHigherBetter(
        a.temp_grade.ta_max_c - a.temp_grade.ta_min_c,
        b.temp_grade.ta_max_c - b.temp_grade.ta_min_c,
      ),
      note: 'Verify cold-start and hot-enclosure ambient bounds.',
    },
    {
      metric: 'Lifecycle Status',
      unit: '—',
      part_a_value: a.lifecycle_status,
      part_b_value: b.lifecycle_status,
      winner:
        a.lifecycle_status === b.lifecycle_status
          ? 'TIE'
          : a.lifecycle_status === 'Active'
            ? 'A'
            : b.lifecycle_status === 'Active'
              ? 'B'
              : 'CONTEXT',
      note: 'Avoid EOL/NRND devices for new production designs.',
    },
  ];
}

function summarizeGotcha(part) {
  const g = part.design_gotchas?.[0];
  if (!g) return `${part.opn} datasheet constraints`;
  const pg = typeof g.page === 'number' ? ` (p.${g.page})` : '';
  return `${part.opn} "${g.title}"${pg}`;
}

function chooseWhenClause(part, other) {
  const reasons = [];
  if (part.category === 'ldo') {
    const s = part.specs;
    const o = other.specs;
    if (s.iout_max_ma.value > o.iout_max_ma.value * 1.15) {
      reasons.push(`load current exceeds ${fmtNum(o.iout_max_ma.value)} mA (up to ${fmtNum(s.iout_max_ma.value)} mA)`);
    }
    if (s.iq_typ_ua.value < o.iq_typ_ua.value * 0.6) {
      reasons.push(`battery sleep budget demands ${fmtNum(s.iq_typ_ua.value)} µA Iq`);
    }
    if (s.vin_max_v.value > o.vin_max_v.value * 1.15) {
      reasons.push(`input rails climb above ${fmtNum(o.vin_max_v.value)} V (rated to ${fmtNum(s.vin_max_v.value)} V)`);
    }
    if (s.ceramic_cap_stable && !o.ceramic_cap_stable) {
      reasons.push('your BOM standardizes on low-ESR MLCC ceramic output capacitors');
    }
    if (s.dropout_typ_mv.value < o.dropout_typ_mv.value * 0.7) {
      reasons.push(`low Vin-Vout headroom requires ${fmtNum(s.dropout_typ_mv.value)} mV dropout`);
    }
    if (part.package.theta_ja_c_per_w.value < other.package.theta_ja_c_per_w.value * 0.85) {
      reasons.push(`lower package θJA (${fmtNum(part.package.theta_ja_c_per_w.value)} °C/W) is needed for thermal margin`);
    }
  } else if (part.category === 'dcdc') {
    const s = part.specs;
    const o = other.specs;
    if (s.topology !== o.topology) {
      reasons.push(`your power stage requires a ${s.topology} topology`);
    }
    if (s.synchronous && !o.synchronous) {
      reasons.push('you want synchronous rectification without an external Schottky diode');
    }
    if (s.vin_max_v.value > o.vin_max_v.value * 1.15) {
      reasons.push(`bus voltage exceeds ${fmtNum(o.vin_max_v.value)} V (rated to ${fmtNum(s.vin_max_v.value)} V)`);
    }
    if (s.is_switch_limit === o.is_switch_limit && s.iout_or_isw_max_ma.value > o.iout_or_isw_max_ma.value * 1.15) {
      reasons.push(`higher ${s.is_switch_limit ? 'switch current' : 'load current'} capacity (${fmtNum(s.iout_or_isw_max_ma.value)} mA) is required`);
    }
    if (!s.vout_fixed && !o.vout_fixed && s.vout_max_v.value > o.vout_max_v.value * 1.15) {
      reasons.push(`programmed output rails exceed ${fmtNum(o.vout_max_v.value)} V (up to ${fmtNum(s.vout_max_v.value)} V)`);
    }
    if (s.iq_typ_ua.value < o.iq_typ_ua.value * 0.6) {
      reasons.push(`light-load battery standby needs ${fmtNum(s.iq_typ_ua.value)} µA Iq`);
    }
  } else {
    const s = part.specs;
    const o = other.specs;
    if (s.device_kind !== o.device_kind) {
      reasons.push(
        s.device_kind === 'opamp'
          ? 'the circuit is a linear closed-loop amplifier, buffer, or active filter'
          : `the circuit is an open-loop threshold/window comparator (${s.output_type} output)`,
      );
    }
    if (s.vs_max_v.value > o.vs_max_v.value * 1.15) {
      reasons.push(`supply rails exceed ${fmtNum(o.vs_max_v.value)} V (rated up to ${fmtNum(s.vs_max_v.value)} V)`);
    }
    if (s.gbwp_mhz && o.gbwp_mhz && s.gbwp_mhz.value > o.gbwp_mhz.value * 1.5) {
      reasons.push(`closed-loop signal bandwidth requires ${fmtNum(s.gbwp_mhz.value)} MHz GBWP`);
    }
    if (s.vos_max_mv.value < o.vos_max_mv.value * 0.5) {
      reasons.push(`DC precision demands <= ${fmtNum(s.vos_max_mv.value)} mV max Vos`);
    }
    if (s.ib_typ_pa.value < o.ib_typ_pa.value * 0.1) {
      reasons.push(`high-impedance sensors require pA-class input bias (${fmtNum(s.ib_typ_pa.value)} pA)`);
    }
    if (s.rail_to_rail_in && s.rail_to_rail_out && (!o.rail_to_rail_in || !o.rail_to_rail_out)) {
      reasons.push('single-supply ADC headroom demands full Rail-to-Rail I/O swing');
    }
    if (s.iq_per_ch_typ_ua.value < o.iq_per_ch_typ_ua.value * 0.6) {
      reasons.push(`ultra-low supply current (${fmtNum(s.iq_per_ch_typ_ua.value)} µA/ch) is prioritized`);
    }
    if (s.device_kind === 'comparator' && o.device_kind === 'comparator' && s.prop_delay_ns && o.prop_delay_ns && s.prop_delay_ns.value < o.prop_delay_ns.value * 0.7) {
      reasons.push(`fast trip response requires ${fmtNum(s.prop_delay_ns.value)} ns propagation delay`);
    }
  }
  if (reasons.length === 0) {
    reasons.push(
      `matching your existing ${part.manufacturer} ${part.package.code} (${part.package.mfg_package_code}) qualification and ${part.temp_grade.ta_min_c}..${part.temp_grade.ta_max_c} °C grade`,
    );
  }
  return reasons.slice(0, 2).join(' or ');
}

/**
 * Rich, pair-specific engineering analysis (>100 words, zero boilerplate template repetition).
 */
export function buildEngineeringVerdict(partA, partB, evalRes) {
  const pA = partA.package;
  const pB = partB.package;

  if (partA.category !== partB.category) {
    const reasons = evalRes.level3Reasons.slice(0, 3).join('; ');
    return `${partA.opn} (${partA.manufacturer}, ${partA.category.toUpperCase()}, ${pA.code}) and ${partB.opn} (${partB.manufacturer}, ${partB.category.toUpperCase()}, ${pB.code}) are NOT interchangeable (Level 3 PCB Layout / Circuit Change Required) due to ${reasons}. These devices belong to different IC functional families and cannot substitute for one another without full circuit redesign. Primary bench gotchas to watch: ${summarizeGotcha(partA)} and ${summarizeGotcha(partB)}. Always verify Pin 1 orientation (${pA.pinout_view} p.${pA.pinout_source_page} vs ${pB.pinout_view} p.${pB.pinout_source_page}) and official datasheets prior to PCB release.`;
  }

  const level = evalRes.compatibility_level;

  // (a) Compatibility class & root cause
  let rootCause = '';
  if (level === 'LEVEL_1_CANDIDATE_DROP_IN') {
    rootCause = `${partA.opn} (${partA.manufacturer}, ${pA.code}) and ${partB.opn} (${partB.manufacturer}, ${pB.code}) qualify as Level 1 Candidate Drop-In peers: all ${pA.pin_count} pins share identical electrical roles, exposed-pad nets match (${pA.exposed_pad.present ? pA.exposed_pad.net : 'no EP'}), and thermal/voltage/temperature-grade margins remain aligned.`;
  } else if (level === 'LEVEL_2_TUNING_REQUIRED') {
    const reasons = evalRes.level2Reasons.slice(0, 3).join('; ');
    rootCause = `${partA.opn} (${partA.manufacturer}, ${pA.code}) and ${partB.opn} (${partB.manufacturer}, ${pB.code}) are Level 2 Functional / Tuning Required alternatives: the PCB land pattern is compatible, but passive retuning or rating derating is mandatory because ${reasons}.`;
  } else {
    const reasons = evalRes.level3Reasons.slice(0, 3).join('; ');
    const conflictPins = evalRes.pin_diff
      .filter((d) => d.status === 'MISMATCH')
      .map((d) => `Pin ${d.pin} (${d.part_a_role} vs ${d.part_b_role})`);
    const pinSummary =
      conflictPins.length > 0 ? ` Specific pin conflicts: ${conflictPins.slice(0, 4).join(', ')}.` : '';
    rootCause = `${partA.opn} (${partA.manufacturer}, ${pA.code}) and ${partB.opn} (${partB.manufacturer}, ${pB.code}) are NOT drop-in interchangeable (Level 3 PCB Layout / Circuit Change Required) due to ${reasons}.${pinSummary}`;
  }

  // Pair-specific quantitative physics & thermal delta
  let physicsInsight = '';
  if (partA.category === 'ldo') {
    const sA = partA.specs;
    const sB = partB.specs;
    const voutRef = Math.min(sA.vout_v.value, sB.vout_v.value);
    const vinTest = Math.max(
      Math.min(sA.vin_max_v.value, sB.vin_max_v.value),
      voutRef + 1.0,
    );
    const realisticVin = vinTest >= 5.0 && voutRef <= 3.6 ? 5.0 : Number((voutRef + 1.5).toFixed(1));
    const iTestMa = Math.min(sA.iout_max_ma.value, sB.iout_max_ma.value, 150);
    const pdW = Math.max(realisticVin - voutRef, 0.5) * (iTestMa / 1000);
    const dtA = pdW * pA.theta_ja_c_per_w.value;
    const dtB = pdW * pB.theta_ja_c_per_w.value;
    const iqRatio =
      Math.max(sA.iq_typ_ua.value, sB.iq_typ_ua.value) /
      Math.max(Math.min(sA.iq_typ_ua.value, sB.iq_typ_ua.value), 0.01);
    physicsInsight = ` Under a representative ${fmtNum(realisticVin, 1)} V → ${fmtNum(voutRef, 2)} V rail at ${fmtNum(iTestMa, 0)} mA (${fmtNum(pdW * 1000, 0)} mW), estimated self-heating is ΔTj ≈ ${fmtNum(dtA, 1)} °C on ${partA.opn} (θJA ${fmtNum(pA.theta_ja_c_per_w.value)} °C/W) vs ${fmtNum(dtB, 1)} °C on ${partB.opn} (θJA ${fmtNum(pB.theta_ja_c_per_w.value)} °C/W), while quiescent draw spans a ${fmtNum(iqRatio, 1)}x ratio (${fmtCited(sA.iq_typ_ua, 'µA')} vs ${fmtCited(sB.iq_typ_ua, 'µA')}).`;
  } else if (partA.category === 'dcdc') {
    const sA = partA.specs;
    const sB = partB.specs;
    const fswRatio =
      Math.max(sA.fsw_typ_khz.value, sB.fsw_typ_khz.value) /
      Math.max(Math.min(sA.fsw_typ_khz.value, sB.fsw_typ_khz.value), 1);
    const vrefNote =
      sA.vref_v && sB.vref_v
        ? `feedback Vref ${fmtCited(sA.vref_v, 'V')} vs ${fmtCited(sB.vref_v, 'V')}`
        : `output mode ${sA.vout_fixed ? 'fixed' : 'adjustable'} vs ${sB.vout_fixed ? 'fixed' : 'adjustable'}`;
    physicsInsight = ` Power-stage deltas: ${sA.topology} (${sA.synchronous ? 'sync' : 'non-sync'}) vs ${sB.topology} (${sB.synchronous ? 'sync' : 'non-sync'}), switching frequency ${fmtCited(sA.fsw_typ_khz, 'kHz')} vs ${fmtCited(sB.fsw_typ_khz, 'kHz')} (${fmtNum(fswRatio, 1)}x ratio), typical inductor ${fmtCited(sA.inductor_typ_uh, 'µH')} vs ${fmtCited(sB.inductor_typ_uh, 'µH')}, ${vrefNote}, and package θJA ${fmtNum(pA.theta_ja_c_per_w.value)} vs ${fmtNum(pB.theta_ja_c_per_w.value)} °C/W.`;
  } else {
    const sA = partA.specs;
    const sB = partB.specs;
    const ibRatio =
      Math.max(sA.ib_typ_pa.value, sB.ib_typ_pa.value) /
      Math.max(Math.min(sA.ib_typ_pa.value, sB.ib_typ_pa.value), 0.1);
    const speedPart =
      sA.device_kind === 'opamp' && sB.device_kind === 'opamp' && sA.gbwp_mhz && sB.gbwp_mhz
        ? `GBWP ${fmtCited(sA.gbwp_mhz, 'MHz')} vs ${fmtCited(sB.gbwp_mhz, 'MHz')}`
        : sA.device_kind === 'comparator' && sB.device_kind === 'comparator' && sA.prop_delay_ns && sB.prop_delay_ns
          ? `propagation delay ${fmtCited(sA.prop_delay_ns, 'ns')} vs ${fmtCited(sB.prop_delay_ns, 'ns')}`
          : `${sA.device_kind} (${sA.output_type}) vs ${sB.device_kind} (${sB.output_type})`;
    const noisePart =
      sA.input_noise_nv_rt_hz && sB.input_noise_nv_rt_hz
        ? `, voltage noise ${fmtNum(sA.input_noise_nv_rt_hz.value)} vs ${fmtNum(sB.input_noise_nv_rt_hz.value)} nV/√Hz`
        : '';
    physicsInsight = ` Signal-chain deltas: ${speedPart}, supply ceiling ${fmtCited(sA.vs_max_v, 'V')} vs ${fmtCited(sB.vs_max_v, 'V')}, Vos ${fmtCited(sA.vos_max_mv, 'mV')} vs ${fmtCited(sB.vos_max_mv, 'mV')}, Ib ${fmtNum(ibRatio, 0)}x gap (${fmtNum(sA.ib_typ_pa.value)} vs ${fmtNum(sB.ib_typ_pa.value)} pA)${noisePart}.`;
  }

  // (b) Concrete primary design gotchas
  const gotchaLine = ` Primary bench gotchas to watch: ${summarizeGotcha(partA)} and ${summarizeGotcha(partB)}.`;

  // (c) Clear directional BOM decision + AUD-04 verification reminder
  const decisionLine = ` BOM decision: Choose ${partA.opn} when ${chooseWhenClause(partA, partB)}; choose ${partB.opn} when ${chooseWhenClause(partB, partA)}. Always verify Pin 1 orientation (${pA.pinout_view} p.${pA.pinout_source_page} vs ${pB.pinout_view} p.${pB.pinout_source_page}) and official datasheets on hardware prototypes prior to production.`;

  return `${rootCause}${physicsInsight}${gotchaLine}${decisionLine}`;
}
