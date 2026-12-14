import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_GSC_SITE_URL,
  GA4_READONLY_SCOPE,
  GSC_READONLY_SCOPE,
} from '../scripts/telemetry-report.mjs';
import {
  GA4_ADMIN_API_BASE,
  GA4_EDIT_SCOPE,
  GSC_WEBMASTERS_API_BASE,
  GSC_WRITE_SCOPE,
  PIN2PIN_ADMIN_SPEC,
  PIN2PIN_SITEMAP_FILES,
  buildAdminPlan,
  computeGa4AdminDiff,
  computeGscSitemapDiff,
  formatAdminMarkdownReport,
  parseAdminCliArgs,
  resolveAdminTarget,
  runAdminApply,
  runAdminAudit,
  runAdminCli,
  sanitizeAdminSecretText,
} from '../scripts/telemetry-admin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ADMIN_CLI_PATH = path.join(REPO_ROOT, 'scripts', 'telemetry-admin.mjs');

const FORBIDDEN_DISPLAY_RE = /\bNaN\b|\bundefined\b|\bInfinity\b|\[object Object\]/;

function makeMockResponse({ ok = true, status = 200, json = null, text = null } = {}) {
  const rawText = text !== null ? text : json !== null ? JSON.stringify(json) : '';
  return {
    ok,
    status,
    async text() {
      return rawText;
    },
    async json() {
      return json !== null ? json : rawText ? JSON.parse(rawText) : {};
    },
  };
}

function buildSanitizedChildEnv(overrides = {}) {
  const env = { ...process.env };
  const keysToClear = [
    'PIN2PIN_GCP_SA_KEY_PATH',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'PIN2PIN_GA4_PROPERTY_ID',
    'PIN2PIN_GSC_SITE_URL',
    'PIN2PIN_GSC_PATH_PREFIX',
  ];
  for (const key of keysToClear) {
    delete env[key];
  }
  return { ...env, ...overrides };
}

function extractPemBodyLines(pem) {
  return pem
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 24 && !line.startsWith('-----'));
}

// =============================================================================
// 1. Declarative Desired State & Target Resolution
// =============================================================================

describe('PIN2PIN_ADMIN_SPEC & resolveAdminTarget', () => {
  let tmpDir;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pin2pin-admin-target-'));
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('declares exact desired GA4 + GSC state exclusively for Pin2Pin Global', () => {
    assert.equal(PIN2PIN_ADMIN_SPEC.id, 'pin2pin');
    assert.equal(PIN2PIN_ADMIN_SPEC.name, 'Pin2Pin Global');
    assert.equal(PIN2PIN_ADMIN_SPEC.defaultSiteUrl, DEFAULT_GSC_SITE_URL);
    assert.equal(PIN2PIN_ADMIN_SPEC.ga4.retention, 'FOURTEEN_MONTHS');
    assert.equal(PIN2PIN_ADMIN_SPEC.ga4.resetUserDataOnNewActivity, true);
    assert.deepEqual(
      PIN2PIN_ADMIN_SPEC.ga4.keyEvents.map((k) => k.eventName),
      [
        'affiliate_click',
        'datasheet_pdf_click',
        'compare_launch',
        'copy_opn',
        'engineering_report_download',
      ],
    );
    assert.deepEqual(
      PIN2PIN_ADMIN_SPEC.ga4.customDimensions.map((d) => d.parameterName),
      ['partner', 'category', 'item_title', 'opn', 'package_code'],
    );
    assert.deepEqual(PIN2PIN_SITEMAP_FILES, ['sitemap.xml']);
  });

  it('resolves defaults, strips properties/ prefix, and applies pathPrefix / sc-domain rules', () => {
    const emptyDir = path.join(tmpDir, 'defaults');
    fs.mkdirSync(emptyDir, { recursive: true });

    const { keyPath, target } = resolveAdminTarget({
      cwd: emptyDir,
      env: {
        PIN2PIN_GCP_SA_KEY_PATH: 'secrets/sa.json',
        PIN2PIN_GA4_PROPERTY_ID: 'properties/444555666',
      },
    });

    assert.equal(keyPath, 'secrets/sa.json');
    assert.equal(target.id, 'pin2pin');
    assert.equal(target.propertyId, '444555666');
    assert.equal(target.siteUrl, 'https://kbu3986.github.io/pin2pin-global/');
    assert.deepEqual(target.desired.gsc.sitemaps, [
      'https://kbu3986.github.io/pin2pin-global/sitemap.xml',
    ]);

    const rootWithPrefix = resolveAdminTarget({
      cwd: emptyDir,
      env: {
        PIN2PIN_GSC_SITE_URL: 'https://kbu3986.github.io/',
        PIN2PIN_GSC_PATH_PREFIX: '/pin2pin-global/',
      },
    });
    assert.deepEqual(rootWithPrefix.target.desired.gsc.sitemaps, [
      'https://kbu3986.github.io/pin2pin-global/sitemap.xml',
    ]);

    const scDomain = resolveAdminTarget({
      cwd: emptyDir,
      env: {
        PIN2PIN_GSC_SITE_URL: 'sc-domain:pin2pin.example',
      },
    });
    assert.deepEqual(scDomain.target.desired.gsc.sitemaps, [
      'https://pin2pin.example/sitemap.xml',
    ]);
  });
});

