#!/usr/bin/env node
/**
 * Stage 3: Deterministic Cross-Reference & Comparison Engine (AUD-02, AUD-04, AUD-06)
 *
 * Loads Golden Parts from `data/parts/**\/*.json`, verifies each part through Stage 2
 * (`verifyGoldenPart`), enforces bidirectional disk <-> manifest parity, and deterministically
 * generates (via staging directory + atomic swap):
 *   - N normalized 1:1 comparisons from manifest vs_pairs (`data/generated/vs/<part_a>-vs-<part_b>.json`)
 *   - 1 alternative hub per verified part (`data/generated/alt/<slug>-alternatives.json`)
 *   - 1 summary index (`data/generated/xref-index.json`)
 *
 * Compatibility evaluation, pin-diff, EP evaluation, parameter matrix, and verdict generation
 * are imported from the single canonical core: `web/src/lib/xref-core.mjs`.
 *
 * Usage:
 *   node pipeline/stage3_xref_engine.mjs
 *   node pipeline/stage3_xref_engine.mjs --check   (dry-run into a temp dir + invariant assertions; data/generated untouched)
 *   node pipeline/stage3_xref_engine.mjs --parts-dir data/parts --manifest data/pilot-manifest.json --out-dir data/generated
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AltHubSchema,
  VsComparisonSchema,
} from '../schemas/part-schema.v2.mjs';
import { verifyGoldenPart } from './stage2_physics_verifier.mjs';
import {
  COMPATIBILITY_BADGES,
  LEVEL_PRIORITY,
  LIFECYCLE_PENALTY,
  buildEngineeringVerdict,
  buildParameterMatrix,
  dcdcNominalVout,
  evaluateCompatibility,
  evaluateReplacement,
  fmtEsrWindow,
  fmtNum,
  isLifecycleRestricted,
  isOpenOutput,
  normalizePinName,
  normalizeVsPair,
} from '../web/src/lib/xref-core.mjs';

export {
  COMPATIBILITY_BADGES,
  evaluateCompatibility,
  evaluateReplacement,
  normalizeVsPair,
};

function collectJsonFiles(dirPath) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsonFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

export function buildVsComparison(partA, partB, generatedAt) {
  const norm = normalizeVsPair(partA.slug, partB.slug);
  const [first, second] =
    partA.slug === norm.part_a_slug ? [partA, partB] : [partB, partA];

  const evalRes = evaluateCompatibility(first, second);
  const parameterMatrix = buildParameterMatrix(first, second);

  const record = {
    schema_version: '2.0.0',
    slug: norm.slug,
    category: first.category,
    part_a_slug: first.slug,
    part_b_slug: second.slug,
    part_a_opn: first.opn,
    part_b_opn: second.opn,
    compatibility_level: evalRes.compatibility_level,
    compatibility_badge: evalRes.compatibility_badge,
    package_match: evalRes.package_match,
    pinout_exact_match: evalRes.pinout_exact_match,
    exposed_pad_match: evalRes.exposed_pad_match,
    pin_diff: evalRes.pin_diff,
    parameter_matrix: parameterMatrix,
    swap_risks: evalRes.swap_risks,
    engineering_verdict: buildEngineeringVerdict(first, second, evalRes),
    generated_at: generatedAt,
  };

  return VsComparisonSchema.parse(record);
}

function scoreCandidate(target, cand, evalRes) {
  let score = 0;
  if (evalRes.compatibility_level === 'LEVEL_1_CANDIDATE_DROP_IN') {
    score = 78;
    if (evalRes.package_match) score += 6;
    if (evalRes.pinout_exact_match) score += 5;
  } else if (evalRes.compatibility_level === 'LEVEL_2_TUNING_REQUIRED') {
    score = 56;
    if (evalRes.package_match) score += 5;
    if (evalRes.pinout_exact_match) score += 4;
  } else {
    score = 32;
    if (target.sub_topology === cand.sub_topology) score += 8;
    if (evalRes.package_match) score += 4;
  }

  if (target.category === 'ldo') {
    const t = target.specs;
    const c = cand.specs;
    if (c.iout_max_ma.value >= t.iout_max_ma.value) score += 3;
    else if (c.iout_max_ma.value < 0.7 * t.iout_max_ma.value) score -= 5;

    if (c.vin_max_v.value >= t.vin_max_v.value) score += 3;
    else if (c.vin_max_v.value < 0.7 * t.vin_max_v.value) score -= 5;

    if (c.iq_typ_ua.value < t.iq_typ_ua.value * 0.5) score += 3;
    if (c.dropout_typ_mv.value < t.dropout_typ_mv.value * 0.8) score += 2;
    if (c.ceramic_cap_stable && !t.ceramic_cap_stable) score += 3;
    if (!c.ceramic_cap_stable && t.ceramic_cap_stable) score -= 5;
  } else if (target.category === 'dcdc') {
    const t = target.specs;
    const c = cand.specs;
    if (c.topology === t.topology) score += 4;
    else score -= 8;

    if (c.synchronous && !t.synchronous) score += 3;
    if (c.vin_max_v.value >= t.vin_max_v.value) score += 2;
    // Never compare iout_or_isw_max_ma across mismatched is_switch_limit
    if (
      c.is_switch_limit === t.is_switch_limit &&
      c.iout_or_isw_max_ma.value >= t.iout_or_isw_max_ma.value
    ) {
      score += 2;
    }
    if (c.iq_typ_ua.value < t.iq_typ_ua.value * 0.5) score += 2;
  } else {
    const t = target.specs;
    const c = cand.specs;
    if (c.device_kind !== t.device_kind) {
      score -= 45;
    } else if (c.output_type !== t.output_type) {
      score -= 18;
    } else {
      score += 4;
    }
    if (c.channels === t.channels) score += 3;
    if (c.vs_max_v.value >= t.vs_max_v.value) score += 2;
    else if (c.vs_max_v.value < 0.5 * t.vs_max_v.value) score -= 6;
    if (c.rail_to_rail_in && c.rail_to_rail_out) score += 2;
    if (c.vos_max_mv.value < t.vos_max_mv.value) score += 2;
  }

  // Lifecycle sourcing risk penalty (EOL -35, NRND -20)
  const lifecyclePenalty = LIFECYCLE_PENALTY[String(cand.lifecycle_status || '').toUpperCase()] || 0;
  score -= lifecyclePenalty;

  // Level 3 candidates cap at 45 so Active L2 options always outrank L3
  if (evalRes.compatibility_level === 'LEVEL_3_LAYOUT_CHANGE') {
    score = Math.min(score, 45);
  }

  return Math.max(10, Math.min(99, Math.round(score)));
}

function isCrossKind(target, cand) {
  if (target.category === 'opamp') return target.specs.device_kind !== cand.specs.device_kind;
  if (target.category === 'dcdc') return target.specs.topology !== cand.specs.topology;
  return false;
}

function classifyTierTag(target, cand, evalRes, isTopDropIn) {
  if (isLifecycleRestricted(cand.lifecycle_status)) {
    return 'Lifecycle Warning (EOL/NRND)';
  }
  if (evalRes.compatibility_level === 'LEVEL_3_LAYOUT_CHANGE' || isCrossKind(target, cand)) {
    return 'Functional Alternative (Layout Change)';
  }
  if (evalRes.compatibility_level === 'LEVEL_1_CANDIDATE_DROP_IN' && isTopDropIn) {
    return 'Candidate Drop-In';
  }

  if (target.category === 'ldo') {
    if (cand.specs.iq_typ_ua.value <= target.specs.iq_typ_ua.value * 0.35) {
      return 'Ultra-Low Iq Upgrade';
    }
    if (cand.specs.iout_max_ma.value >= target.specs.iout_max_ma.value * 1.25) {
      return 'Higher Current / Margin';
    }
    if (cand.specs.vin_max_v.value >= target.specs.vin_max_v.value * 1.25) {
      return 'Higher Voltage Margin';
    }
  } else if (target.category === 'dcdc') {
    if (cand.specs.iq_typ_ua.value <= target.specs.iq_typ_ua.value * 0.35) {
      return 'Ultra-Low Iq Upgrade';
    }
    if (
      cand.specs.is_switch_limit === target.specs.is_switch_limit &&
      cand.specs.iout_or_isw_max_ma.value >= target.specs.iout_or_isw_max_ma.value * 1.25
    ) {
      return 'Higher Current / Margin';
    }
    if (cand.specs.vin_max_v.value >= target.specs.vin_max_v.value * 1.25) {
      return 'Higher Voltage Margin';
    }
  } else {
    if (cand.specs.iq_per_ch_typ_ua.value <= target.specs.iq_per_ch_typ_ua.value * 0.35) {
      return 'Ultra-Low Iq Upgrade';
    }
    if (
      cand.specs.iout_short_ma &&
      target.specs.iout_short_ma &&
      cand.specs.iout_short_ma.value >= target.specs.iout_short_ma.value * 1.25
    ) {
      return 'Higher Current / Margin';
    }
    if (cand.specs.vs_max_v.value >= target.specs.vs_max_v.value * 1.3) {
      return 'Higher Voltage Margin';
    }
  }

  return evalRes.compatibility_level === 'LEVEL_1_CANDIDATE_DROP_IN'
    ? 'Candidate Drop-In'
    : 'Value / Second-Source';
}

function summarizeAdvantageAndTradeoff(target, cand, evalRes) {
  const adv = [];
  const trade = [];

  if (target.category === 'ldo') {
    const t = target.specs;
    const c = cand.specs;
    if (c.iq_typ_ua.value < t.iq_typ_ua.value * 0.8) {
      adv.push(`Lower Iq (${fmtNum(c.iq_typ_ua.value)} µA vs ${fmtNum(t.iq_typ_ua.value)} µA)`);
    } else if (c.iq_typ_ua.value > t.iq_typ_ua.value * 1.3) {
      trade.push(`Higher Iq (${fmtNum(c.iq_typ_ua.value)} µA vs ${fmtNum(t.iq_typ_ua.value)} µA)`);
    }

    if (c.iout_max_ma.value > t.iout_max_ma.value * 1.15) {
      adv.push(`Higher Iout (${fmtNum(c.iout_max_ma.value)} mA vs ${fmtNum(t.iout_max_ma.value)} mA)`);
    } else if (c.iout_max_ma.value < t.iout_max_ma.value * 0.85) {
      trade.push(`Lower Iout (${fmtNum(c.iout_max_ma.value)} mA vs ${fmtNum(t.iout_max_ma.value)} mA)`);
    }

    if (c.vin_max_v.value > t.vin_max_v.value * 1.15) {
      adv.push(`Higher Vin,max (${fmtNum(c.vin_max_v.value)} V vs ${fmtNum(t.vin_max_v.value)} V)`);
    } else if (c.vin_max_v.value < t.vin_max_v.value * 0.85) {
      trade.push(`Lower Vin,max (${fmtNum(c.vin_max_v.value)} V vs ${fmtNum(t.vin_max_v.value)} V)`);
    }

    if (c.dropout_typ_mv.value < t.dropout_typ_mv.value * 0.75) {
      adv.push(`Lower dropout (${fmtNum(c.dropout_typ_mv.value)} mV vs ${fmtNum(t.dropout_typ_mv.value)} mV)`);
    } else if (c.dropout_typ_mv.value > t.dropout_typ_mv.value * 1.35) {
      trade.push(`Higher dropout (${fmtNum(c.dropout_typ_mv.value)} mV vs ${fmtNum(t.dropout_typ_mv.value)} mV)`);
    }

    if (c.ceramic_cap_stable && !t.ceramic_cap_stable) {
      adv.push('Ceramic MLCC stable (no tantalum ESR floor)');
    } else if (!c.ceramic_cap_stable && t.ceramic_cap_stable) {
      trade.push('ESR-sensitive output cap required (not ceramic stable)');
    }
  } else if (target.category === 'dcdc') {
    const t = target.specs;
    const c = cand.specs;
    if (c.iq_typ_ua.value < t.iq_typ_ua.value * 0.75) {
      adv.push(`Lower Iq (${fmtNum(c.iq_typ_ua.value)} µA vs ${fmtNum(t.iq_typ_ua.value)} µA)`);
    } else if (c.iq_typ_ua.value > t.iq_typ_ua.value * 1.35) {
      trade.push(`Higher Iq (${fmtNum(c.iq_typ_ua.value)} µA vs ${fmtNum(t.iq_typ_ua.value)} µA)`);
    }

    // Only compare current ratings when both share the same basis (Iout vs Isw)
    if (c.is_switch_limit === t.is_switch_limit) {
      const basis = c.is_switch_limit ? 'Isw limit' : 'Iout rating';
      if (c.iout_or_isw_max_ma.value > t.iout_or_isw_max_ma.value * 1.15) {
        adv.push(
          `Higher ${basis} (${fmtNum(c.iout_or_isw_max_ma.value)} mA vs ${fmtNum(t.iout_or_isw_max_ma.value)} mA)`,
        );
      } else if (c.iout_or_isw_max_ma.value < t.iout_or_isw_max_ma.value * 0.85) {
        trade.push(
          `Lower ${basis} (${fmtNum(c.iout_or_isw_max_ma.value)} mA vs ${fmtNum(t.iout_or_isw_max_ma.value)} mA)`,
        );
      }
    } else {
      trade.push(
        `Different current rating basis (${c.is_switch_limit ? 'Isw limit' : 'Iout max'} vs ${t.is_switch_limit ? 'Isw limit' : 'Iout max'})`,
      );
    }

    if (c.synchronous && !t.synchronous) {
      adv.push('Synchronous rectification (no external Schottky)');
    } else if (!c.synchronous && t.synchronous) {
      trade.push('Non-synchronous (requires external catch diode)');
    }

    if (c.topology !== t.topology) {
      trade.push(`Different topology (${c.topology} vs ${t.topology})`);
    }
    if (c.vin_max_v.value > t.vin_max_v.value * 1.15) {
      adv.push(`Wider Vin,max (${fmtNum(c.vin_max_v.value)} V vs ${fmtNum(t.vin_max_v.value)} V)`);
    } else if (c.vin_max_v.value < t.vin_max_v.value * 0.85) {
      trade.push(`Lower Vin,max (${fmtNum(c.vin_max_v.value)} V vs ${fmtNum(t.vin_max_v.value)} V)`);
    }
  } else {
    const t = target.specs;
    const c = cand.specs;
    if (c.device_kind !== t.device_kind || c.output_type !== t.output_type) {
      trade.push(
        `Different device/output (${c.device_kind} ${c.output_type} vs ${t.device_kind} ${t.output_type})`,
      );
    }
    if (c.vos_max_mv.value < t.vos_max_mv.value * 0.7) {
      adv.push(`Tighter Vos (${fmtNum(c.vos_max_mv.value)} mV vs ${fmtNum(t.vos_max_mv.value)} mV)`);
    } else if (c.vos_max_mv.value > t.vos_max_mv.value * 1.5) {
      trade.push(`Wider Vos (${fmtNum(c.vos_max_mv.value)} mV vs ${fmtNum(t.vos_max_mv.value)} mV)`);
    }

    if (c.gbwp_mhz && t.gbwp_mhz && c.gbwp_mhz.value > t.gbwp_mhz.value * 1.3) {
      adv.push(`Higher GBWP (${fmtNum(c.gbwp_mhz.value)} MHz vs ${fmtNum(t.gbwp_mhz.value)} MHz)`);
    }
    if (c.rail_to_rail_in && c.rail_to_rail_out && (!t.rail_to_rail_in || !t.rail_to_rail_out)) {
      adv.push('Full Rail-to-Rail I/O swing');
    }
    if (c.iq_per_ch_typ_ua.value < t.iq_per_ch_typ_ua.value * 0.75) {
      adv.push(`Lower Iq/ch (${fmtNum(c.iq_per_ch_typ_ua.value)} µA vs ${fmtNum(t.iq_per_ch_typ_ua.value)} µA)`);
    }
    if (c.vs_max_v.value < t.vs_max_v.value * 0.8) {
      trade.push(`Lower Vs,max (${fmtNum(c.vs_max_v.value)} V vs ${fmtNum(t.vs_max_v.value)} V)`);
    } else if (c.vs_max_v.value > t.vs_max_v.value * 1.2) {
      adv.push(`Higher Vs,max (${fmtNum(c.vs_max_v.value)} V vs ${fmtNum(t.vs_max_v.value)} V)`);
    }
  }

  if (evalRes.compatibility_level === 'LEVEL_3_LAYOUT_CHANGE') {
    const crossReason = evalRes.level3Reasons.find((r) =>
      /device kind mismatch|topology mismatch|voltage rail mismatch|rectification mismatch|feedback/.test(r),
    );
    trade.unshift(
      crossReason
        ? `Not drop-in: ${crossReason}`
        : evalRes.package_match
          ? 'Pinout or exposed-pad mismatch requires PCB rerouting'
          : `Package change (${target.package.code} → ${cand.package.code}) requires PCB layout mod`,
    );
  } else if (evalRes.compatibility_level === 'LEVEL_1_CANDIDATE_DROP_IN' && adv.length === 0) {
    adv.push(`Matching ${cand.package.code} pinout & ratings for second-sourcing`);
  }

  if (isLifecycleRestricted(cand.lifecycle_status)) {
    trade.unshift(`[${cand.lifecycle_status}] Not recommended for new production designs`);
  }

  if (adv.length === 0) {
    adv.push(`${cand.manufacturer} multi-source option in ${cand.package.code}`);
  }
  if (trade.length === 0) {
    trade.push(
      `Verify θJA (${cand.package.theta_ja_c_per_w.value} °C/W) and latest ${cand.manufacturer} datasheet revision`,
    );
  }

  return {
    key_advantage: adv.slice(0, 2).join('; '),
    key_tradeoff: trade.slice(0, 2).join('; '),
  };
}

function buildSelectionChecklist(target) {
  if (target.category === 'ldo') {
    return [
      `Verify exact pin numbering on ${target.package.code} (${target.package.pinout.map((p) => `${p.pin}=${p.role}`).join(', ')}) and exposed pad net (${target.package.exposed_pad.present ? target.package.exposed_pad.net : 'None'}).`,
      `Confirm output capacitor ESR stability (${target.specs.ceramic_cap_stable ? 'MLCC stable' : `ESR window ${fmtEsrWindow(target.specs)}`}) and DC-bias derated capacitance >= ${target.specs.min_cout_uf.value} µF.`,
      `Check worst-case junction temperature Tj = Ta + (Vin,max - ${target.specs.vout_v.value} V) × Iout × θJA stays >= 15 °C below Tj,max (${target.package.tj_max_c.value} °C).`,
      `Validate input transient headroom against Vin,max (${target.specs.vin_max_v.value} V rec / ${target.specs.vin_abs_max_v.value} V abs) and Pin 4 (NC vs BYPASS) PCB net connectivity.`,
    ];
  }
  if (target.category === 'dcdc') {
    return [
      `Confirm topology (${target.specs.topology}, ${target.specs.synchronous ? 'synchronous' : 'external Schottky diode'}), pinout, and exposed thermal pad (${target.package.exposed_pad.present ? target.package.exposed_pad.net : 'None'}) on ${target.package.code}.`,
      `Re-verify switching frequency (${target.specs.fsw_typ_khz.value} kHz), inductor value (${target.specs.inductor_typ_uh.value} µH), and inductor Isat margin (>= 25% above peak switch current).`,
      `Check feedback reference Vref (${target.specs.vref_v ? `${target.specs.vref_v.value} V` : 'Fixed internal divider'}) and recalculate R1/R2 divider plus feedforward cap before power-up.`,
      `Audit hot-loop ceramic input/output capacitance placement and thermal dissipation at worst-case Vin and ambient temperature.`,
    ];
  }
  return [
    `Verify device class (${target.specs.device_kind}) and output stage (${target.specs.output_type}) — never substitute an uncompensated comparator for a compensated op-amp, or vice versa, without circuit redesign; only open-collector/open-drain outputs require an external pull-up.`,
    `Confirm supply rail span (${target.specs.vs_min_v.value}–${target.specs.vs_max_v.value} V rec, ${target.specs.vs_abs_max_v.value} V abs max) and exact ${target.package.code} pinout (${target.package.pinout.map((p) => `${p.pin}=${p.role}`).join(', ')}).`,
    `Verify input common-mode headroom (${target.specs.rail_to_rail_in ? 'RR-In' : 'Non-RR-In'}), output swing (${target.specs.rail_to_rail_out ? 'RR-Out' : 'Non-RR-Out'}), and Vos (${target.specs.vos_max_mv.value} mV max) against signal chain budget.`,
    `Check closed-loop bandwidth (GBWP / Acl), full-power slew rate (SR / 2π·Vpeak), and capacitive-load phase margin on the bench.`,
  ];
}

export function buildAltHub(target, allCategoryParts, existingVsSlugs, generatedAt) {
  const scored = [];
  for (const cand of allCategoryParts) {
    if (cand.slug === target.slug) continue;
    // Directional replacement evaluation: upgrading target -> cand is not falsely penalized
    const evalRes = evaluateReplacement(target, cand);
    const norm = normalizeVsPair(target.slug, cand.slug);
    const vsSlug = existingVsSlugs.has(norm.slug) ? norm.slug : null;
    const score = scoreCandidate(target, cand, evalRes);
    scored.push({ cand, evalRes, vsSlug, score });
  }

  const hasSameKind = scored.some((s) => !isCrossKind(target, s.cand));
  scored.sort((x, y) => {
    if (hasSameKind) {
      const xk = isCrossKind(target, x.cand) ? 1 : 0;
      const yk = isCrossKind(target, y.cand) ? 1 : 0;
      if (xk !== yk) return xk - yk;
    }
    const lp =
      LEVEL_PRIORITY[x.evalRes.compatibility_level] -
      LEVEL_PRIORITY[y.evalRes.compatibility_level];
    if (lp !== 0) return lp;
    // Active parts rank ahead of EOL/NRND within the same compatibility level
    const xRestr = isLifecycleRestricted(x.cand.lifecycle_status) ? 1 : 0;
    const yRestr = isLifecycleRestricted(y.cand.lifecycle_status) ? 1 : 0;
    if (xRestr !== yRestr) return xRestr - yRestr;
    if (y.score !== x.score) return y.score - x.score;
    const xHasVs = x.vsSlug ? 1 : 0;
    const yHasVs = y.vsSlug ? 1 : 0;
    if (yHasVs !== xHasVs) return yHasVs - xHasVs;
    return x.cand.slug.localeCompare(y.cand.slug);
  });

  // Include top 8 ranked candidates plus any additional candidates with a dedicated /en/vs/ page
  const selectedSet = new Set();
  const selected = [];
  for (const item of scored) {
    if (selected.length < 8) {
      selected.push(item);
      selectedSet.add(item.cand.slug);
    }
  }
  for (const item of scored) {
    if (item.vsSlug && !selectedSet.has(item.cand.slug)) {
      selected.push(item);
      selectedSet.add(item.cand.slug);
    }
  }

  let l1Count = 0;
  let l2Count = 0;
  let l3Count = 0;
  let seenTopDropIn = false;

  const candidates = selected.map((item) => {
    const lvl = item.evalRes.compatibility_level;
    if (lvl === 'LEVEL_1_CANDIDATE_DROP_IN') l1Count++;
    else if (lvl === 'LEVEL_2_TUNING_REQUIRED') l2Count++;
    else l3Count++;

    const isTopDropIn =
      lvl === 'LEVEL_1_CANDIDATE_DROP_IN' &&
      !isLifecycleRestricted(item.cand.lifecycle_status) &&
      !seenTopDropIn;
    if (isTopDropIn) seenTopDropIn = true;

    const tierTag = classifyTierTag(target, item.cand, item.evalRes, isTopDropIn);
    const { key_advantage, key_tradeoff } = summarizeAdvantageAndTradeoff(
      target,
      item.cand,
      item.evalRes,
    );

    return {
      alt_slug: item.cand.slug,
      alt_opn: item.cand.opn,
      manufacturer: item.cand.manufacturer,
      package_code: item.cand.package.code,
      lifecycle_status: item.cand.lifecycle_status,
      compatibility_level: lvl,
      compatibility_badge: item.evalRes.compatibility_badge,
      tier_tag: tierTag,
      score: item.score,
      key_advantage,
      key_tradeoff,
      vs_slug: item.vsSlug,
    };
  });

  const summary = `Datasheet-verified cross-reference alternatives for ${target.opn} (${target.manufacturer}, ${target.package.code}, ${target.sub_topology}): evaluated ${scored.length} same-category OPNs and shortlisted the top ${candidates.length} ranked replacements (${l1Count} Level 1 Candidate Drop-In, ${l2Count} Level 2 Tuning Required, and ${l3Count} Level 3 Layout Change). Verify pinout, thermal margin, lifecycle status, and official manufacturer datasheets before production.`;

  const record = {
    schema_version: '2.0.0',
    slug: `${target.slug}-alternatives`,
    target_slug: target.slug,
    target_opn: target.opn,
    category: target.category,
    summary,
    candidates,
    selection_checklist: buildSelectionChecklist(target),
    generated_at: generatedAt,
  };

  return AltHubSchema.parse(record);
}

/**
 * Hard engineering invariants (AUD-02/AUD-04). Any violation fails Stage 3.
 */
