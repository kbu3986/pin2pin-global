import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function collectFiles(dirPath, filterFn = () => true, ignoreDirs = new Set()) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (ignoreDirs.has(path.resolve(full))) continue;
      results.push(...collectFiles(full, filterFn, ignoreDirs));
    } else if (entry.isFile() && filterFn(full)) {
      results.push(full);
    }
  }
  return results.sort();
}

const TEXT_EXTENSIONS = new Set([
  '.json',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.css',
  '.md',
  '.txt',
  '.xml',
  '.svg',
  '.yml',
  '.yaml',
]);

describe('Pipeline Data & Repository Integrity', () => {
  it('maintains 1:1 manifest parity across data/parts/, data/pilot-manifest.json, and data/generated/', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'data', 'pilot-manifest.json'), 'utf8'),
    );
    const xrefIndex = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'data', 'generated', 'xref-index.json'), 'utf8'),
    );

    const partFiles = collectFiles(
      path.join(ROOT_DIR, 'data', 'parts'),
      (f) => f.endsWith('.json'),
    );
    const diskSlugs = new Set(
      partFiles.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')).slug),
    );
    const manifestSlugs = new Set(manifest.parts.map((p) => p.slug));

    assert.equal(
      diskSlugs.size,
      manifestSlugs.size,
      `Disk parts (${diskSlugs.size}) != manifest parts (${manifestSlugs.size})`,
    );
    for (const slug of diskSlugs) {
      assert.ok(manifestSlugs.has(slug), `Part '${slug}' on disk missing from pilot-manifest.json`);
    }
    for (const slug of manifestSlugs) {
      assert.ok(diskSlugs.has(slug), `Manifest part '${slug}' missing from data/parts/`);
    }

    // Page budget parity
    assert.equal(manifest.page_budget.part_pages, manifest.parts.length);
    assert.equal(manifest.page_budget.alt_pages, manifest.parts.length);
    assert.equal(manifest.page_budget.vs_pages, manifest.vs_pairs.length);

    // Generated xref-index parity
    assert.equal(xrefIndex.counts.parts_verified, manifest.parts.length);
    assert.equal(xrefIndex.counts.alt_hubs, manifest.parts.length);
    assert.equal(xrefIndex.counts.vs_comparisons, manifest.vs_pairs.length);

    // Every manifest vs_pair is canonically ordered and generated on disk
    const vsDir = path.join(ROOT_DIR, 'data', 'generated', 'vs');
    for (const pair of manifest.vs_pairs) {
      assert.ok(
        pair.part_a < pair.part_b,
        `Non-alphabetical vs_pair in manifest: ${pair.part_a} vs ${pair.part_b}`,
      );
      const expectedSlug = `${pair.part_a}-vs-${pair.part_b}`;
      assert.equal(pair.slug, expectedSlug);
      assert.ok(diskSlugs.has(pair.part_a), `vs_pair references unknown part_a '${pair.part_a}'`);
      assert.ok(diskSlugs.has(pair.part_b), `vs_pair references unknown part_b '${pair.part_b}'`);
      assert.ok(
        fs.existsSync(path.join(vsDir, `${expectedSlug}.json`)),
        `Missing generated VS JSON for '${expectedSlug}'`,
      );
    }

    // Every verified part has a generated alt hub on disk
    const altDir = path.join(ROOT_DIR, 'data', 'generated', 'alt');
    for (const slug of diskSlugs) {
      assert.ok(
        fs.existsSync(path.join(altDir, `${slug}-alternatives.json`)),
        `Missing generated alt hub JSON for '${slug}'`,
      );
    }
  });

  it('contains zero duplicate slugs across parts, manifest, guides, and trust docs', () => {
    const partFiles = collectFiles(
      path.join(ROOT_DIR, 'data', 'parts'),
      (f) => f.endsWith('.json'),
    );
    const seenPartSlugs = new Set();
    for (const file of partFiles) {
      const part = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.equal(
        seenPartSlugs.has(part.slug),
        false,
        `Duplicate part slug '${part.slug}' in ${path.relative(ROOT_DIR, file)}`,
      );
      seenPartSlugs.add(part.slug);
    }

    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'data', 'pilot-manifest.json'), 'utf8'),
    );
    const manifestPartSlugs = manifest.parts.map((p) => p.slug);
    assert.equal(
      new Set(manifestPartSlugs).size,
      manifestPartSlugs.length,
      'Duplicate part slug in data/pilot-manifest.json',
    );

    const manifestVsSlugs = manifest.vs_pairs.map((p) => p.slug);
    assert.equal(
      new Set(manifestVsSlugs).size,
      manifestVsSlugs.length,
      'Duplicate vs_pair slug in data/pilot-manifest.json',
    );

    for (const folder of ['guides', 'trust']) {
      const files = collectFiles(
        path.join(ROOT_DIR, 'data', folder),
        (f) => f.endsWith('.json'),
      );
      const seen = new Set();
      for (const file of files) {
        const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(
          seen.has(doc.slug),
          false,
          `Duplicate ${folder} slug '${doc.slug}' in ${path.relative(ROOT_DIR, file)}`,
        );
        seen.add(doc.slug);
      }
    }
  });

  it('contains zero PII, local absolute paths, or secret tokens across data/ and web/src/', () => {
    const forbiddenPatterns = [
      { label: 'Windows user path', re: /[A-Za-z]:[\\/]+Users[\\/]/i },
      { label: 'macOS user path', re: /\/Users\/[A-Za-z0-9._-]+\// },
      { label: 'Linux home path', re: /\/home\/[A-Za-z0-9._-]+\// },
      { label: 'Local agent scratch path', re: /\.gemini[\\/]/i },
      { label: 'GitHub classic PAT', re: /\bghp_[A-Za-z0-9]{20,}\b/ },
      { label: 'GitHub fine-grained PAT', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
      { label: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
    ];

    const scanRoots = [
      path.join(ROOT_DIR, 'data'),
      path.join(ROOT_DIR, 'web', 'src'),
    ];
    // Exclude gitignored local ingestion caches (never committed to public repo)
    const ignoredCacheDirs = new Set([
      path.resolve(ROOT_DIR, 'data', 'pdfs'),
      path.resolve(ROOT_DIR, 'data', 'raw-pdfs'),
      path.resolve(ROOT_DIR, 'data', 'rendered-pngs'),
    ]);
    const violations = [];

    for (const root of scanRoots) {
      const files = collectFiles(
        root,
        (f) => TEXT_EXTENSIONS.has(path.extname(f).toLowerCase()),
        ignoredCacheDirs,
      );
      for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        for (const { label, re } of forbiddenPatterns) {
          if (re.test(content)) {
            violations.push(`${path.relative(ROOT_DIR, file)} matched ${label}`);
          }
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found forbidden PII/path/secret pattern(s):\n  - ${violations.join('\n  - ')}`,
    );
  });
});
