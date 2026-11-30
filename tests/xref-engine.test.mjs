import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VsComparisonSchema } from '../schemas/part-schema.v2.mjs';
import {
  COMPATIBILITY_BADGES,
  buildVsComparison,
  checkVsInvariants,
  evaluateCompatibility,
  evaluateReplacement,
  normalizeVsPair,
} from '../pipeline/stage3_xref_engine.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadPart(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8'));
}

function clone(obj) {
  return structuredClone(obj);
}

// Verified Golden Parts from data/parts/
const AP7313_SAG = loadPart('data/parts/ldo-a/ap7313-33sag-7.json');
const AP7313_SRG = loadPart('data/parts/ldo-a/ap7313-33srg-7.json');
const AMS1117 = loadPart('data/parts/ldo-b/ams1117-3-3.json');
const LM2937 = loadPart('data/parts/ldo-b/lm2937imp-3-3-nopb.json');
const TPS54302 = loadPart('data/parts/dcdc/tps54302ddcr.json');
const TPS563201 = loadPart('data/parts/dcdc/tps563201ddcr.json');
const LM358 = loadPart('data/parts/opamp/lm358dr.json');
const LM393 = loadPart('data/parts/opamp/lm393dr.json');
const TLV74333P = loadPart('data/parts/wave2b-ldo/tlv74333pdbvr.json');
const TPS7A2033P = loadPart('data/parts/ldo-a/tps7a2033pdbvr.json');

