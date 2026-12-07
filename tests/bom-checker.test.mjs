import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function loadBomParser() {
  const tsPath = path.join(ROOT_DIR, 'web', 'src', 'lib', 'bom-parser.ts');
  const tsSource = fs.readFileSync(tsPath, 'utf8');
  const jsSource = stripTypeScriptTypes(tsSource, { mode: 'strip' });
  const dataUrl = `data:text/javascript;base64,${Buffer.from(jsSource, 'utf8').toString('base64')}`;
  return import(dataUrl);
}

function buildRealBomIndexParts() {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'data', 'pilot-manifest.json'), 'utf8'),
  );
  const allowedSlugs = new Set(manifest.parts.map((p) => p.slug));

  const parts = [];
  const walkParts = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkParts(full);
      else if (entry.isFile() && entry.name.endsWith('.json')) {
        const part = JSON.parse(fs.readFileSync(full, 'utf8'));
        if (allowedSlugs.has(part.slug)) parts.push(part);
      }
    }
  };
  walkParts(path.join(ROOT_DIR, 'data', 'parts'));

  const altByTarget = new Map();
  const altDir = path.join(ROOT_DIR, 'data', 'generated', 'alt');
  for (const file of fs.readdirSync(altDir)) {
    if (!file.endsWith('.json')) continue;
    const alt = JSON.parse(fs.readFileSync(path.join(altDir, file), 'utf8'));
    altByTarget.set(alt.target_slug, alt);
  }

  const vsDir = path.join(ROOT_DIR, 'data', 'generated', 'vs');
  const existingVsSet = new Set(
    fs
      .readdirSync(vsDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, '')),
  );

  return parts.map((p) => {
    const altHub = altByTarget.get(p.slug) ?? null;
    const alts = (altHub?.candidates ?? []).slice(0, 2).map((c) => {
      let vsSlug = null;
      if (c.vs_slug && existingVsSet.has(c.vs_slug)) {
        vsSlug = c.vs_slug;
      } else {
        const canonicalPair = [p.slug, c.alt_slug].sort().join('-vs-');
        if (existingVsSet.has(canonicalPair)) vsSlug = canonicalPair;
      }
      return {
        opn: c.alt_opn,
        slug: c.alt_slug,
        pkg: c.package_code,
        lvl: c.compatibility_level,
        vs: vsSlug,
      };
    });

    const voutFixed =
      p.category === 'ldo'
        ? p.specs.vout_fixed
        : p.category === 'dcdc'
          ? p.specs.vout_fixed
          : false;
    const voutV =
      p.category === 'ldo'
        ? p.specs.vout_v.value
        : p.category === 'dcdc'
          ? p.specs.vout_fixed
            ? (p.specs.vout_nom_v?.value ?? p.specs.vout_min_v.value)
            : (p.specs.vref_v?.value ?? null)
          : null;

    return {
      opn: p.opn,
      slug: p.slug,
      fam: p.family,
      mfg: p.manufacturer,
      cat: p.category,
      sub: p.sub_topology,
      pkg: p.package.code,
      life: p.lifecycle_status,
      ceramic: p.category === 'ldo' ? p.specs.ceramic_cap_stable : null,
      voutV,
      voutFixed,
      hasAlt: Boolean(altHub),
      pdf_url: p.datasheet.pdf_url,
      crit: p.design_gotchas
        .filter((g) => g.severity === 'CRITICAL')
        .map((g) => g.title)
        .slice(0, 3),
      warn: p.design_gotchas
        .filter((g) => g.severity === 'WARNING')
        .map((g) => g.title)
        .slice(0, 1),
      alts,
    };
  });
}

