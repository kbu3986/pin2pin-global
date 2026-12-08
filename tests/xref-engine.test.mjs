import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { VsComparisonSchema } from '../schemas/part-schema.v2.mjs';
import {
  COMPATIBILITY_BADGES,
  buildVsComparison,
  checkVsInvariants,
  evaluateCompatibility,
  evaluateReplacement,
  normalizeVsPair,
  runXrefEngine,
} from '../pipeline/stage3_xref_engine.mjs';
import { collectJsonFiles } from '../pipeline/lib/fs-utils.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadPart(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8'));
}

function clone(obj) {
  return structuredClone(obj);
}

async function loadWebXrefClient() {
  const tsPath = path.join(ROOT_DIR, 'web', 'src', 'lib', 'xref-client.ts');
  const coreUrl = pathToFileURL(path.join(ROOT_DIR, 'web', 'src', 'lib', 'xref-core.mjs')).href;
  const tsSource = fs.readFileSync(tsPath, 'utf8');
  const jsSource = stripTypeScriptTypes(tsSource, { mode: 'strip' }).replace(
    /['"]\.\/xref-core\.mjs['"]/g,
    JSON.stringify(coreUrl),
  );
  const dataUrl = `data:text/javascript;base64,${Buffer.from(jsSource, 'utf8').toString('base64')}`;
  return import(dataUrl);
}

// Verified Golden Parts from data/parts/
const AP7313_SAG = loadPart('data/parts/ldo-a/ap7313-33sag-7.json');
const AP7313_SRG = loadPart('data/parts/ldo-a/ap7313-33srg-7.json');
const AMS1117 = loadPart('data/parts/ldo-b/ams1117-3-3.json');
const LM2937 = loadPart('data/parts/ldo-b/lm2937imp-3-3-nopb.json');
const LM1117_ADJ = loadPart('data/parts/wave2b-expand/lm1117impx-adj-nopb.json');
const TPS54302 = loadPart('data/parts/dcdc/tps54302ddcr.json');
const TPS563201 = loadPart('data/parts/dcdc/tps563201ddcr.json');
const LM358 = loadPart('data/parts/opamp/lm358dr.json');
const LM393 = loadPart('data/parts/opamp/lm393dr.json');
const TLV74333P = loadPart('data/parts/wave2b-ldo/tlv74333pdbvr.json');
const TPS7A2033P = loadPart('data/parts/ldo-a/tps7a2033pdbvr.json');
const TPS7A0233P = loadPart('data/parts/ldo-a/tps7a0233pdbvr.json');
const TPS7A0333P = loadPart('data/parts/wave5a-ldo/tps7a0333pdbvr.json');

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

  it('demotes adjustable LDO pairs when Vref differs >2% and flags ADJ pin CAUTION', () => {
    const adjA = clone(LM1117_ADJ);
    const adjB = clone(LM1117_ADJ);
    adjB.slug = 'lm1117impx-adj-lowref';
    adjB.opn = 'LM1117IMPX-ADJ-LOWREF';
    // 1.25 V vs 0.80 V (>2% Vref difference)
    adjB.specs.vout_v.value = 0.8;

    const mismatchRes = evaluateCompatibility(adjA, adjB);
    assert.equal(mismatchRes.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.ok(
      mismatchRes.level2Reasons.some((r) => /Vref/i.test(r)),
      `Expected Vref level2Reason, got: ${mismatchRes.level2Reasons.join('; ')}`,
    );
    assert.ok(
      mismatchRes.swap_risks.some((r) => /VREF MISMATCH \(ADJUSTABLE LDO\)/i.test(r)),
      `Expected VREF MISMATCH warning, got: ${mismatchRes.swap_risks.join(' | ')}`,
    );
    const adjPin = mismatchRes.pin_diff.find((p) => p.part_a_role === 'ADJ');
    assert.ok(adjPin, 'Expected ADJ pin in pin_diff');
    assert.equal(adjPin.status, 'CAUTION');

    // Symmetric check (B vs A)
    const revRes = evaluateCompatibility(adjB, adjA);
    assert.equal(revRes.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.equal(revRes.pin_diff.find((p) => p.part_a_role === 'ADJ')?.status, 'CAUTION');

    // Within <=2% tolerance (1.25 V vs 1.26 V = 0.8% diff) stays Level 1 and ADJ pin stays MATCH
    const adjClose = clone(LM1117_ADJ);
    adjClose.slug = 'lm1117impx-adj-close';
    adjClose.opn = 'LM1117IMPX-ADJ-CLOSE';
    adjClose.specs.vout_v.value = 1.26;

    const closeRes = evaluateCompatibility(adjA, adjClose);
    assert.equal(closeRes.compatibility_level, 'LEVEL_1_CANDIDATE_DROP_IN');
    assert.equal(closeRes.pin_diff.find((p) => p.part_a_role === 'ADJ')?.status, 'MATCH');
  });

  it('demotes pairs with EN abs-max cliff (< counterpart Vin,max or >=15% drop) while keeping single-sided safe case as warning', () => {
    // 1. Real pair: TLV74333P (en_abs_max_v=5.8V) vs TPS7A2033P (vin_max_v=6.0V, en_abs_max_v=null)
    // 5.8V < 6.0V => must demote to Level 2 in BOTH directions
    const realAB = evaluateCompatibility(TLV74333P, TPS7A2033P);
    const realBA = evaluateCompatibility(TPS7A2033P, TLV74333P);
    assert.equal(realAB.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.equal(realBA.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.ok(realAB.level2Reasons.some((r) => /EN abs max/i.test(r)));
    assert.ok(realAB.swap_risks.some((r) => /CRITICAL EN ABS MAX CLIFF/i.test(r)));

    // 2. Both sides specify en_abs_max_v >= Vin,max, but one drops >=15% (10V vs 6.5V = 35% drop)
    const highEn = clone(TPS7A0333P);
    const lowEn = clone(TPS7A0333P);
    lowEn.slug = 'tps7a0333-low-en';
    lowEn.opn = 'TPS7A0333-LOW-EN';
    highEn.specs.en_abs_max_v = { value: 10.0, page: 4 };
    lowEn.specs.en_abs_max_v = { value: 6.5, page: 4 };

    const dropRes = evaluateCompatibility(highEn, lowEn);
    assert.equal(dropRes.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.ok(dropRes.level2Reasons.some((r) => /EN abs max/i.test(r)));
    assert.ok(dropRes.swap_risks.some((r) => /CRITICAL EN ABS MAX CLIFF/i.test(r)));

    // Directional replacement: downgrading EN ceiling demotes to L2; upgrading EN ceiling stays L1
    assert.equal(evaluateReplacement(highEn, lowEn).compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.equal(evaluateReplacement(lowEn, highEn).compatibility_level, 'LEVEL_1_CANDIDATE_DROP_IN');

    // 3. Single-sided safe case (TPS7A0233P vin_max=6.0, en=null vs TPS7A0333P en_abs_max=6.5 >= 6.0)
    // stays Level 1 while preserving CAUTION EN ABS MAX warning
    const singleSafe = evaluateCompatibility(TPS7A0233P, TPS7A0333P);
    assert.equal(singleSafe.compatibility_level, 'LEVEL_1_CANDIDATE_DROP_IN');
    assert.ok(
      singleSafe.swap_risks.some((r) => /CAUTION EN ABS MAX/i.test(r)),
      `Expected CAUTION EN ABS MAX warning, got: ${singleSafe.swap_risks.join(' | ')}`,
    );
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
    const l1Res = evaluateCompatibility(TPS7A0233P, TPS7A0333P);
    assert.equal(l1Res.compatibility_level, 'LEVEL_1_CANDIDATE_DROP_IN');
    assert.equal(l1Res.package_match, true);
    assert.equal(l1Res.pinout_exact_match, true);
    assert.equal(l1Res.exposed_pad_match, true);
    assert.match(l1Res.compatibility_badge, /Candidate Drop-In.*Verify Datasheet Before Production/);

    // 2. Footprint-compatible but different package code (SOT-23-5 vs TSOT-23-5) MUST NOT be Level 1
    const sotPart = clone(TPS7A0233P);
    const tsotPart = clone(TPS7A0233P);
    tsotPart.slug = 'tps7a0233p-tsot';
    tsotPart.opn = 'TPS7A0233P-TSOT';
    tsotPart.package.code = 'TSOT-23-5';
    const pkgGateRes = evaluateCompatibility(sotPart, tsotPart);
    assert.equal(pkgGateRes.package_match, false);
    assert.equal(pkgGateRes.footprint_compatible, true);
    assert.equal(pkgGateRes.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');

    // 3. LDO Pin 4 NC vs BYPASS MUST NOT be Level 1
    const ncPart = clone(TPS7A0233P);
    const bypassPart = clone(TPS7A0233P);
    bypassPart.slug = 'tps7a0233p-bypass';
    bypassPart.opn = 'TPS7A0233P-BYPASS';
    const p4 = bypassPart.package.pinout.find((p) => p.pin === 4);
    assert.ok(p4, 'Expected Pin 4 on SOT-23-5 LDO');
    p4.role = p4.role === 'NC' ? 'BYPASS' : 'NC';
    p4.name = p4.role;
    const pin4Res = evaluateCompatibility(ncPart, bypassPart);
    assert.equal(pin4Res.compatibility_level, 'LEVEL_2_TUNING_REQUIRED');
    assert.equal(pin4Res.pinout_exact_match, false);

    // 4. Directional replacement: upgrade stays L1, >=20% Iout downgrade drops to L2
    const target = clone(TPS7A0233P);
    const upgrade = clone(TPS7A0233P);
    upgrade.slug = 'tps7a0233p-upgrade';
    upgrade.opn = 'TPS7A0233P-UPGRADE';
    upgrade.specs.iout_max_ma.value = target.specs.iout_max_ma.value * 2;
    assert.equal(
      evaluateReplacement(target, upgrade).compatibility_level,
      'LEVEL_1_CANDIDATE_DROP_IN',
    );
    assert.equal(
      evaluateReplacement(upgrade, target).compatibility_level,
      'LEVEL_2_TUNING_REQUIRED',
    );

    // 5. Cross-category comparison throws in Stage 3
    assert.throws(() => evaluateCompatibility(AP7313_SAG, TPS54302), /Cross-category/i);
  });

  it('maintains 100% Stage 3 vs Web Client parity and A<->B symmetry across all generated VS pairs', async () => {
    const { comparePartsClient } = await loadWebXrefClient();
    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'data', 'pilot-manifest.json'), 'utf8'),
    );

    // Load all verified parts by slug
    const partBySlug = new Map();
    for (const full of collectJsonFiles(path.join(ROOT_DIR, 'data', 'parts'))) {
      const part = JSON.parse(fs.readFileSync(full, 'utf8'));
      partBySlug.set(part.slug, part);
    }
    assert.equal(partBySlug.size, manifest.parts.length);

    const vsFiles = collectJsonFiles(path.join(ROOT_DIR, 'data', 'generated', 'vs'));
    assert.equal(
      vsFiles.length,
      manifest.vs_pairs.length,
      `Expected ${manifest.vs_pairs.length} generated VS pairs from manifest, found ${vsFiles.length}`,
    );
    assert.ok(vsFiles.length >= 374, `Expected >= 374 generated VS pairs, found ${vsFiles.length}`);

    const mismatches = [];
    for (const file of vsFiles) {
      const vsDoc = JSON.parse(fs.readFileSync(file, 'utf8'));
      const partA = partBySlug.get(vsDoc.part_a_slug);
      const partB = partBySlug.get(vsDoc.part_b_slug);
      assert.ok(partA && partB, `Missing part JSON for ${vsDoc.slug}`);

      const webAB = comparePartsClient(partA, partB);
      const webBA = comparePartsClient(partB, partA);

      if (webAB.compatibilityLevel !== vsDoc.compatibility_level) {
        mismatches.push(
          `${vsDoc.slug}: level drift Stage3=${vsDoc.compatibility_level} vs Web=${webAB.compatibilityLevel}`,
        );
      }
      if (webAB.packageMatch !== vsDoc.package_match) {
        mismatches.push(`${vsDoc.slug}: packageMatch drift`);
      }
      if (webAB.pinoutExactMatch !== vsDoc.pinout_exact_match) {
        mismatches.push(`${vsDoc.slug}: pinoutExactMatch drift`);
      }
      if (webAB.exposedPadMatch !== vsDoc.exposed_pad_match) {
        mismatches.push(`${vsDoc.slug}: exposedPadMatch drift`);
      }
      if (webAB.pinDiff.length !== vsDoc.pin_diff.length) {
        mismatches.push(`${vsDoc.slug}: pinDiff length drift`);
      } else {
        for (let i = 0; i < vsDoc.pin_diff.length; i++) {
          if (webAB.pinDiff[i].status !== vsDoc.pin_diff[i].status) {
            mismatches.push(
              `${vsDoc.slug} pin ${vsDoc.pin_diff[i].pin}: status Stage3=${vsDoc.pin_diff[i].status} vs Web=${webAB.pinDiff[i].status}`,
            );
          }
        }
      }

      // Strict A<->B symmetry on web client
      if (
        webAB.compatibilityLevel !== webBA.compatibilityLevel ||
        webAB.packageMatch !== webBA.packageMatch ||
        webAB.pinoutExactMatch !== webBA.pinoutExactMatch ||
        webAB.exposedPadMatch !== webBA.exposedPadMatch ||
        webAB.pinDiff.length !== webBA.pinDiff.length
      ) {
        mismatches.push(
          `${vsDoc.slug}: A<->B asymmetry AB=${webAB.compatibilityLevel} vs BA=${webBA.compatibilityLevel}`,
        );
      } else {
        for (let i = 0; i < webAB.pinDiff.length; i++) {
          if (webAB.pinDiff[i].status !== webBA.pinDiff[i].status) {
            mismatches.push(
              `${vsDoc.slug} pin ${webAB.pinDiff[i].pin}: A<->B pin status asymmetry`,
            );
          }
        }
      }
    }

    assert.deepEqual(
      mismatches,
      [],
      `Found ${mismatches.length} Stage3/Web parity or symmetry violation(s):\n  - ${mismatches.slice(0, 15).join('\n  - ')}`,
    );
  });

  it('enforces bidirectional disk<->manifest parity and leaves prior outDir intact on Stage 3 failure', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pin2pin-stage3-test-'));
    try {
      const partsDir = path.join(tmp, 'parts');
      const outDir = path.join(tmp, 'generated');
      fs.mkdirSync(partsDir, { recursive: true });
      fs.mkdirSync(outDir, { recursive: true });

      const sentinelPath = path.join(outDir, 'sentinel.txt');
      fs.writeFileSync(sentinelPath, 'prior-good-output', 'utf8');

      const fixtureParts = [TPS7A0233P, TPS7A0333P, TLV74333P, TPS7A2033P];
      for (const p of fixtureParts) {
        fs.writeFileSync(path.join(partsDir, `${p.slug}.json`), JSON.stringify(p));
      }

      // Put 4 parts on disk, but manifest only lists 3 -> unlisted disk part MUST fail Stage 3
      const manifestPath = path.join(tmp, 'manifest.json');
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({
          parts: fixtureParts.slice(0, 3).map((p) => ({ slug: p.slug, opn: p.opn, category: 'ldo' })),
          vs_pairs: [],
        }),
      );

      assert.throws(
        () => runXrefEngine({ partsDir, manifestPath, outDir }),
        /not listed in manifest|unlisted/i,
      );
      // Existing outDir must remain untouched (no partial overwrite)
      assert.equal(fs.readFileSync(sentinelPath, 'utf8'), 'prior-good-output');

      // Now align manifest with all 4 parts -> atomic swap succeeds and replaces sentinel
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({
          parts: fixtureParts.map((p) => ({ slug: p.slug, opn: p.opn, category: 'ldo' })),
          vs_pairs: [
            {
              slug: `${TPS7A0233P.slug}-vs-${TPS7A0333P.slug}`,
              part_a: TPS7A0233P.slug,
              part_b: TPS7A0333P.slug,
              category: 'ldo',
            },
          ],
        }),
      );

      const summary = runXrefEngine({ partsDir, manifestPath, outDir });
      assert.equal(summary.counts.parts_verified, 4);
      assert.equal(summary.counts.vs_comparisons, 1);
      assert.equal(summary.counts.alt_hubs, 4);
      assert.equal(fs.existsSync(sentinelPath), false);
      assert.equal(
        fs.existsSync(path.join(outDir, 'vs', `${TPS7A0233P.slug}-vs-${TPS7A0333P.slug}.json`)),
        true,
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