describe('Stage 3: Cross-Reference Compatibility Engine', () => {
  it('catches SOT-23-3 pin reversal (AP7313-33SAG-7 vs AP7313-33SRG-7) as Level 3', () => {
    const res = evaluateCompatibility(AP7313_SAG, AP7313_SRG);
    assert.equal(res.package_match, true);
    assert.equal(res.pinout_exact_match, false);
    assert.equal(res.compatibility_level, 'LEVEL_3_LAYOUT_CHANGE');
    assert.equal(res.compatibility_badge, COMPATIBILITY_BADGES.LEVEL_3_LAYOUT_CHANGE);

    const pin1 = res.pin_diff.find((p) => p.pin === 1);
    const pin2 = res.pin_diff.find((p) => p.pin === 2);
    const pin3 = res.pin_diff.find((p) => p.pin === 3);
    assert.equal(pin1.status, 'MISMATCH');
    assert.equal(pin2.status, 'MATCH');
    assert.equal(pin3.status, 'MISMATCH');

    const vsDoc = buildVsComparison(AP7313_SAG, AP7313_SRG, '2026-11-30');
    assert.equal(VsComparisonSchema.safeParse(vsDoc).success, true);
    assert.deepEqual(checkVsInvariants(AP7313_SAG, AP7313_SRG, vsDoc), []);
  });

  it('catches SOT-223 exposed tab short-circuit hazard (AMS1117-3.3 vs LM2937IMP-3.3/NOPB) as Level 3', () => {
    const res = evaluateCompatibility(AMS1117, LM2937);
    assert.equal(res.package_match, true);
    assert.equal(res.exposed_pad_match, false);
    assert.equal(res.pinout_exact_match, false);
    assert.equal(res.compatibility_level, 'LEVEL_3_LAYOUT_CHANGE');
    assert.ok(
      res.swap_risks.some((r) => /SHORT-CIRCUIT HAZARD|tab net conflict/i.test(r)),
      `Expected tab short-circuit warning, got: ${res.swap_risks.join(' | ')}`,
    );

    const vsDoc = buildVsComparison(AMS1117, LM2937, '2026-11-30');
    assert.equal(VsComparisonSchema.safeParse(vsDoc).success, true);
    assert.deepEqual(checkVsInvariants(AMS1117, LM2937, vsDoc), []);
  });

  it('catches Buck VREF / Vout / Vin cliff (TPS54302DDCR vs TPS563201DDCR) and synthetic EN cliffs as Level 2', () => {
    const res = evaluateCompatibility(TPS54302, TPS563201);
    assert.equal(res.package_match, true);
    assert.equal(res.pinout_exact_match, true);
    assert.equal(res.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.ok(
      res.level2Reasons.some((r) => /Vref/i.test(r)),
      `Expected Vref mismatch reason, got: ${res.level2Reasons.join('; ')}`,
    );
    assert.ok(
      res.level2Reasons.some((r) => /Vin,max|Vout,max/i.test(r)),
      `Expected Vin,max/Vout,max rating cliff reason, got: ${res.level2Reasons.join('; ')}`,
    );

    const fbPin = res.pin_diff.find((p) => p.part_a_role === 'FB');
    assert.ok(fbPin, 'Expected FB pin in pin_diff');
    assert.equal(fbPin.status, 'CAUTION');

    // Synthetic EN polarity & floating-default cliff on otherwise identical Buck pair
    const buckA = clone(TPS54302);
    const buckB = clone(TPS54302);
    buckB.slug = 'tps54302ddcr-alt';
    buckB.opn = 'TPS54302DDCR-ALT';
    buckA.specs.en_default_floating = 'enable';
    buckB.specs.en_default_floating = 'disable';
    buckB.specs.en_active_high = false;

    const enRes = evaluateCompatibility(buckA, buckB);
    assert.equal(enRes.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.ok(enRes.swap_risks.some((r) => /ENABLE POLARITY/i.test(r)));
    assert.ok(enRes.swap_risks.some((r) => /EN FLOATING/i.test(r)));

    const vsDoc = buildVsComparison(TPS54302, TPS563201, '2026-11-30');
    assert.equal(VsComparisonSchema.safeParse(vsDoc).success, true);
    assert.deepEqual(checkVsInvariants(TPS54302, TPS563201, vsDoc), []);
  });

  it('blocks Op-Amp vs Comparator swap (LM358DR vs LM393DR) as Level 3 with pinout_exact_match=false', () => {
    const res = evaluateCompatibility(LM358, LM393);
    assert.equal(res.package_match, true);
    assert.equal(res.pinout_exact_match, false);
    assert.equal(res.compatibility_level, 'LEVEL_3_LAYOUT_CHANGE');
    assert.ok(
      res.swap_risks.some((r) => /OP-AMP VS COMPARATOR/i.test(r)),
      `Expected Op-Amp vs Comparator trap warning, got: ${res.swap_risks.join(' | ')}`,
    );
    assert.ok(
      res.swap_risks.some((r) => /open-collector|pull-up/i.test(r)),
      'Expected open-collector pull-up warning',
    );

    const vsDoc = buildVsComparison(LM358, LM393, '2026-11-30');
    assert.equal(VsComparisonSchema.safeParse(vsDoc).success, true);
    assert.deepEqual(checkVsInvariants(LM358, LM393, vsDoc), []);
  });

  it('enforces alphabetical a < b slug normalization (AUD-06)', () => {
    const forward = normalizeVsPair('tps54302ddcr', 'tps563201ddcr');
    const reversed = normalizeVsPair('tps563201ddcr', 'tps54302ddcr');
    assert.deepEqual(forward, {
      part_a_slug: 'tps54302ddcr',
      part_b_slug: 'tps563201ddcr',
      slug: 'tps54302ddcr-vs-tps563201ddcr',
    });
    assert.deepEqual(reversed, forward);

    assert.throws(() => normalizeVsPair('lm358dr', 'lm358dr'), /identical slug/i);

    // Schema rejects non-alphabetical VsComparison documents
    const validDoc = buildVsComparison(TPS563201, TPS54302, '2026-11-30');
    assert.equal(validDoc.part_a_slug, 'tps54302ddcr');
    assert.equal(validDoc.part_b_slug, 'tps563201ddcr');

    const badOrderDoc = {
      ...validDoc,
      part_a_slug: 'tps563201ddcr',
      part_b_slug: 'tps54302ddcr',
      slug: 'tps563201ddcr-vs-tps54302ddcr',
    };
    assert.equal(VsComparisonSchema.safeParse(badOrderDoc).success, false);
  });

  it('enforces strict Level 1 Candidate Drop-In gating (AUD-02 / AUD-04)', () => {
    // 1. Real verified Level 1 Candidate Drop-In pair
    const l1Res = evaluateCompatibility(TLV74333P, TPS7A2033P);
    assert.equal(l1Res.compatibility_level, 'LEVEL_1_CANDIDATE_DROP_IN');
    assert.equal(l1Res.package_match, true);
    assert.equal(l1Res.pinout_exact_match, true);
    assert.equal(l1Res.exposed_pad_match, true);
    assert.match(l1Res.compatibility_badge, /Candidate Drop-In.*Verify Datasheet Before Production/);

    // 2. Footprint-compatible but different package code (SOT-23-5 vs TSOT-23-5) MUST NOT be Level 1
    const sotPart = clone(TLV74333P);
    const tsotPart = clone(TLV74333P);
    tsotPart.slug = 'tlv74333p-tsot';
    tsotPart.opn = 'TLV74333P-TSOT';
    tsotPart.package.code = 'TSOT-23-5';
    const pkgGateRes = evaluateCompatibility(sotPart, tsotPart);
    assert.equal(pkgGateRes.package_match, false);
    assert.equal(pkgGateRes.footprint_compatible, true);
    assert.equal(pkgGateRes.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');

    // 3. LDO Pin 4 NC vs BYPASS MUST NOT be Level 1
    const ncPart = clone(TLV74333P);
    const bypassPart = clone(TLV74333P);
    bypassPart.slug = 'tlv74333p-bypass';
    bypassPart.opn = 'TLV74333P-BYPASS';
    const p4 = bypassPart.package.pinout.find((p) => p.pin === 4);
    assert.ok(p4, 'Expected Pin 4 on SOT-23-5 LDO');
    p4.role = p4.role === 'NC' ? 'BYPASS' : 'NC';
    p4.name = p4.role;
    const pin4Res = evaluateCompatibility(ncPart, bypassPart);
    assert.equal(pin4Res.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.equal(pin4Res.pinout_exact_match, false);

    // 4. Directional replacement: upgrade stays L1, >=20% Iout downgrade drops to L2
    const target = clone(TLV74333P);
    const upgrade = clone(TLV74333P);
    upgrade.slug = 'tlv74333p-upgrade';
    upgrade.opn = 'TLV74333P-UPGRADE';
    upgrade.specs.iout_max_ma.value = target.specs.iout_max_ma.value * 2;
    assert.equal(
      evaluateReplacement(target, upgrade).compatibility_level,
      'LEVEL_1_CANDIDATE_DROP_IN',
    );
    assert.equal(
      evaluateReplacement(upgrade, target).compatibility_level,
      'LEVEL_2_TUNING_REQUIRED',
    );

    // 5. Cross-category comparison throws
    assert.throws(() => evaluateCompatibility(AP7313_SAG, TPS54302), /Cross-category/i);
  });
});
