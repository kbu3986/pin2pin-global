import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CALC_DIR = path.join(ROOT_DIR, 'web', 'src', 'lib', 'calculators');

async function loadCalculatorModules() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pin2pin-calc-test-'));
  const files = ['calc-utils.ts', 'ldo-thermal.ts', 'opamp-gbwp.ts', 'dcdc-efficiency.ts'];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(CALC_DIR, file), 'utf8');
    const stripped = stripTypeScriptTypes(raw, { mode: 'strip' }).replace(
      /from\s+['"](\.\/[^'"]+?)['"]/g,
      (_m, rel) => `from '${rel.endsWith('.mjs') ? rel : `${rel}.mjs`}'`,
    );
    fs.writeFileSync(path.join(tmpDir, file.replace(/\.ts$/, '.mjs')), stripped, 'utf8');
  }
  const [utils, ldo, opamp, dcdc] = await Promise.all([
    import(pathToFileURL(path.join(tmpDir, 'calc-utils.mjs')).href),
    import(pathToFileURL(path.join(tmpDir, 'ldo-thermal.mjs')).href),
    import(pathToFileURL(path.join(tmpDir, 'opamp-gbwp.mjs')).href),
    import(pathToFileURL(path.join(tmpDir, 'dcdc-efficiency.mjs')).href),
  ]);
  return {
    utils,
    ldo,
    opamp,
    dcdc,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}

