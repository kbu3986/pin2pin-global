import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GoldenPartSchemaV2,
  PACKAGE_PIN_COUNTS,
} from '../schemas/part-schema.v2.mjs';
import { verifyGoldenPart } from '../pipeline/stage2_physics_verifier.mjs';
import { collectJsonFiles } from '../pipeline/lib/fs-utils.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8'));
}

function clone(obj) {
  return structuredClone(obj);
}

const VALID_LDO = loadJson('data/parts/ldo-a/ap7313-33sag-7.json');
const VALID_DCDC = loadJson('data/parts/dcdc/tps54302ddcr.json');
const VALID_OPAMP = loadJson('data/parts/opamp/lm358dr.json');

describe('Stage 2: Zod v2 Schema & Deterministic Physics Verifier', () => {
  it('passes valid verified Golden Parts across LDO, DC-DC, and Op-Amp categories', () => {
    for (const part of [VALID_LDO, VALID_DCDC, VALID_OPAMP]) {
      const schemaRes = GoldenPartSchemaV2.safeParse(part);
      assert.equal(schemaRes.success, true, `Schema failed for ${part.slug}`);

      const physicsRes = verifyGoldenPart(part, `${part.slug}.json`);
      assert.equal(
        physicsRes.ok,
        true,
        `Physics verification failed for ${part.slug}: ${physicsRes.errors.join('; ')}`,
      );
      assert.equal(physicsRes.errors.length, 0);
      assert.ok(physicsRes.populatedCount >= 12);
      assert.ok(physicsRes.citedNumberCount >= 10);
    }
  });

  it('passes Stage 2 physics verification for every verified part in data/parts/', () => {
    const partFiles = collectJsonFiles(path.join(ROOT_DIR, 'data', 'parts'));
    assert.ok(partFiles.length > 0, 'Expected at least one part JSON in data/parts/');

    for (const file of partFiles) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const res = verifyGoldenPart(raw, path.relative(ROOT_DIR, file));
      assert.equal(
        res.ok,
        true,
        `Part ${path.relative(ROOT_DIR, file)} failed Stage 2: ${res.errors.join('; ')}`,
      );
    }
  });

  it('fails physics verification when V_abs < V_rec (LDO, DC-DC, Op-Amp)', () => {
    const ldo = clone(VALID_LDO);
    ldo.specs.vin_abs_max_v.value = ldo.specs.vin_max_v.value - 0.5;
    const ldoRes = verifyGoldenPart(ldo, `${ldo.slug}.json`);
    assert.equal(ldoRes.ok, false);
    assert.ok(
      ldoRes.errors.some((e) => e.includes('vin_abs_max_v') && e.includes('vin_max_v')),
      `Unexpected errors: ${ldoRes.errors.join('; ')}`,
    );

    const dcdc = clone(VALID_DCDC);
    dcdc.specs.vin_abs_max_v.value = dcdc.specs.vin_max_v.value - 1;
    const dcdcRes = verifyGoldenPart(dcdc, `${dcdc.slug}.json`);
    assert.equal(dcdcRes.ok, false);
    assert.ok(
      dcdcRes.errors.some((e) => e.includes('vin_abs_max_v') && e.includes('vin_max_v')),
      `Unexpected errors: ${dcdcRes.errors.join('; ')}`,
    );

    const opamp = clone(VALID_OPAMP);
    opamp.specs.vs_abs_max_v.value = opamp.specs.vs_max_v.value - 1;
    const opampRes = verifyGoldenPart(opamp, `${opamp.slug}.json`);
    assert.equal(opampRes.ok, false);
    assert.ok(
      opampRes.errors.some((e) => e.includes('vs_abs_max_v') && e.includes('vs_max_v')),
      `Unexpected errors: ${opampRes.errors.join('; ')}`,
    );
  });

  it('fails physics verification on pin_count mismatch, pinout length mismatch, and non-sequential pins', () => {
    // 1. pin_count disagrees with PACKAGE_PIN_COUNTS[code]
    const badCount = clone(VALID_LDO);
    const expectedPins = PACKAGE_PIN_COUNTS[badCount.package.code];
    badCount.package.pin_count = expectedPins + 2;
    const countRes = verifyGoldenPart(badCount, `${badCount.slug}.json`);
    assert.equal(countRes.ok, false);
    assert.ok(
      countRes.errors.some((e) => e.includes(`expects ${expectedPins} pins`)),
      `Unexpected errors: ${countRes.errors.join('; ')}`,
    );

    // 2. pinout array length != pin_count (using 6-pin DC-DC so min(3) schema still passes)
    const truncatedPinout = clone(VALID_DCDC);
    truncatedPinout.package.pinout = truncatedPinout.package.pinout.slice(0, 5);
    const truncRes = verifyGoldenPart(truncatedPinout, `${truncatedPinout.slug}.json`);
    assert.equal(truncRes.ok, false);
    assert.ok(
      truncRes.errors.some((e) => e.includes('pinout array length')),
      `Unexpected errors: ${truncRes.errors.join('; ')}`,
    );

    // 3. Non-sequential pin numbers
    const nonSeq = clone(VALID_LDO);
    nonSeq.package.pinout[2].pin = 4;
    const seqRes = verifyGoldenPart(nonSeq, `${nonSeq.slug}.json`);
    assert.equal(seqRes.ok, false);
    assert.ok(
      seqRes.errors.some((e) => e.includes('Pin numbers must be sequential')),
      `Unexpected errors: ${seqRes.errors.join('; ')}`,
    );
  });

  it('fails schema and Stage 2 validation when mandatory thermal or pinout_view fields are missing', () => {
    const missingView = clone(VALID_LDO);
    delete missingView.package.pinout_view;
    assert.equal(GoldenPartSchemaV2.safeParse(missingView).success, false);
    const viewRes = verifyGoldenPart(missingView, `${missingView.slug}.json`);
    assert.equal(viewRes.ok, false);
    assert.ok(viewRes.errors.some((e) => e.includes('package.pinout_view')));

    const missingTheta = clone(VALID_LDO);
    delete missingTheta.package.theta_ja_c_per_w;
    assert.equal(GoldenPartSchemaV2.safeParse(missingTheta).success, false);
    const thetaRes = verifyGoldenPart(missingTheta, `${missingTheta.slug}.json`);
    assert.equal(thetaRes.ok, false);
    assert.ok(thetaRes.errors.some((e) => e.includes('package.theta_ja_c_per_w')));

    const missingTj = clone(VALID_LDO);
    delete missingTj.package.tj_max_c;
    assert.equal(GoldenPartSchemaV2.safeParse(missingTj).success, false);
    const tjRes = verifyGoldenPart(missingTj, `${missingTj.slug}.json`);
    assert.equal(tjRes.ok, false);
    assert.ok(tjRes.errors.some((e) => e.includes('package.tj_max_c')));

    // Unreasonable thermal bounds caught by Stage 2 physics (valid range 100..200 C)
    const badThermal = clone(VALID_LDO);
    badThermal.package.tj_max_c.value = 60;
    const badThermalRes = verifyGoldenPart(badThermal, `${badThermal.slug}.json`);
    assert.equal(badThermalRes.ok, false);
    assert.ok(badThermalRes.errors.some((e) => e.includes('Unreasonable tj_max_c')));

    const highValidTj = clone(VALID_LDO);
    highValidTj.package.tj_max_c.value = 200;
    assert.equal(verifyGoldenPart(highValidTj, `${highValidTj.slug}.json`).ok, true);

    const tooHighTj = clone(VALID_LDO);
    tooHighTj.package.tj_max_c.value = 205;
    const tooHighRes = verifyGoldenPart(tooHighTj, `${tooHighTj.slug}.json`);
    assert.equal(tooHighRes.ok, false);
    assert.ok(tooHighRes.errors.some((e) => e.includes('Unreasonable tj_max_c')));
  });

  it('quarantines UNSUPPORTED_SCAN parts and enforces Dual-Path Vision gate (AUD-01)', () => {
    const scanned = clone(VALID_LDO);
    scanned.datasheet.parse_source_mode = 'UNSUPPORTED_SCAN';

    // Schema allows representing quarantined records, but Stage 2 publish gate rejects them
    assert.equal(GoldenPartSchemaV2.safeParse(scanned).success, true);
    const scanRes = verifyGoldenPart(scanned, `${scanned.slug}.json`);
    assert.equal(scanRes.ok, false);
    assert.ok(
      scanRes.errors.some((e) => e.includes('UNSUPPORTED_SCAN')),
      `Unexpected errors: ${scanRes.errors.join('; ')}`,
    );

    const unverifiedVision = clone(VALID_LDO);
    unverifiedVision.package.pinout_vision_verified = false;
    const visionRes = verifyGoldenPart(unverifiedVision, `${unverifiedVision.slug}.json`);
    assert.equal(visionRes.ok, false);
    assert.ok(visionRes.errors.some((e) => e.includes('pinout_vision_verified')));
  });

  it('rejects forbidden distributor datasheet URLs and source_domain mismatches (AUD-03)', () => {
    const distPart = clone(VALID_LDO);
    distPart.datasheet.pdf_url = 'https://www.digikey.com/en/datasheets/example.pdf';
    assert.equal(GoldenPartSchemaV2.safeParse(distPart).success, false);

    const badDomain = clone(VALID_LDO);
    badDomain.datasheet.source_domain = 'ti.com';
    const domainRes = verifyGoldenPart(badDomain, `${badDomain.slug}.json`);
    assert.equal(domainRes.ok, false);
    assert.ok(domainRes.errors.some((e) => e.includes('source_domain')));
  });

  it('rejects out-of-bounds page citations and inconsistent exposed_pad metadata', () => {
    const badPage = clone(VALID_LDO);
    badPage.specs.vin_max_v.page = badPage.datasheet.page_count + 5;
    const pageRes = verifyGoldenPart(badPage, `${badPage.slug}.json`);
    assert.equal(pageRes.ok, false);
    assert.ok(pageRes.errors.some((e) => e.includes('CITATION')));

    const badEp = clone(VALID_LDO);
    badEp.package.exposed_pad = { present: true, net: 'NONE' };
    const epRes = verifyGoldenPart(badEp, `${badEp.slug}.json`);
    assert.equal(epRes.ok, false);
    assert.ok(epRes.errors.some((e) => e.includes('exposed_pad.present=true')));
  });

  it('caps datasheet.page_count at 999 to block 1,000+ page MCU datasheet contamination', () => {
    const validMax = clone(VALID_LDO);
    validMax.datasheet.page_count = 999;
    assert.equal(GoldenPartSchemaV2.safeParse(validMax).success, true);

    const mcuManual = clone(VALID_LDO);
    mcuManual.datasheet.page_count = 1000;
    const parsed = GoldenPartSchemaV2.safeParse(mcuManual);
    assert.equal(parsed.success, false);
    assert.ok(
      parsed.error.issues.some((i) => i.path.join('.') === 'datasheet.page_count'),
      `Expected datasheet.page_count error, got: ${JSON.stringify(parsed.error.issues)}`,
    );
  });
});