// =============================================================================
// 2. computeGa4AdminDiff & computeGscSitemapDiff
// =============================================================================

describe('computeGa4AdminDiff', () => {
  it('reports zero drift when retention, keyEvents, and customDimensions match (preserving extra built-in events)', () => {
    const desired = PIN2PIN_ADMIN_SPEC.ga4;
    const actual = {
      retention: {
        eventDataRetention: 'FOURTEEN_MONTHS',
        userDataRetention: 'FOURTEEN_MONTHS',
        resetUserDataOnNewActivity: true,
      },
      keyEvents: [
        { eventName: 'purchase', countingMethod: 'ONCE_PER_EVENT' },
        { eventName: 'affiliate_click', countingMethod: 'ONCE_PER_EVENT', custom: true },
        { eventName: 'datasheet_pdf_click', countingMethod: 'ONCE_PER_EVENT', custom: true },
        { eventName: 'compare_launch', countingMethod: 'ONCE_PER_EVENT', custom: true },
        { eventName: 'copy_opn', countingMethod: 'ONCE_PER_EVENT', custom: true },
        { eventName: 'engineering_report_download', countingMethod: 'ONCE_PER_EVENT', custom: true },
      ],
      customDimensions: [
        { parameterName: 'partner', displayName: 'Affiliate Partner', scope: 'EVENT' },
        { parameterName: 'category', displayName: 'Part Category', scope: 'EVENT' },
        { parameterName: 'item_title', displayName: 'Affiliate Item Title', scope: 'EVENT' },
        { parameterName: 'opn', displayName: 'Orderable Part Number', scope: 'EVENT' },
        { parameterName: 'package_code', displayName: 'JEDEC Package Code', scope: 'EVENT' },
      ],
    };

    const diff = computeGa4AdminDiff(desired, actual);
    assert.equal(diff.hasDrift, false);
    assert.equal(diff.driftCount, 0);
    assert.equal(diff.retention.drifted, false);
    assert.deepEqual(diff.retention.updateMask, []);
    assert.deepEqual(diff.keyEvents.missing, []);
    assert.deepEqual(diff.keyEvents.extra, ['purchase']);
    assert.deepEqual(diff.customDimensions.missing, []);
  });

  it('detects drifted retention, missing keyEvents, and missing/scope-mismatched customDimensions', () => {
    const diff = computeGa4AdminDiff(
      {
        retention: 'FOURTEEN_MONTHS',
        resetUserDataOnNewActivity: true,
        keyEvents: ['affiliate_click', 'datasheet_pdf_click', 'copy_opn'],
        customDimensions: ['partner', 'opn', 'package_code'],
      },
      {
        retention: {
          eventDataRetention: 'TWO_MONTHS',
          userDataRetention: 'TWO_MONTHS',
          resetUserDataOnNewActivity: false,
        },
        keyEvents: [{ eventName: 'affiliate_click' }],
        customDimensions: [
          { parameterName: 'partner', scope: 'EVENT' },
          { parameterName: 'opn', scope: 'USER' }, // scope mismatch -> missing EVENT dim
        ],
      },
    );

    assert.equal(diff.hasDrift, true);
    assert.equal(diff.retention.drifted, true);
    assert.deepEqual(diff.retention.updateMask, [
      'event_data_retention',
      'user_data_retention',
      'reset_user_data_on_new_activity',
    ]);
    assert.deepEqual(
      diff.keyEvents.missing.map((k) => k.eventName),
      ['datasheet_pdf_click', 'copy_opn'],
    );
    assert.deepEqual(
      diff.customDimensions.missing.map((d) => d.parameterName),
      ['opn', 'package_code'],
    );
    assert.equal(diff.customDimensions.missing[1].displayName, 'Package Code');
    assert.equal(diff.driftCount, 1 + 2 + 2);
  });

  it('omits user_data_retention from updateMask when API omits userDataRetention', () => {
    const diff = computeGa4AdminDiff(
      {
        retention: 'FOURTEEN_MONTHS',
        resetUserDataOnNewActivity: true,
        keyEvents: [],
        customDimensions: [],
      },
      {
        retention: {
          eventDataRetention: 'TWO_MONTHS',
          resetUserDataOnNewActivity: true,
        },
        keyEvents: [],
        customDimensions: [],
      },
    );

    assert.equal(diff.retention.drifted, true);
    assert.deepEqual(diff.retention.updateMask, ['event_data_retention']);
  });
});