export function checkVsInvariants(partA, partB, doc) {
  const v = [];
  const lvl = doc.compatibility_level;
  const [a, b] = partA.slug === doc.part_a_slug ? [partA, partB] : [partB, partA];
  if (lvl === 'LEVEL_1_CANDIDATE_DROP_IN') {
    if (!doc.package_match) v.push(`${doc.slug}: L1 with package mismatch (AUD-02).`);
    if (doc.pin_diff.some((d) => d.status !== 'MATCH'))
      v.push(`${doc.slug}: L1 with non-MATCH pin rows.`);
    if (
      doc.pin_diff.some(
        (d) =>
          d.part_a_role === 'OTHER' &&
          d.status === 'MATCH' &&
          normalizePinName(d.part_a_name) !== normalizePinName(d.part_b_name),
      )
    ) {
      v.push(`${doc.slug}: OTHER===OTHER with different pin names counted as MATCH.`);
    }
  }
  if (a.category === 'opamp') {
    if (a.specs.device_kind !== b.specs.device_kind) {
      if (lvl !== 'LEVEL_3_LAYOUT_CHANGE')
        v.push(`${doc.slug}: op-amp vs comparator not Level 3.`);
      if (doc.pinout_exact_match)
        v.push(`${doc.slug}: op-amp vs comparator reported pinout_exact_match=true.`);
    }
    const anyOpen = isOpenOutput(a.specs.output_type) || isOpenOutput(b.specs.output_type);
    const text = [...doc.swap_risks, ...doc.pin_diff.map((d) => d.note)].join(' ');
    if (!anyOpen && /requires external pull-up|CANNOT pull high/i.test(text))
      v.push(`${doc.slug}: false open-collector/pull-up claim on push-pull pair.`);
  }
  if (a.category === 'dcdc') {
    if (a.specs.topology !== b.specs.topology && lvl !== 'LEVEL_3_LAYOUT_CHANGE')
      v.push(`${doc.slug}: DC-DC topology mismatch not Level 3.`);
    if (a.specs.synchronous !== b.specs.synchronous && lvl !== 'LEVEL_3_LAYOUT_CHANGE')
      v.push(`${doc.slug}: DC-DC sync vs non-sync mismatch not Level 3.`);
    if (a.specs.vout_fixed !== b.specs.vout_fixed && lvl !== 'LEVEL_3_LAYOUT_CHANGE')
      v.push(`${doc.slug}: DC-DC fixed vs adj mismatch not Level 3.`);
    if (a.specs.vout_fixed && b.specs.vout_fixed) {
      const va = dcdcNominalVout(a.specs).value;
      const vb = dcdcNominalVout(b.specs).value;
      if (Math.abs(va - vb) > 0.05 && lvl !== 'LEVEL_3_LAYOUT_CHANGE')
        v.push(`${doc.slug}: fixed DC-DC Vout mismatch (${va} vs ${vb}) not Level 3.`);
    }
    const hasBoostOrIsw =
      a.specs.topology === 'boost' ||
      b.specs.topology === 'boost' ||
      a.specs.is_switch_limit ||
      b.specs.is_switch_limit;
    const text = [
      ...doc.swap_risks,
      ...doc.parameter_matrix.map((m) => m.note),
      doc.engineering_verdict,
    ].join(' ');
    if (!hasBoostOrIsw && /boost Iout,max|boost\/switch-limited/i.test(text)) {
      v.push(`${doc.slug}: false boost Iout<Isw text emitted on non-boost continuous-Iout pair.`);
    }
  }
  if (a.category === 'ldo') {
    if (
      (a.specs.vout_fixed !== b.specs.vout_fixed ||
        (a.specs.vout_fixed && Math.abs(a.specs.vout_v.value - b.specs.vout_v.value) > 0.05)) &&
      lvl !== 'LEVEL_3_LAYOUT_CHANGE'
    ) {
      v.push(`${doc.slug}: fixed LDO Vout or fixed/adj mismatch not Level 3.`);
    }
    if (
      !a.specs.vout_fixed &&
      !b.specs.vout_fixed &&
      Math.abs(a.specs.vout_v.value - b.specs.vout_v.value) /
        Math.max(Math.abs(a.specs.vout_v.value), Math.abs(b.specs.vout_v.value), 1e-9) >
        0.02 &&
      lvl === 'LEVEL_1_CANDIDATE_DROP_IN'
    ) {
      v.push(`${doc.slug}: adjustable LDO Vref mismatch >2% allowed as Level 1.`);
    }
  }
  if (a.category === 'ldo' || a.category === 'dcdc') {
    const ea = a.specs.en_abs_max_v?.value ?? null;
    const eb = b.specs.en_abs_max_v?.value ?? null;
    const enCliff =
      (ea !== null && ea < b.specs.vin_max_v.value) ||
      (eb !== null && eb < a.specs.vin_max_v.value) ||
      (ea !== null && eb !== null && Math.min(ea, eb) / Math.max(ea, eb, 1e-9) <= 0.85);
    if (enCliff && lvl === 'LEVEL_1_CANDIDATE_DROP_IN') {
      v.push(`${doc.slug}: EN abs max cliff allowed as Level 1.`);
    }
  }

  // Verdict quality & safety invariants
  const wordCount = doc.engineering_verdict.trim().split(/\s+/).length;
  if (wordCount < 70) {
    v.push(`${doc.slug}: engineering_verdict too short (${wordCount} words).`);
  }
  if (/\bNaN\b|\bundefined\b/i.test(doc.engineering_verdict)) {
    v.push(`${doc.slug}: NaN/undefined leaked into engineering_verdict.`);
  }
  if (/100%\s*drop-?in|guaranteed\s*drop-?in/i.test(doc.engineering_verdict)) {
    v.push(`${doc.slug}: AUD-04 banned absolute drop-in guarantee in verdict.`);
  }
  return v;
}

