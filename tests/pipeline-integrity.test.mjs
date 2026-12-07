import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasUndefinedRenderDefect, runQaGate } from '../pipeline/stage5_qa_gate.mjs';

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
  '.html',
  '.htm',
  '.md',
  '.txt',
  '.xml',
  '.svg',
  '.yml',
  '.yaml',
]);

function makeMinimalQaFixture({ basePath = '', bodyExtra = '', linkHref = null } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pin2pin-qa-gate-test-'));
  const outDir = path.join(tmp, 'out');
  const siteUrl = `https://example.test${basePath}`;
  const manifestPath = path.join(tmp, 'manifest.json');
  const siteConfigPath = path.join(tmp, 'site-config.json');

  const manifest = {
    page_budget: { part_pages: 1, alt_pages: 1, vs_pages: 0, total_en_pages: 3 },
    parts: [{ slug: 'demo-ldo' }],
    vs_pairs: [],
    static_routes: { hubs: ['/en'], tools: [], guides: [], trust_pages: [] },
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest), 'utf8');
  fs.writeFileSync(siteConfigPath, JSON.stringify({ site_url: siteUrl }), 'utf8');

  const routes = [
    { rel: 'en/index.html', route: '/en/' },
    { rel: 'en/part/demo-ldo/index.html', route: '/en/part/demo-ldo/' },
    { rel: 'en/alt/demo-ldo-alternatives/index.html', route: '/en/alt/demo-ldo-alternatives/' },
  ];

  const makePageHtml = (route, isPart) => {
    const canonical = `${siteUrl}${route}`;
    const href = linkHref ?? `${basePath}/en/`;
    const partMarkup = isPart
      ? `<svg><rect x="0" y="0" width="20" height="20"/><text x="2" y="10">VIN</text></svg><table><tbody>${Array.from(
          { length: 12 },
          (_, i) => `<tr data-spec-row="1"><td>Spec ${i + 1}</td><td>3.3 V</td></tr>`,
        ).join('')}</tbody></table>`
      : '';
    return [
      '<!doctype html><html lang="en"><head>',
      '<title>Demo Pin2Pin Page</title>',
      '<meta name="description" content="Verified engineering reference for testing Stage 5 QA gate." />',
      `<link rel="canonical" href="${canonical}" />`,
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","name":"Demo"}</script>',
      '</head><body>',
      `<nav><a href="${href}">Home</a></nav>`,
      '<main><p>Leaving EN floating yields an undefined startup state. Verify pinout against official datasheet. Not approved for medical or life-support use.</p>',
      partMarkup,
      bodyExtra,
      '</main></body></html>',
    ].join('');
  };

  for (const r of routes) {
    const target = path.join(outDir, r.rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, makePageHtml(r.route, r.route.startsWith('/en/part/')), 'utf8');
  }

  fs.writeFileSync(
    path.join(outDir, 'robots.txt'),
    `User-agent: *\nAllow: /\nSitemap: ${siteUrl}/sitemap.xml\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(outDir, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?><urlset>${routes
      .map((r) => `<url><loc>${siteUrl}${r.route}</loc></url>`)
      .join('')}</urlset>`,
    'utf8',
  );
  fs.writeFileSync(path.join(outDir, 'index.html'), '<!doctype html><html><body>Redirect</body></html>', 'utf8');
  fs.writeFileSync(path.join(outDir, '404.html'), '<!doctype html><html><body>Not found</body></html>', 'utf8');

  return { tmp, outDir, manifestPath, siteConfigPath };
}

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

  it('contains zero PII, local absolute paths, secret tokens, or stray public test/CLI files across data/, web/src/, and web/public/', () => {
    const forbiddenPatterns = [
      { label: 'Windows user path', re: /[A-Za-z]:[\\/]+Users[\\/]/i },
      { label: 'Windows Program Files path', re: /[A-Za-z]:[\\/]+Program Files/i },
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
      path.join(ROOT_DIR, 'web', 'public'),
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

    // Verify web/public/assets/ contains zero .html or .mjs files
    const strayPublicAssets = collectFiles(
      path.join(ROOT_DIR, 'web', 'public', 'assets'),
      (f) => /\.(html|htm|mjs)$/i.test(f),
    );
    assert.deepEqual(
      strayPublicAssets.map((f) => path.relative(ROOT_DIR, f)),
      [],
      'web/public/assets/ must not contain .html or .mjs files',
    );

    // Verify removed dead/silent-fallback files stay deleted
    assert.equal(fs.existsSync(path.join(ROOT_DIR, 'web', 'src', 'lib', 'mock-fallback.ts')), false);
    assert.equal(fs.existsSync(path.join(ROOT_DIR, 'schemas', 'part-schema.v2.ts')), false);

    assert.deepEqual(
      violations,
      [],
      `Found forbidden PII/path/secret pattern(s):\n  - ${violations.join('\n  - ')}`,
    );
  });

  it('enforces Stage 5 QA Gate negative checks (unauthorized HTML, .mjs, local paths, missing basePath, and refined undefined defect check)', () => {
    const savedEnv = {
      SITE_URL: process.env.SITE_URL,
      NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
      NEXT_PUBLIC_BASE_PATH: process.env.NEXT_PUBLIC_BASE_PATH,
    };
    delete process.env.SITE_URL;
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.NEXT_PUBLIC_BASE_PATH;
    try {
    // 1. Valid baseline fixture passes all 8 gates (including English prose containing "undefined")
    {
      const fx = makeMinimalQaFixture();
      try {
        const report = runQaGate({
          outDir: fx.outDir,
          manifestPath: fx.manifestPath,
          siteConfigPath: fx.siteConfigPath,
        });
        assert.equal(report.passed, true, `Baseline fixture failed: ${JSON.stringify(report.gates)}`);
        assert.equal(report.gates.gate8_output_tree_hygiene.pass, true);
      } finally {
        fs.rmSync(fx.tmp, { recursive: true, force: true });
      }
    }

    // 2. Unauthorized test HTML & stray .mjs & local path leak fail Gate 8
    {
      const fx = makeMinimalQaFixture();
      try {
        const assetsBg = path.join(fx.outDir, 'assets', 'backgrounds');
        fs.mkdirSync(assetsBg, { recursive: true });
        fs.writeFileSync(path.join(assetsBg, 'check.html'), '<html><body>test</body></html>', 'utf8');
        fs.writeFileSync(path.join(assetsBg, 'check.mjs'), 'console.log("cli");', 'utf8');
        fs.writeFileSync(
          path.join(assetsBg, 'leak.js'),
          'const p = "C:\\\\Users\\\\dev\\\\secret";',
          'utf8',
        );

        const report = runQaGate({
          outDir: fx.outDir,
          manifestPath: fx.manifestPath,
          siteConfigPath: fx.siteConfigPath,
        });
        assert.equal(report.passed, false);
        assert.equal(report.gates.gate8_output_tree_hygiene.pass, false);
        const errs = report.gates.gate8_output_tree_hygiene.errors.join('\n');
        assert.match(errs, /check\.html/);
        assert.match(errs, /check\.mjs/);
        assert.match(errs, /Local filesystem path leak/);
      } finally {
        fs.rmSync(fx.tmp, { recursive: true, force: true });
      }
    }

    // 3. Missing basePath prefix on /en/... href fails Gate 5 instead of being masked by stripBasePath
    {
      const fx = makeMinimalQaFixture({ basePath: '/pin2pin-global', linkHref: '/en/' });
      try {
        const report = runQaGate({
          outDir: fx.outDir,
          manifestPath: fx.manifestPath,
          siteConfigPath: fx.siteConfigPath,
        });
        assert.equal(report.passed, false);
        assert.equal(report.gates.gate5_internal_links.pass, false);
        assert.ok(
          report.gates.gate5_internal_links.errors.some((e) => /Missing basePath prefix/i.test(e)),
          `Expected missing basePath error, got: ${report.gates.gate5_internal_links.errors.join('; ')}`,
        );
      } finally {
        fs.rmSync(fx.tmp, { recursive: true, force: true });
      }
    }

    // 4. Gate 3 refined undefined detection catches rendered defects while ignoring English prose
    assert.equal(
      hasUndefinedRenderDefect(
        '<p>Leaving EN floating yields an undefined startup state.</p>',
        'Leaving EN floating yields an undefined startup state.',
      ),
      false,
    );
    assert.equal(hasUndefinedRenderDefect('<td>undefined</td>', 'undefined'), true);
    assert.equal(hasUndefinedRenderDefect('<p>Vout: undefined V</p>', 'Vout: undefined V'), true);
    {
      const fx = makeMinimalQaFixture({ bodyExtra: '<table><tbody><tr><td>undefined</td></tr></tbody></table>' });
      try {
        const report = runQaGate({
          outDir: fx.outDir,
          manifestPath: fx.manifestPath,
          siteConfigPath: fx.siteConfigPath,
        });
        assert.equal(report.passed, false);
        assert.equal(report.gates.gate3_clean_render_and_tables.pass, false);
      } finally {
        fs.rmSync(fx.tmp, { recursive: true, force: true });
      }
    }
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