describe('computeGscSitemapDiff', () => {
  it('reports zero drift when desired sitemap exists alongside sibling sitemaps', () => {
    const desired = ['https://kbu3986.github.io/pin2pin-global/sitemap.xml'];
    const actual = {
      sitemap: [
        { path: 'https://kbu3986.github.io/pin2pin-global/sitemap.xml', warnings: '1', errors: '0' },
        { path: 'https://kbu3986.github.io/sitemap-index.xml', warnings: '0', errors: '0' },
      ],
    };

    const diff = computeGscSitemapDiff(desired, actual);
    assert.equal(diff.hasDrift, false);
    assert.equal(diff.driftCount, 0);
    assert.deepEqual(diff.present, desired);
    assert.deepEqual(diff.missing, []);
    assert.deepEqual(diff.extra, ['https://kbu3986.github.io/sitemap-index.xml']);
    assert.equal(diff.warnings, 1);
    assert.equal(diff.errors, 0);
  });

  it('identifies missing sitemaps and deduplicates desired list', () => {
    const diff = computeGscSitemapDiff(
      [
        'https://kbu3986.github.io/pin2pin-global/sitemap.xml',
        'https://kbu3986.github.io/pin2pin-global/sitemap.xml',
      ],
      [],
    );

    assert.equal(diff.hasDrift, true);
    assert.equal(diff.driftCount, 1);
    assert.deepEqual(diff.missing, ['https://kbu3986.github.io/pin2pin-global/sitemap.xml']);
  });
});

// =============================================================================
// 3. buildAdminPlan
// =============================================================================

describe('buildAdminPlan', () => {
  it('builds exact PATCH/POST/PUT actions only for missing or drifted Pin2Pin resources', () => {
    const ga4Diff = computeGa4AdminDiff(PIN2PIN_ADMIN_SPEC.ga4, {
      retention: {
        eventDataRetention: 'TWO_MONTHS',
        userDataRetention: 'FOURTEEN_MONTHS',
        resetUserDataOnNewActivity: true,
      },
      keyEvents: [
        { eventName: 'affiliate_click' },
        { eventName: 'datasheet_pdf_click' },
        { eventName: 'compare_launch' },
        { eventName: 'copy_opn' },
      ],
      customDimensions: [
        { parameterName: 'partner', scope: 'EVENT' },
        { parameterName: 'category', scope: 'EVENT' },
        { parameterName: 'item_title', scope: 'EVENT' },
        { parameterName: 'opn', scope: 'EVENT' },
      ],
    });

    const gscDiff = computeGscSitemapDiff(
      ['https://kbu3986.github.io/pin2pin-global/sitemap.xml'],
      [],
    );

    const plan = buildAdminPlan({
      project: {
        id: 'pin2pin',
        name: 'Pin2Pin Global',
        propertyId: '444555666',
        siteUrl: DEFAULT_GSC_SITE_URL,
      },
      ga4Diff,
      gscDiff,
    });

    assert.equal(plan.hasChanges, true);
    assert.equal(plan.totalActions, 4);

    assert.equal(plan.actions[0].method, 'PATCH');
    assert.equal(
      plan.actions[0].url,
      `${GA4_ADMIN_API_BASE}/properties/444555666/dataRetentionSettings?updateMask=event_data_retention`,
    );
    assert.deepEqual(plan.actions[0].body, { eventDataRetention: 'FOURTEEN_MONTHS' });

    assert.equal(plan.actions[1].method, 'POST');
    assert.equal(plan.actions[1].url, `${GA4_ADMIN_API_BASE}/properties/444555666/keyEvents`);
    assert.deepEqual(plan.actions[1].body, {
      eventName: 'engineering_report_download',
      countingMethod: 'ONCE_PER_EVENT',
    });

    assert.equal(plan.actions[2].method, 'POST');
    assert.equal(plan.actions[2].url, `${GA4_ADMIN_API_BASE}/properties/444555666/customDimensions`);
    assert.equal(plan.actions[2].body.parameterName, 'package_code');
    assert.equal(plan.actions[2].body.displayName, 'JEDEC Package Code');
    assert.equal(plan.actions[2].body.scope, 'EVENT');

    assert.equal(plan.actions[3].method, 'PUT');
    assert.equal(
      plan.actions[3].url,
      `${GSC_WEBMASTERS_API_BASE}/sites/${encodeURIComponent(DEFAULT_GSC_SITE_URL)}/sitemaps/${encodeURIComponent('https://kbu3986.github.io/pin2pin-global/sitemap.xml')}`,
    );
    assert.equal(plan.actions[3].body, null);
  });

  it('returns zero actions when diffs are clean or propertyId is omitted', () => {
    const cleanPlan = buildAdminPlan({
      id: 'pin2pin',
      name: 'Pin2Pin Global',
      propertyId: '',
      siteUrl: DEFAULT_GSC_SITE_URL,
      ga4Diff: null,
      gscDiff: computeGscSitemapDiff(
        ['https://kbu3986.github.io/pin2pin-global/sitemap.xml'],
        ['https://kbu3986.github.io/pin2pin-global/sitemap.xml'],
      ),
    });

    assert.equal(cleanPlan.hasChanges, false);
    assert.equal(cleanPlan.totalActions, 0);
    assert.deepEqual(cleanPlan.actions, []);
  });
});