describe('Zero-Upload BOM Checker Parser & Voltage Risk Engine', () => {
  it('flags AP2112K-1.8TRG1 voltage mismatch as CRITICAL and blocks drop-in recommendation', async () => {
    const { auditBomText } = await loadBomParser();
    const bomParts = buildRealBomIndexParts();
    assert.equal(bomParts.length, 136);

    const res = auditBomText(
      'Designator,Qty,MPN,Footprint\nU6,1,AP2112K-1.8TRG1,SOT-23-5',
      bomParts,
    );
    assert.equal(res.rows.length, 1);

    const row = res.rows[0];
    assert.equal(row.matchTier, 'family_prefix');
    assert.equal(row.matchedPart?.slug, 'ap2112k-3-3trg1');
    assert.ok(row.voltageMismatch, 'Expected AP2112K-1.8TRG1 to flag voltageMismatch against 3.3V DB OPN');
    assert.equal(row.voltageMismatch.inputLabel, '1.8 V');
    assert.equal(row.voltageMismatch.dbLabel, '3.3 V fixed');
    assert.equal(row.riskLevel, 'CRITICAL');
    assert.ok(row.riskBadges.includes('VOLTAGE_MISMATCH'));
    assert.equal(row.hasDropInAlt, false);
  });

  it('routes LM1117-5.0 and LM1117-ADJ to their exact voltage/ADJ DB variants without mis-matching 3.3V', async () => {
    const { auditBomText } = await loadBomParser();
    const bomParts = buildRealBomIndexParts();

    const csv = [
      'Designator,Qty,MPN,Footprint',
      'U1,1,LM1117-5.0,SOT-223-3',
      'U2,1,LM1117-ADJ,SOT-223-3',
      'U3,1,AMS1117-ADJ,SOT-223-3',
    ].join('\n');

    const res = auditBomText(csv, bomParts);
    assert.equal(res.rows.length, 3);

    // LM1117-5.0 -> LM1117IMPX-5.0/NOPB (5.0V fixed, NOT 3.3V)
    const row5v = res.rows[0];
    assert.equal(row5v.matchedPart?.slug, 'lm1117impx-5-0-nopb');
    assert.equal(row5v.voltageMismatch, null);

    // LM1117-ADJ -> LM1117IMPX-ADJ/NOPB (Adjustable, NOT 3.3V)
    const rowAdj = res.rows[1];
    assert.equal(rowAdj.matchedPart?.slug, 'lm1117impx-adj-nopb');
    assert.equal(rowAdj.voltageMismatch, null);

    // AMS1117-ADJ (DB only has fixed 3.3V AMS1117-3.3) -> CRITICAL VOLTAGE_MISMATCH
    const rowAmsAdj = res.rows[2];
    assert.equal(rowAmsAdj.matchedPart?.slug, 'ams1117-3-3');
    assert.ok(rowAmsAdj.voltageMismatch, 'Expected AMS1117-ADJ vs fixed 3.3V to flag voltageMismatch');
    assert.equal(rowAmsAdj.voltageMismatch.inputLabel, 'ADJ (Adjustable)');
    assert.equal(rowAmsAdj.riskLevel, 'CRITICAL');
    assert.equal(rowAmsAdj.hasDropInAlt, false);
  });

  it('audits SAMPLE_BOM_CSV end-to-end: skips 3 passives and catches EOL, voltage, and footprint CRITICAL risks', async () => {
    const { SAMPLE_BOM_CSV, auditBomText } = await loadBomParser();
    const bomParts = buildRealBomIndexParts();

    const res = auditBomText(SAMPLE_BOM_CSV, bomParts, true);
    assert.equal(res.meta.skippedPassiveCount, 3);
    assert.equal(res.rows.length, 10);

    const u1 = res.rows.find((r) => r.input.designator === 'U1');
    const u6 = res.rows.find((r) => r.input.designator === 'U6');
    const u10 = res.rows.find((r) => r.input.designator === 'U10');

    assert.equal(u1?.matchedPart?.life, 'EOL');
    assert.equal(u1?.riskLevel, 'CRITICAL');

    assert.ok(u6?.voltageMismatch, 'Sample U6 (AP2112K-1.8TRG1) must flag voltageMismatch');
    assert.equal(u6?.riskLevel, 'CRITICAL');

    assert.ok(u10?.footprintMismatch, 'Sample U10 (LM358 DIP-8 vs SOIC-8) must flag footprintMismatch');
    assert.equal(u10?.riskLevel, 'CRITICAL');
    assert.equal(res.kpis.mismatchCount, 2);
  });
});