export function checkAltInvariants(target, altDoc, partsBySlug) {
  const v = [];
  let maxActiveL2 = -Infinity;
  let maxL3 = -Infinity;
  const sameKindExists = altDoc.candidates.some((c) => {
    const p = partsBySlug.get(c.alt_slug);
    return p && !isCrossKind(target, p);
  });
  for (const c of altDoc.candidates) {
    const p = partsBySlug.get(c.alt_slug);
    if (c.compatibility_level === 'LEVEL_2_TUNING_REQUIRED' && !isLifecycleRestricted(c.lifecycle_status)) {
      maxActiveL2 = Math.max(maxActiveL2, c.score);
    }
    if (c.compatibility_level === 'LEVEL_3_LAYOUT_CHANGE') {
      maxL3 = Math.max(maxL3, c.score);
      if (c.score > 45) v.push(`${altDoc.slug}: L3 candidate ${c.alt_slug} score ${c.score} > 45.`);
    }
    if (p && isCrossKind(target, p)) {
      if (c.compatibility_level !== 'LEVEL_3_LAYOUT_CHANGE' && sameKindExists)
        v.push(`${altDoc.slug}: cross-kind ${c.alt_slug} placed in ${c.compatibility_level}.`);
      if (c.tier_tag === 'Ultra-Low Iq Upgrade')
        v.push(`${altDoc.slug}: cross-kind ${c.alt_slug} labelled Ultra-Low Iq Upgrade.`);
    }
    if (isLifecycleRestricted(c.lifecycle_status) && c.tier_tag !== 'Lifecycle Warning (EOL/NRND)') {
      v.push(`${altDoc.slug}: EOL/NRND candidate ${c.alt_slug} missing Lifecycle Warning tier_tag.`);
    }
  }
  if (maxL3 > maxActiveL2 && maxActiveL2 !== -Infinity) {
    v.push(`${altDoc.slug}: L3 score ${maxL3} outranks best Active L2 ${maxActiveL2}.`);
  }
  return v;
}