// =============================================================================
// 4. runAdminAudit & runAdminApply (Idempotent Mocked HTTP + Error Sanitization)
// =============================================================================

describe('runAdminAudit & runAdminApply', () => {
  let emptyCwd;

  before(() => {
    emptyCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pin2pin-admin-audit-'));
  });

  after(() => {
    if (emptyCwd && fs.existsSync(emptyCwd)) {
      fs.rmSync(emptyCwd, { recursive: true, force: true });
    }
  });

  function createStatefulMockServer() {
    const state = {
      ga4: {
        444555666: {
          retention: {
            eventDataRetention: 'TWO_MONTHS',
            userDataRetention: 'TWO_MONTHS',
            resetUserDataOnNewActivity: true,
          },
          keyEvents: [{ eventName: 'purchase' }, { eventName: 'affiliate_click' }],
          customDimensions: [
            { parameterName: 'partner', displayName: 'Affiliate Partner', scope: 'EVENT' },
            { parameterName: 'category', displayName: 'Part Category', scope: 'EVENT' },
          ],
        },
      },
      gsc: {
        [DEFAULT_GSC_SITE_URL]: [],
      },
    };

    const requests = [];

    const fetchImpl = async (url, options = {}) => {
      const method = options.method || 'GET';
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({ method, url, body, headers: options.headers || {} });

      // GA4 Admin endpoints
      const ga4Match = url.match(
        /^https:\/\/analyticsadmin\.googleapis\.com\/v1beta\/properties\/([^/]+)\/([^?]+)(\?.*)?$/,
      );
      if (ga4Match) {
        const propId = decodeURIComponent(ga4Match[1]);
        const resource = ga4Match[2];
        const prop = state.ga4[propId];
        if (!prop) {
          return makeMockResponse({ ok: false, status: 404, json: { error: { message: 'Not found' } } });
        }

        if (resource === 'dataRetentionSettings') {
          if (method === 'GET') return makeMockResponse({ json: prop.retention });
          if (method === 'PATCH') {
            Object.assign(prop.retention, body);
            return makeMockResponse({ json: prop.retention });
          }
        }

        if (resource === 'keyEvents') {
          if (method === 'GET') return makeMockResponse({ json: { keyEvents: prop.keyEvents } });
          if (method === 'POST') {
            prop.keyEvents.push({ ...body, custom: true });
            return makeMockResponse({ status: 200, json: body });
          }
        }

        if (resource === 'customDimensions') {
          if (method === 'GET') {
            // Exercise pagination
            const isPage2 = url.includes('pageToken=page2');
            if (!isPage2 && prop.customDimensions.length > 1) {
              return makeMockResponse({
                json: {
                  customDimensions: prop.customDimensions.slice(0, 1),
                  nextPageToken: 'page2',
                },
              });
            }
            if (isPage2) {
              return makeMockResponse({
                json: { customDimensions: prop.customDimensions.slice(1) },
              });
            }
            return makeMockResponse({ json: { customDimensions: prop.customDimensions } });
          }
          if (method === 'POST') {
            prop.customDimensions.push({ ...body });
            return makeMockResponse({ status: 200, json: body });
          }
        }
      }

      // GSC Sitemaps endpoints
      const gscListMatch = url.match(
        /^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites\/([^/]+)\/sitemaps$/,
      );
      if (gscListMatch && method === 'GET') {
        const siteUrl = decodeURIComponent(gscListMatch[1]);
        return makeMockResponse({ json: { sitemap: state.gsc[siteUrl] || [] } });
      }

      const gscPutMatch = url.match(
        /^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites\/([^/]+)\/sitemaps\/([^/]+)$/,
      );
      if (gscPutMatch && method === 'PUT') {
        const siteUrl = decodeURIComponent(gscPutMatch[1]);
        const feedpath = decodeURIComponent(gscPutMatch[2]);
        if (!state.gsc[siteUrl]) state.gsc[siteUrl] = [];
        if (!state.gsc[siteUrl].some((s) => s.path === feedpath)) {
          state.gsc[siteUrl].push({ path: feedpath, warnings: '0', errors: '0' });
        }
        return makeMockResponse({ status: 204, text: '' });
      }

      throw new Error(`Unexpected mock request: ${method} ${url}`);
    };

    return { state, requests, fetchImpl };
  }

  it('runAdminAudit is strictly read-only, handles pagination, and skips unconfigured GA4 cleanly', async () => {
    const server = createStatefulMockServer();
    const { target } = resolveAdminTarget({
      cwd: emptyCwd,
      env: { PIN2PIN_GA4_PROPERTY_ID: '444555666' },
    });

    const audit = await runAdminAudit({
      accessToken: 'mock-readonly-token-001',
      target,
      fetchImpl: server.fetchImpl,
    });

    assert.equal(
      server.requests.every((r) => r.method === 'GET'),
      true,
      'audit must issue ONLY GET requests',
    );
    assert.equal(audit.errors.length, 0);
    assert.equal(audit.project.ga4Skipped, false);
    assert.equal(audit.project.ga4Diff.retention.drifted, true);
    assert.equal(audit.project.ga4Diff.keyEvents.missing.length, 4);
    assert.equal(audit.project.ga4Diff.customDimensions.present.length, 2, 'must read paginated page2');
    assert.equal(audit.project.ga4Diff.customDimensions.missing.length, 3);
    assert.equal(audit.project.gscDiff.missing.length, 1);
    assert.equal(audit.totalDrift, 1 + 4 + 3 + 1);

    const md = formatAdminMarkdownReport(audit);
    assert.match(md, /Pin2Pin Global/);
    assert.match(md, /### 결론/);
    assert.equal(FORBIDDEN_DISPLAY_RE.test(md), false);

    // Unconfigured GA4 property skips GA4 cleanly
    const { target: gscOnlyTarget } = resolveAdminTarget({
      cwd: emptyCwd,
      env: { PIN2PIN_GA4_PROPERTY_ID: '' },
    });
    server.state.gsc[DEFAULT_GSC_SITE_URL] = [
      { path: 'https://kbu3986.github.io/pin2pin-global/sitemap.xml' },
    ];
    const gscOnlyAudit = await runAdminAudit({
      accessToken: 'mock-readonly-token-001',
      target: gscOnlyTarget,
      fetchImpl: server.fetchImpl,
    });
    assert.equal(gscOnlyAudit.project.ga4Skipped, true);
    assert.equal(gscOnlyAudit.project.ga4Diff, null);
    assert.equal(gscOnlyAudit.totalDrift, 0);
  });

  it('runAdminApply reconciles ONLY drifted items on pass 1 and performs ZERO writes on pass 2 (idempotent)', async () => {
    const server = createStatefulMockServer();
    const { target } = resolveAdminTarget({
      cwd: emptyCwd,
      env: { PIN2PIN_GA4_PROPERTY_ID: '444555666' },
    });

    // Dry-run first: zero mutations allowed
    const dryRes = await runAdminApply({
      accessToken: 'mock-edit-token-001',
      target,
      fetchImpl: server.fetchImpl,
      dryRun: true,
    });
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.applied.length, 0);
    assert.equal(dryRes.plan.totalActions, 9);
    assert.equal(
      server.requests.some((r) => r.method !== 'GET'),
      false,
      'dry-run must perform zero mutations',
    );
    const mdDry = formatAdminMarkdownReport(dryRes);
    assert.match(mdDry, /Dry-run 완료/);
    assert.equal(FORBIDDEN_DISPLAY_RE.test(mdDry), false);

    // Pass 1: apply mutations + verifyAfter
    server.requests.length = 0;
    const pass1 = await runAdminApply({
      accessToken: 'mock-edit-token-001',
      target,
      fetchImpl: server.fetchImpl,
      verifyAfter: true,
    });

    assert.equal(pass1.alreadyClean, false);
    assert.equal(pass1.totalDriftBefore, 9);
    assert.equal(pass1.applied.length, 9);
    assert.equal(pass1.failed.length, 0);
    assert.equal(pass1.totalDriftAfter, 0);
    assert.equal(pass1.hasDriftAfter, false);

    const writesPass1 = server.requests.filter((r) => r.method !== 'GET');
    assert.equal(writesPass1.length, 9);
    assert.equal(writesPass1.filter((r) => r.method === 'PATCH').length, 1);
    assert.equal(writesPass1.filter((r) => r.method === 'POST').length, 7);
    assert.equal(writesPass1.filter((r) => r.method === 'PUT').length, 1);

    // Pass 2: idempotency check -> ZERO write requests!
    server.requests.length = 0;
    const pass2 = await runAdminApply({
      accessToken: 'mock-edit-token-001',
      target,
      fetchImpl: server.fetchImpl,
    });

    assert.equal(pass2.alreadyClean, true);
    assert.equal(pass2.applied.length, 0);
    assert.equal(pass2.failed.length, 0);
    assert.equal(pass2.totalDriftBefore, 0);
    assert.equal(pass2.totalDriftAfter, 0);
    assert.equal(
      server.requests.every((r) => r.method === 'GET'),
      true,
      'second apply pass must issue ONLY GET requests',
    );

    const mdPass2 = formatAdminMarkdownReport(pass2);
    assert.match(mdPass2, /추가 변경 0건/);
    assert.equal(FORBIDDEN_DISPLAY_RE.test(mdPass2), false);
  });

  it('sanitizes secrets, PEM keys, JWTs, ya29 tokens, and Bearer tokens in audit and apply errors', async () => {
    const pair = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const pemLine = extractPemBodyLines(pair.privateKey)[0];
    const secretToken = 'mock-super-secret-admin-token-998877';
    const syntheticYa29 = ['ya29', 'syntheticTokenPayload1234567890'].join('.');
    const syntheticJwt = 'eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJ0ZXN0In0.c2lnbmF0dXJlMTIzNA';

    const sanitized = sanitizeAdminSecretText(
      `Err key=${pair.privateKey} chunk=${pemLine} jwt=${syntheticJwt} tok=${syntheticYa29} Bearer mySecretBearer999 raw=${secretToken}`,
      [pair.privateKey, secretToken],
    );
    assert.equal(sanitized.includes(pair.privateKey), false);
    assert.equal(sanitized.includes(pemLine), false);
    assert.equal(sanitized.includes('PRIVATE KEY'), false);
    assert.equal(sanitized.includes(syntheticJwt), false);
    assert.equal(sanitized.includes(syntheticYa29), false);
    assert.equal(sanitized.includes('mySecretBearer999'), false);
    assert.equal(sanitized.includes(secretToken), false);

    // Audit error sanitization
    const failingAuditFetch = async (url) => {
      if (url.includes('analyticsadmin.googleapis.com')) {
        return makeMockResponse({
          ok: false,
          status: 403,
          json: {
            error: {
              message: `Denied for Bearer ${secretToken} and ${syntheticYa29} and ${pemLine}`,
            },
          },
        });
      }
      throw new Error(`ECONNRESET while carrying ${secretToken} ${syntheticJwt}`);
    };

    const { target } = resolveAdminTarget({
      cwd: emptyCwd,
      env: { PIN2PIN_GA4_PROPERTY_ID: '444555666' },
    });

    const audit = await runAdminAudit({
      accessToken: secretToken,
      target,
      fetchImpl: failingAuditFetch,
      secrets: [pair.privateKey],
    });

    assert.equal(audit.errors.length, 2);
    for (const msg of audit.errors) {
      assert.equal(msg.includes(secretToken), false, 'accessToken must never leak');
      assert.equal(msg.includes(syntheticYa29), false, 'ya29 token must never leak');
      assert.equal(msg.includes(syntheticJwt), false, 'JWT must never leak');
      assert.equal(msg.includes(pemLine), false, 'PEM line must never leak');
    }
    assert.equal(
      audit.errors.some((m) => /Google Analytics Admin API/i.test(m)),
      true,
      'must include actionable GA4 Admin API hint',
    );
    assert.equal(
      audit.errors.some((m) => /Google Search Console API network failure/i.test(m)),
      true,
      'must include sanitized GSC network failure',
    );

    // Partial failure during apply
    const failingApplyFetch = async (url, options = {}) => {
      const method = options.method || 'GET';
      if (method === 'GET') {
        if (url.includes('dataRetentionSettings')) {
          return makeMockResponse({
            json: { eventDataRetention: 'TWO_MONTHS', resetUserDataOnNewActivity: true },
          });
        }
        if (url.includes('keyEvents')) {
          return makeMockResponse({ json: { keyEvents: PIN2PIN_ADMIN_SPEC.ga4.keyEvents } });
        }
        if (url.includes('customDimensions')) {
          return makeMockResponse({
            json: { customDimensions: PIN2PIN_ADMIN_SPEC.ga4.customDimensions },
          });
        }
        return makeMockResponse({ json: { sitemap: [] } });
      }
      if (method === 'PATCH') {
        return makeMockResponse({
          ok: false,
          status: 403,
          json: { error: { message: `Editor required (Bearer ${secretToken})` } },
        });
      }
      if (method === 'PUT') {
        return makeMockResponse({ status: 204, text: '' });
      }
      throw new Error(`Unexpected ${method} ${url}`);
    };

    const applyRes = await runAdminApply({
      accessToken: secretToken,
      target,
      fetchImpl: failingApplyFetch,
      secrets: [pair.privateKey],
    });

    assert.equal(applyRes.failed.length, 1);
    assert.equal(applyRes.applied.length, 1, 'remaining sitemap PUT should still succeed');
    assert.equal(applyRes.failed[0].error.includes(secretToken), false);
    assert.match(applyRes.failed[0].error, /Editor/i);
  });
});