describe('Extracted Engineering Calculator Core Modules (web/src/lib/calculators/)', () => {
  it('computes LDO junction temperature, dropout headroom, and flags thermal runaway as DANGER', async () => {
    const { ldo, utils, cleanup } = await loadCalculatorModules();
    try {
      assert.equal(utils.parseFinite('3.3', 0), 3.3);
      assert.equal(utils.parseFinite('not-a-number', 5), 5);
      // 1 / 2 / 2.5 / 5 / 10 × 10^n axis ceiling
      assert.equal(utils.niceCeil(21), 25);
      assert.equal(utils.niceCeil(42), 50);
      assert.equal(utils.niceCeil(73), 100);

      // Safe operating point: (5.0 - 3.3) * 100mA = 170mW -> dT = 0.170 * 220 = 37.4C -> Tj = 62.4C
      const safe = ldo.computeLdoMetrics(
        ldo.CUSTOM_LDO,
        {
          vin: 5.0,
          vout: 3.3,
          ioutMa: 100,
          ta: 25,
          thetaJa: 220,
          tjMax: 125,
          dropoutMv: 250,
          iqUa: 50,
        },
        true,
      );
      assert.equal(safe.status, 'SAFE');
      assert.equal(safe.dropoutOk, true);
      assert.ok(Math.abs(safe.tj - (25 + ((170 + 0.25) / 1000) * 220)) < 0.05);

      // Thermal overload: (5.0 - 3.3) * 300mA = 510mW -> dT = 112.2C -> Tj = 137.2C > 125C
      const danger = ldo.computeLdoMetrics(
        ldo.CUSTOM_LDO,
        {
          vin: 5.0,
          vout: 3.3,
          ioutMa: 300,
          ta: 25,
          thetaJa: 220,
          tjMax: 125,
          dropoutMv: 250,
          iqUa: 50,
        },
        true,
      );
      assert.equal(danger.status, 'DANGER');
      assert.ok(danger.tj > 125);
      assert.equal(danger.governingLimit, 'thermal');
    } finally {
      cleanup();
    }
  });

  it('computes Op-Amp noise gain, slew-rate distortion, and open-collector comparator pull-up timing', async () => {
    const { opamp, cleanup } = await loadCalculatorModules();
    try {
      // Inverting Av=10 -> Noise Gain = 11 -> f3dB = 1000 kHz / 11 = 90.91 kHz
      const clean = opamp.computeOpampMetrics(
        opamp.CUSTOM_OPAMP,
        {
          topology: 'inverting',
          acl: 10,
          fSigKhz: 5,
          vs: 5,
          vPeak: 1.0,
          gbwpMhz: 1.0,
          srVus: 0.5,
          railToRailOut: true,
        },
        true,
      );
      assert.equal(clean.noiseGain, 11);
      assert.ok(Math.abs(clean.f3dbKhz - 1000 / 11) < 0.05);
      assert.equal(clean.status, 'PASS');

      // High-frequency large-swing signal exceeds 0.5 V/us slew rate -> DISTORTION
      const distorted = opamp.computeOpampMetrics(
        opamp.CUSTOM_OPAMP,
        {
          topology: 'non-inverting',
          acl: 1,
          fSigKhz: 100,
          vs: 5,
          vPeak: 2.0,
          gbwpMhz: 1.0,
          srVus: 0.5,
          railToRailOut: true,
        },
        true,
      );
      assert.equal(distorted.status, 'DISTORTION');
      assert.ok(distorted.requiredSrVus > 1.2);

      // Open-collector comparator pull-up RC rise time: 2.2 * 10k * 100pF = 2200 ns
      const comp = opamp.computeComparatorMetrics(
        { ...opamp.CUSTOM_OPAMP, deviceKind: 'comparator', propDelayNs: 300, outputType: 'open-collector' },
        {
          tpdNs: 300,
          fInKhz: 20,
          vs: 5,
          cloadPf: 100,
          outputStage: 'open-collector',
          vpu: 5,
          rpuKohm: 10,
          vol: 0.2,
        },
        true,
      );
      assert.equal(comp.isOpenCollector, true);
      assert.ok(Math.abs(comp.trNs - 2200) < 1);
      assert.ok(Math.abs(comp.iSinkMa - (5 - 0.2) / 10) < 0.01);
    } finally {
      cleanup();
    }
  });

  it('computes DC-DC Buck CCM/DCM ripple, flags rated-current overload, and applies buck-boost transition efficiency penalty', async () => {
    const { dcdc, cleanup } = await loadCalculatorModules();
    try {
      // Buck 12V -> 3.3V @ 1A, 500kHz, 22uH -> ripple ~22% (< 30% target), CCM, SAFE
      const ccm = dcdc.computeDcdcMetrics(
        dcdc.CUSTOM_DCDC,
        {
          topology: 'buck',
          vin: 12,
          vout: 3.3,
          ioutMa: 1000,
          fswKhz: 500,
          lUh: 22,
          coutUf: 22,
          esrMohm: 5,
          effPct: 90,
          ratedMa: 2000,
          isSwitchLimit: false,
        },
        true,
      );
      assert.equal(ccm.topologyError, null);
      assert.equal(ccm.isDcm, false);
      assert.equal(ccm.overLimit, false);
      assert.equal(ccm.status, 'SAFE');
      assert.ok(ccm.iPeakMa > 1000 && ccm.iPeakMa < 1500);

      // Undersized inductor (4.7uH -> > 100% ripple ratio) triggers LOW_L CAUTION
      const lowL = dcdc.computeDcdcMetrics(
        dcdc.CUSTOM_DCDC,
        {
          topology: 'buck',
          vin: 12,
          vout: 3.3,
          ioutMa: 1000,
          fswKhz: 500,
          lUh: 4.7,
          coutUf: 22,
          esrMohm: 5,
          effPct: 90,
          ratedMa: 2000,
          isSwitchLimit: false,
        },
        true,
      );
      assert.equal(lowL.status, 'CAUTION');
      assert.ok(lowL.violations.some((v) => v.code === 'LOW_L'));

      // Rated current exceeded (2500mA > 2000mA) -> DANGER
      const overload = dcdc.computeDcdcMetrics(
        dcdc.CUSTOM_DCDC,
        {
          topology: 'buck',
          vin: 12,
          vout: 3.3,
          ioutMa: 2500,
          fswKhz: 500,
          lUh: 4.7,
          coutUf: 22,
          esrMohm: 5,
          effPct: 90,
          ratedMa: 2000,
          isSwitchLimit: false,
        },
        true,
      );
      assert.equal(overload.overLimit, true);
      assert.equal(overload.status, 'DANGER');

      // Buck-Boost transition region (Vin=3.4V, Vout=3.3V -> ratio 0.97 in [0.85, 1.15]) drops eff by 3%
      const bb = dcdc.computeDcdcMetrics(
        { ...dcdc.CUSTOM_DCDC, topology: 'buck-boost', vinMin: 2.5, vinMax: 5.5 },
        {
          topology: 'buck-boost',
          vin: 3.4,
          vout: 3.3,
          ioutMa: 500,
          fswKhz: 1000,
          lUh: 2.2,
          coutUf: 22,
          esrMohm: 5,
          effPct: 92,
          ratedMa: 2000,
          isSwitchLimit: false,
        },
        true,
      );
      assert.equal(bb.isTransitionRegion, true);
      assert.equal(bb.effPctEffective, 89);
    } finally {
      cleanup();
    }
  });
});