/**
 * Windows-safe atomic directory replacement via sibling staging + backup/rollback.
 * Leaves `targetDir` untouched if staging validation fails.
 */
function atomicSwapDirectory(stagingDir, targetDir) {
  const parentDir = path.dirname(targetDir);
  const backupDir = path.join(
    parentDir,
    `.xref-backup-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const hadExisting = fs.existsSync(targetDir);
  if (hadExisting) {
    fs.renameSync(targetDir, backupDir);
  }
  try {
    fs.renameSync(stagingDir, targetDir);
  } catch (err) {
    if (hadExisting && fs.existsSync(backupDir) && !fs.existsSync(targetDir)) {
      try {
        fs.renameSync(backupDir, targetDir);
      } catch {
        // best-effort rollback
      }
    }
    throw err;
  }
  if (hadExisting && fs.existsSync(backupDir)) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
}

export function runXrefEngine({
  partsDir = path.resolve('data/parts'),
  manifestPath = path.resolve('data/pilot-manifest.json'),
  outDir = path.resolve('data/generated'),
  allowPartial = false,
} = {}) {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest file not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const partFiles = collectJsonFiles(partsDir);
  if (partFiles.length === 0) {
    throw new Error(`No Golden Part JSON files found in ${partsDir}`);
  }

  const partsBySlug = new Map();
  const partsByCategory = { ldo: [], dcdc: [], opamp: [] };
  const validationFailures = [];

  for (const file of partFiles) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const check = verifyGoldenPart(raw, path.relative(process.cwd(), file));
    if (!check.ok) {
      validationFailures.push({ file, errors: check.errors });
      continue;
    }
    if (partsBySlug.has(raw.slug)) {
      validationFailures.push({
        file,
        errors: [`DUPLICATE_SLUG: '${raw.slug}' already loaded.`],
      });
      continue;
    }
    partsBySlug.set(raw.slug, raw);
    partsByCategory[raw.category].push(raw);
  }

  if (validationFailures.length > 0) {
    const msg = validationFailures
      .map((f) => `${f.file}:\n  - ${f.errors.join('\n  - ')}`)
      .join('\n');
    throw new Error(`Stage 2 verification failed for ${validationFailures.length} part(s):\n${msg}`);
  }

  // Bidirectional disk <-> manifest parity check (AUD-02 single source of truth)
  const manifestSlugs = new Set((manifest.parts || []).map((p) => p.slug));
  const missingManifestParts = (manifest.parts || [])
    .filter((p) => !partsBySlug.has(p.slug))
    .map((p) => p.slug);
  const unlistedDiskParts = [...partsBySlug.keys()]
    .filter((slug) => !manifestSlugs.has(slug))
    .sort();

  if (!allowPartial) {
    const parityErrors = [];
    if (missingManifestParts.length > 0) {
      parityErrors.push(
        `Missing ${missingManifestParts.length} manifest part(s) in ${partsDir}: ${missingManifestParts.join(', ')}`,
      );
    }
    if (unlistedDiskParts.length > 0) {
      parityErrors.push(
        `Unlisted ${unlistedDiskParts.length} disk part(s) in ${partsDir} absent from ${path.basename(manifestPath)}: ${unlistedDiskParts.join(', ')}`,
      );
    }
    if (parityErrors.length > 0) {
      throw new Error(`Disk <-> Manifest parity error:\n  - ${parityErrors.join('\n  - ')}`);
    }
  }

  const generatedAt = new Date().toISOString().slice(0, 10);
  const resolvedOutDir = path.resolve(outDir);
  const parentDir = path.dirname(resolvedOutDir);
  fs.mkdirSync(parentDir, { recursive: true });
  const stagingDir = path.join(
    parentDir,
    `.xref-staging-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const vsDir = path.join(stagingDir, 'vs');
  const altDir = path.join(stagingDir, 'alt');
  fs.mkdirSync(vsDir, { recursive: true });
  fs.mkdirSync(altDir, { recursive: true });

  try {
    const generatedVsSlugs = new Set();
    const invariantViolations = [];
    const vsIndex = [];
    const levelCounts = {
      LEVEL_1_CANDIDATE_DROP_IN: 0,
      LEVEL_2_TUNING_REQUIRED: 0,
      LEVEL_3_LAYOUT_CHANGE: 0,
    };

    for (const pair of manifest.vs_pairs || []) {
      const norm = normalizeVsPair(pair.part_a, pair.part_b);
      if (pair.slug && pair.slug !== norm.slug) {
        throw new Error(
          `AUD-06 Violation: Manifest vs_pair slug '${pair.slug}' is not canonically normalized to '${norm.slug}' (part_a < part_b required).`,
        );
      }
      if (generatedVsSlugs.has(norm.slug)) {
        throw new Error(`Duplicate normalized vs_pair slug '${norm.slug}' in manifest.`);
      }

      const partA = partsBySlug.get(norm.part_a_slug);
      const partB = partsBySlug.get(norm.part_b_slug);
      if (!partA || !partB) {
        if (allowPartial) continue;
        throw new Error(
          `Missing part(s) for vs_pair '${norm.slug}': ${!partA ? norm.part_a_slug : ''} ${!partB ? norm.part_b_slug : ''}`.trim(),
        );
      }

      const vsDoc = buildVsComparison(partA, partB, generatedAt);
      fs.writeFileSync(
        path.join(vsDir, `${vsDoc.slug}.json`),
        `${JSON.stringify(vsDoc, null, 2)}\n`,
        'utf8',
      );
      generatedVsSlugs.add(vsDoc.slug);
      levelCounts[vsDoc.compatibility_level]++;
      invariantViolations.push(...checkVsInvariants(partA, partB, vsDoc));
      vsIndex.push({
        slug: vsDoc.slug,
        category: vsDoc.category,
        part_a_slug: vsDoc.part_a_slug,
        part_b_slug: vsDoc.part_b_slug,
        part_a_opn: vsDoc.part_a_opn,
        part_b_opn: vsDoc.part_b_opn,
        compatibility_level: vsDoc.compatibility_level,
        package_match: vsDoc.package_match,
        pinout_exact_match: vsDoc.pinout_exact_match,
        exposed_pad_match: vsDoc.exposed_pad_match,
      });
    }

    const altIndex = [];
    const orderedParts = [...partsBySlug.values()].sort((a, b) =>
      a.slug.localeCompare(b.slug),
    );
    for (const part of orderedParts) {
      const catParts = partsByCategory[part.category];
      const altDoc = buildAltHub(part, catParts, generatedVsSlugs, generatedAt);
      invariantViolations.push(...checkAltInvariants(part, altDoc, partsBySlug));
      fs.writeFileSync(
        path.join(altDir, `${altDoc.slug}.json`),
        `${JSON.stringify(altDoc, null, 2)}\n`,
        'utf8',
      );
      altIndex.push({
        slug: altDoc.slug,
        target_slug: altDoc.target_slug,
        target_opn: altDoc.target_opn,
        category: altDoc.category,
        candidate_count: altDoc.candidates.length,
        top_candidate: altDoc.candidates[0]?.alt_opn || null,
        top_level: altDoc.candidates[0]?.compatibility_level || null,
      });
    }

    const xrefIndex = {
      schema_version: '2.0.0',
      generated_at: generatedAt,
      counts: {
        parts_verified: orderedParts.length,
        vs_comparisons: vsIndex.length,
        alt_hubs: altIndex.length,
        by_category: {
          ldo: partsByCategory.ldo.length,
          dcdc: partsByCategory.dcdc.length,
          opamp: partsByCategory.opamp.length,
        },
        vs_by_compatibility_level: levelCounts,
      },
      vs_index: vsIndex,
      alt_index: altIndex,
    };

    if (invariantViolations.length > 0) {
      throw new Error(
        `Stage 3 engineering invariant violation(s) (${invariantViolations.length}):\n  - ${invariantViolations.join('\n  - ')}`,
      );
    }

    fs.writeFileSync(
      path.join(stagingDir, 'xref-index.json'),
      `${JSON.stringify(xrefIndex, null, 2)}\n`,
      'utf8',
    );

    // Only publish after every schema and engineering invariant has passed
    atomicSwapDirectory(stagingDir, resolvedOutDir);
    return xrefIndex;
  } finally {
    if (fs.existsSync(stagingDir)) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  }
}

function parseCliArgs(argv) {
  const opts = {
    partsDir: path.resolve('data/parts'),
    manifestPath: path.resolve('data/pilot-manifest.json'),
    outDir: path.resolve('data/generated'),
    allowPartial: false,
    check: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--parts-dir' && argv[i + 1]) {
      opts.partsDir = path.resolve(argv[++i]);
    } else if (arg === '--manifest' && argv[i + 1]) {
      opts.manifestPath = path.resolve(argv[++i]);
    } else if (arg === '--out-dir' && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    } else if (arg === '--allow-partial') {
      opts.allowPartial = true;
    } else if (arg === '--check' || arg === '--dry-run') {
      opts.check = true;
    }
  }
  return opts;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    let tmpParent = null;
    if (opts.check) {
      tmpParent = fs.mkdtempSync(path.join(os.tmpdir(), 'p2p-xref-check-'));
      opts.outDir = path.join(tmpParent, 'generated');
    }
    let summary;
    try {
      summary = runXrefEngine(opts);
    } finally {
      if (tmpParent) fs.rmSync(tmpParent, { recursive: true, force: true });
    }
    if (opts.check) {
      console.log('Stage 3 --check (dry-run): all invariants hold; data/generated left untouched.');
    }
    console.log(
      `Stage 3 XRef Engine PASS: ${summary.counts.parts_verified} parts verified -> ${summary.counts.vs_comparisons} vs comparisons + ${summary.counts.alt_hubs} alt hubs generated.`,
    );
    console.log(
      `Compatibility breakdown: L1=${summary.counts.vs_by_compatibility_level.LEVEL_1_CANDIDATE_DROP_IN}, L2=${summary.counts.vs_by_compatibility_level.LEVEL_2_TUNING_REQUIRED}, L3=${summary.counts.vs_by_compatibility_level.LEVEL_3_LAYOUT_CHANGE}`,
    );
    process.exit(0);
  } catch (err) {
    console.error(`Stage 3 XRef Engine FAIL:\n${err.message}`);
    process.exit(1);
  }
}