// =============================================================================
// 5. CLI Parsing, Scopes, Exit Codes & Subprocess Smoke Tests
// =============================================================================

describe('parseAdminCliArgs & runAdminCli', () => {
  let tmpDir;
  let fakeKeyPath;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pin2pin-admin-cli-'));
    fakeKeyPath = path.join(tmpDir, 'fake-sa.json');
    const ephemeral = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    fs.writeFileSync(
      fakeKeyPath,
      JSON.stringify({
        type: 'service_account',
        client_email: 'telemetry-admin@pin2pin-example.iam.gserviceaccount.com',
        private_key: ephemeral.privateKey,
      }),
      'utf8',
    );
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses --audit (default), --apply, --strict, --json, --dry-run, --out, --help', () => {
    assert.deepEqual(parseAdminCliArgs([]), {
      mode: 'audit',
      strict: false,
      json: false,
      dryRun: false,
      help: false,
      out: null,
    });

    assert.deepEqual(
      parseAdminCliArgs(['--apply', '--json', '--dry-run', '--out', 'out.json']),
      {
        mode: 'apply',
        strict: false,
        json: true,
        dryRun: true,
        help: false,
        out: 'out.json',
      },
    );

    assert.equal(parseAdminCliArgs(['--out=report.md']).out, 'report.md');
    assert.equal(parseAdminCliArgs(['--audit', '--strict']).strict, true);
    assert.equal(parseAdminCliArgs(['-h']).help, true);

    assert.throws(() => parseAdminCliArgs(['--audit', '--apply']), /Cannot combine/);
    assert.throws(() => parseAdminCliArgs(['--out']), /Missing value/);
    assert.throws(() => parseAdminCliArgs(['--out=']), /Missing value/);
    assert.throws(() => parseAdminCliArgs(['--unknown-flag']), /Unknown CLI argument/);
  });

  it('requests readonly scopes for --audit/--dry-run, write scopes for --apply, and enforces --strict & --json', async () => {
    const capturedScopes = [];
    const mockExchange = async (_sa, scopes) => {
      capturedScopes.push([...scopes]);
      return 'mock-cli-access-token';
    };

    const driftedPinFetch = async (url, options = {}) => {
      const method = options.method || 'GET';
      if (method === 'GET') {
        if (url.includes('dataRetentionSettings')) {
          return makeMockResponse({
            json: { eventDataRetention: 'TWO_MONTHS', resetUserDataOnNewActivity: true },
          });
        }
        if (url.includes('keyEvents')) {
          return makeMockResponse({ json: { keyEvents: PIN2PIN_ADMIN_SPEC.ga4.keyEvents } });
        }
        if (url.includes('customDimensions')) {
          return makeMockResponse({
            json: { customDimensions: PIN2PIN_ADMIN_SPEC.ga4.customDimensions },
          });
        }
        return makeMockResponse({
          json: { sitemap: [{ path: 'https://kbu3986.github.io/pin2pin-global/sitemap.xml' }] },
        });
      }
      return makeMockResponse({ status: 200, json: {} });
    };

    const makeBufferStream = () => {
      let buf = '';
      return {
        write(chunk) {
          buf += String(chunk);
        },
        read() {
          return buf;
        },
      };
    };

    const env = {
      PIN2PIN_GCP_SA_KEY_PATH: fakeKeyPath,
      PIN2PIN_GA4_PROPERTY_ID: '444555666',
    };

    // 1. --audit --json (non-strict): exits 0 even with drift, uses readonly scopes
    const out1 = makeBufferStream();
    const code1 = await runAdminCli(['--audit', '--json'], {
      cwd: tmpDir,
      env,
      fetchImpl: driftedPinFetch,
      exchangeTokenImpl: mockExchange,
      stdout: out1,
    });
    assert.equal(code1, 0);
    assert.deepEqual(capturedScopes[0], [GA4_READONLY_SCOPE, GSC_READONLY_SCOPE]);
    const parsed1 = JSON.parse(out1.read());
    assert.equal(parsed1.mode, 'audit');
    assert.equal(parsed1.totalDrift, 1);

    // 2. --audit --strict: exits 1 when drift exists
    const out2 = makeBufferStream();
    const code2 = await runAdminCli(['--audit', '--strict'], {
      cwd: tmpDir,
      env,
      fetchImpl: driftedPinFetch,
      exchangeTokenImpl: mockExchange,
      stdout: out2,
    });
    assert.equal(code2, 1);
    assert.match(out2.read(), /DRIFT/);

    // 3. --apply --dry-run: uses readonly scopes and performs zero mutations
    const out3 = makeBufferStream();
    const code3 = await runAdminCli(['--apply', '--dry-run'], {
      cwd: tmpDir,
      env,
      fetchImpl: driftedPinFetch,
      exchangeTokenImpl: mockExchange,
      stdout: out3,
    });
    assert.equal(code3, 0);
    assert.deepEqual(capturedScopes[2], [GA4_READONLY_SCOPE, GSC_READONLY_SCOPE]);
    assert.match(out3.read(), /Dry-run 완료/);

    // 4. --apply: requests write scopes (analytics.edit + webmasters)
    const out4 = makeBufferStream();
    const code4 = await runAdminCli(['--apply'], {
      cwd: tmpDir,
      env,
      fetchImpl: driftedPinFetch,
      exchangeTokenImpl: mockExchange,
      stdout: out4,
    });
    assert.equal(code4, 0);
    assert.deepEqual(capturedScopes[3], [GA4_EDIT_SCOPE, GSC_WRITE_SCOPE]);
    assert.match(out4.read(), /적용 완료 항목/);

    // 5. --out writes file cleanly
    const out5 = makeBufferStream();
    const relOut = path.join('reports', 'audit.json');
    const code5 = await runAdminCli(['--audit', '--json', '--out', relOut], {
      cwd: tmpDir,
      env,
      fetchImpl: driftedPinFetch,
      exchangeTokenImpl: mockExchange,
      stdout: out5,
    });
    assert.equal(code5, 0);
    assert.equal(fs.existsSync(path.join(tmpDir, relOut)), true);
  });

  it('subprocess --help exits 0 and missing credentials exits 1 without leaking paths or secrets', () => {
    const helpRes = spawnSync(process.execPath, [ADMIN_CLI_PATH, '--help'], {
      cwd: tmpDir,
      env: buildSanitizedChildEnv(),
      encoding: 'utf8',
    });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /--audit/);
    assert.match(helpRes.stdout, /--apply/);
    assert.match(helpRes.stdout, /--strict/);
    assert.match(helpRes.stdout, /--dry-run/);
    assert.match(helpRes.stdout, /--json/);

    const noCredsRes = spawnSync(process.execPath, [ADMIN_CLI_PATH, '--audit'], {
      cwd: tmpDir,
      env: buildSanitizedChildEnv(),
      encoding: 'utf8',
    });
    assert.equal(noCredsRes.status, 1);
    assert.match(noCredsRes.stderr, /PIN2PIN_GCP_SA_KEY_PATH/);
  });
});
