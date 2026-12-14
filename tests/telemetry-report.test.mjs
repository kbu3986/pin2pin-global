import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_GSC_SITE_URL,
  GA4_READONLY_SCOPE,
  GSC_READONLY_SCOPE,
  OAUTH_TOKEN_URL,
  computePilotDaysElapsed,
  createServiceAccountJwt,
  detectLocalDevTraffic,
  evaluatePin2PinKpis,
  exchangeJwtForAccessToken,
  fetchGa4Summary,
  fetchGscSummary,
  formatMarkdownReport,
  loadTelemetryConfig,
  parseCliArgs,
  parseDotEnv,
  runDoctorCheck,
} from '../scripts/telemetry-report.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT_PATH = path.join(ROOT_DIR, 'scripts', 'telemetry-report.mjs');
const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pin2pin-telemetry-test-'));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Headless Telemetry Reporter (scripts/telemetry-report.mjs)', () => {
  it('parses dotenv files and enforces process.env precedence over .env.telemetry.local', () => {
    const parsed = parseDotEnv(
      '\uFEFF# comment\r\n' +
        'export PIN2PIN_GSC_SITE_URL="https://example.com/site/"\r\n' +
        "PIN2PIN_GSC_PATH_PREFIX='/pin2pin-global/'\n" +
        'PIN2PIN_GA4_PROPERTY_ID=properties/123456789 # inline comment\n',
    );
    assert.equal(parsed.PIN2PIN_GSC_SITE_URL, 'https://example.com/site/');
    assert.equal(parsed.PIN2PIN_GSC_PATH_PREFIX, '/pin2pin-global/');
    assert.equal(parsed.PIN2PIN_GA4_PROPERTY_ID, 'properties/123456789');

    const tmp = makeTempDir();
    fs.writeFileSync(
      path.join(tmp, '.env.telemetry.local'),
      [
        'PIN2PIN_GCP_SA_KEY_PATH=./file-key.json',
        'PIN2PIN_GSC_SITE_URL=https://kbu3986.github.io/',
        'PIN2PIN_GSC_PATH_PREFIX=/pin2pin-global/',
        'PIN2PIN_GA4_PROPERTY_ID=properties/987654321',
      ].join('\n'),
      'utf8',
    );

    const fromFile = loadTelemetryConfig({ cwd: tmp, env: {} });
    assert.equal(fromFile.keyPath, './file-key.json');
    assert.equal(fromFile.gscSiteUrl, 'https://kbu3986.github.io/');
    assert.equal(fromFile.gscPathPrefix, '/pin2pin-global/');
    assert.equal(fromFile.ga4PropertyId, '987654321');

    const overridden = loadTelemetryConfig({
      cwd: tmp,
      env: {
        PIN2PIN_GCP_SA_KEY_PATH: './env-key.json',
        PIN2PIN_GA4_PROPERTY_ID: 'none',
      },
    });
    assert.equal(overridden.keyPath, './env-key.json');
    assert.equal(overridden.ga4PropertyId, '');
    assert.equal(overridden.gscSiteUrl, 'https://kbu3986.github.io/');

    const defaults = loadTelemetryConfig({ cwd: makeTempDir(), env: {} });
    assert.equal(defaults.gscSiteUrl, DEFAULT_GSC_SITE_URL);
    assert.equal(defaults.ga4PropertyId, '');
  });

  it('signs and cryptographically verifies RS256 service account JWTs and redacts secrets on OAuth errors', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const sa = {
      type: 'service_account',
      client_email: 'telemetry-bot@example-project.iam.gserviceaccount.com',
      private_key: privateKey.replace(/\n/g, '\\n'),
    };
    const nowSec = 1796200000;
    const jwt = createServiceAccountJwt(sa, [GSC_READONLY_SCOPE, GA4_READONLY_SCOPE], nowSec);
    const parts = jwt.split('.');
    assert.equal(parts.length, 3);

    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    assert.deepEqual(header, { alg: 'RS256', typ: 'JWT' });
    assert.equal(payload.iss, sa.client_email);
    assert.equal(payload.aud, OAUTH_TOKEN_URL);
    assert.equal(payload.iat, nowSec);
    assert.equal(payload.exp, nowSec + 3600);
    assert.equal(payload.scope, `${GSC_READONLY_SCOPE} ${GA4_READONLY_SCOPE}`);

    const verified = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8'),
      publicKey,
      Buffer.from(parts[2], 'base64url'),
    );
    assert.equal(verified, true);

    const token = await exchangeJwtForAccessToken(sa, [GSC_READONLY_SCOPE], async (url, init) => {
      assert.equal(url, OAUTH_TOKEN_URL);
      assert.equal(init.method, 'POST');
      assert.ok(init.body.includes('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer'));
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ access_token: 'ya29.mock-access-token-12345' }),
      };
    });
    assert.equal(token, 'ya29.mock-access-token-12345');

    await assert.rejects(
      () =>
        exchangeJwtForAccessToken(sa, [GSC_READONLY_SCOPE], async () => ({
          ok: false,
          status: 400,
          text: async () =>
            JSON.stringify({
              error_description: `Bad grant containing ${privateKey} and ${jwt}`,
            }),
        })),
      (err) => {
        assert.equal(err.status, 400);
        const pemFirstLine = privateKey.split('\n')[0];
        assert.ok(!err.message.includes(pemFirstLine));
        assert.ok(!err.message.includes(jwt));
        return true;
      },
    );
  });

  it('fetches GSC sitemaps (with isPending and pathPrefix filtering), analytics, and optional URL inspection', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : null;
      calls.push({ url, method: init?.method || 'GET', body });

      if (url.endsWith('/sitemaps')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              sitemap: [
                {
                  path: 'https://kbu3986.github.io/pin2pin-global/sitemap.xml',
                  isPending: true,
                  isSitemapsIndex: false,
                  warnings: '0',
                  errors: '0',
                  lastDownloaded: '2026-12-02T10:00:00Z',
                  contents: [{ type: 'web', submitted: '489' }],
                },
                {
                  path: 'https://kbu3986.github.io/other-project/sitemap.xml',
                  isPending: false,
                  isSitemapsIndex: false,
                  warnings: '0',
                  errors: '0',
                  contents: [{ type: 'web', submitted: '257', indexed: '210' }],
                },
              ],
            }),
        };
      }

      if (url.endsWith('/searchAnalytics/query')) {
        if (!body.dimensions) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                rows: [{ clicks: 12, impressions: 340, ctr: 0.0352, position: 8.4 }],
              }),
          };
        }
        if (body.dimensions[0] === 'query') {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                rows: [{ keys: ['xc6206p332mr equivalent'], clicks: 7, impressions: 120, ctr: 0.0583, position: 4.2 }],
              }),
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              rows: [
                {
                  keys: ['https://kbu3986.github.io/pin2pin-global/parts/ap7313-33sag-7'],
                  clicks: 5,
                  impressions: 90,
                  ctr: 0.0555,
                  position: 5.1,
                },
              ],
            }),
        };
      }

      if (url.includes('urlInspection/index:inspect')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              inspectionResult: {
                indexStatusResult: {
                  verdict: 'PASS',
                  coverageState: 'Submitted and indexed',
                  robotsTxtState: 'ALLOWED',
                  indexingState: 'INDEXING_ALLOWED',
                  lastCrawlTime: '2026-12-02T09:00:00Z',
                  googleCanonical: 'https://kbu3986.github.io/pin2pin-global/',
                },
              },
            }),
        };
      }

      throw new Error(`Unexpected URL: ${url}`);
    };

    const gsc = await fetchGscSummary({
      accessToken: 'ya29.test-token-123456',
      siteUrl: 'https://kbu3986.github.io/',
      days: 28,
      pathPrefix: '/pin2pin-global/',
      inspectUrl: 'https://kbu3986.github.io/pin2pin-global/',
      fetchImpl: mockFetch,
    });

    assert.equal(gsc.sitemaps.length, 1);
    assert.equal(gsc.sitemaps[0].isPending, true);
    assert.equal(gsc.sitemapTotals.pendingCount, 1);
    assert.equal(gsc.sitemapTotals.submitted, 489);
    assert.equal(gsc.sitemapTotals.indexed, null);
    assert.equal(gsc.totals.clicks, 12);
    assert.equal(gsc.topQueries[0].query, 'xc6206p332mr equivalent');
    assert.equal(gsc.urlInspection?.verdict, 'PASS');

    const analyticsCalls = calls.filter((c) => c.url.endsWith('/searchAnalytics/query'));
    assert.equal(analyticsCalls.length, 3);
    for (const c of analyticsCalls) {
      assert.equal(c.body.dimensionFilterGroups[0].filters[0].expression, '/pin2pin-global/');
    }
  });

  it('evaluates Pin2Pin KPI gates and renders clean Korean markdown both without and with GA4', async () => {
    const ga4 = await fetchGa4Summary({
      accessToken: 'ya29.test-token-ga4',
      propertyId: 'properties/111222333',
      days: 7,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        if (!body.dimensions) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                metricHeaders: [
                  { name: 'activeUsers' },
                  { name: 'screenPageViews' },
                  { name: 'sessions' },
                  { name: 'eventCount' },
                  { name: 'keyEvents' },
                  { name: 'userEngagementDuration' },
                ],
                rows: [{ metricValues: [{ value: '100' }, { value: '1400' }, { value: '120' }, { value: '3000' }, { value: '10' }, { value: '11000' }] }],
              }),
          };
        }
        const dim = body.dimensions[0].name;
        if (dim === 'sessionDefaultChannelGroup') {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                rows: [
                  {
                    dimensionValues: [{ value: 'Organic Search' }],
                    metricValues: [{ value: '90' }, { value: '80' }, { value: '1100' }],
                  },
                ],
              }),
          };
        }
        if (dim === 'eventName') {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                rows: [{ dimensionValues: [{ value: 'page_view' }], metricValues: [{ value: '1400' }] }],
              }),
          };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ rows: [] }) };
      },
    });

    assert.equal(ga4.totals.avgEngagementSec, 110);

    const goGate = evaluatePin2PinKpis({
      ga4,
      gsc: {
        days: 28,
        totals: { clicks: 80, impressions: 2000, ctr: 0.04, position: 6.2 },
        sitemapTotals: { count: 1, pendingCount: 0, submitted: 489, indexed: 400 },
      },
      pilotDaysElapsed: 21,
    });
    assert.equal(goGate.verdict, 'GO');
    assert.equal(goGate.indexRatePct, 81.8);
    assert.equal(goGate.monthlyProjectedPv, 6000);
    assert.equal(goGate.organicSharePct, 75);

    const freezeGate = evaluatePin2PinKpis({
      ga4: null,
      gsc: {
        days: 28,
        totals: { clicks: 2, impressions: 50, ctr: 0.04, position: 25.0 },
        sitemapTotals: { count: 1, pendingCount: 0, submitted: 489, indexed: 100 },
      },
      pilotDaysElapsed: 21,
    });
    assert.equal(freezeGate.verdict, 'FREEZE');

    const mdNoGa4 = formatMarkdownReport({
      ga4: null,
      gsc: {
        days: 28,
        totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
        sitemapTotals: { count: 1, pendingCount: 1, submitted: 489, indexed: null, warnings: 0, errors: 0 },
        sitemaps: [
          {
            path: 'https://kbu3986.github.io/pin2pin-global/sitemap.xml',
            isPending: true,
            submitted: 489,
            indexed: null,
            warnings: 0,
            errors: 0,
            lastDownloaded: null,
          },
        ],
        topQueries: [],
        topPages: [],
      },
      siteUrl: DEFAULT_GSC_SITE_URL,
      propertyId: '',
      gscDays: 28,
    });
    assert.ok(mdNoGa4.includes('Pin2Pin Global — 헤드리스 텔레메트리 리포트'));
    assert.ok(mdNoGa4.includes('대기(Pending)'));
    assert.ok(mdNoGa4.includes('오류 없이 생략'));
    assert.ok(!mdNoGa4.includes('NaN'));
    assert.ok(!mdNoGa4.includes('undefined'));
  });

  it('supports CLI parsing and non-leaking --doctor diagnostics', () => {
    const parsed = parseCliArgs([
      '--days',
      '28',
      '--property',
      'none',
      '--path-prefix=/pin2pin-global/',
      '--inspect',
      'https://kbu3986.github.io/pin2pin-global/',
      '--json',
    ]);
    assert.equal(parsed.days, 28);
    assert.equal(parsed.property, '');
    assert.equal(parsed.pathPrefix, '/pin2pin-global/');
    assert.equal(parsed.json, true);

    const tmp = makeTempDir();
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const saPath = path.join(tmp, 'mock-sa-key.json');
    fs.writeFileSync(
      saPath,
      JSON.stringify({
        type: 'service_account',
        client_email: 'telemetry-reader@demo-proj.iam.gserviceaccount.com',
        private_key: privateKey,
      }),
      'utf8',
    );

    const doctor = runDoctorCheck({
      cwd: tmp,
      env: {
        PIN2PIN_GCP_SA_KEY_PATH: saPath,
        PIN2PIN_GSC_SITE_URL: DEFAULT_GSC_SITE_URL,
      },
    });
    assert.equal(doctor.ready, true);
    const serialized = JSON.stringify(doctor);
    const pemFirstLine = privateKey.split('\n')[0];
    assert.ok(!serialized.includes(pemFirstLine));
    assert.ok(!serialized.includes(saPath));

    const stdout = execFileSync(process.execPath, [SCRIPT_PATH, '--doctor'], {
      cwd: tmp,
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    });
    assert.ok(stdout.includes('Pin2Pin Global Headless Telemetry Diagnostics'));
    assert.ok(!stdout.includes(pemFirstLine));
  });

  it('computes UTC pilot days elapsed from 2026-11-22 launch and clamps pre-launch dates to 0', () => {
    assert.equal(computePilotDaysElapsed(new Date('2026-12-03T00:00:00Z')), 11);
    assert.equal(computePilotDaysElapsed(new Date('2026-12-03T23:59:59Z')), 11);
    assert.equal(computePilotDaysElapsed('2026-12-03'), 11);
    assert.equal(computePilotDaysElapsed(new Date('2026-12-13T00:00:00Z')), 21);
    assert.equal(computePilotDaysElapsed('2026-12-13'), 21);
    assert.equal(computePilotDaysElapsed(new Date('2026-11-22T00:00:00Z')), 0);
    assert.equal(computePilotDaysElapsed(new Date('2026-11-21T23:59:59Z')), 0);
    assert.equal(computePilotDaysElapsed(new Date('2026-10-01T00:00:00Z')), 0);
    assert.equal(computePilotDaysElapsed(new Date('2026-12-10T00:00:00Z'), '2026-12-01'), 9);
  });

  it('detects localhost/dev GA4 traffic contamination outside non-root base paths and surfaces warnings only when >0', () => {
    const mixedGa4 = {
      propertyId: '111222333',
      days: 7,
      totals: {
        activeUsers: 12,
        screenPageViews: 37,
        sessions: 14,
        eventCount: 90,
        keyEvents: 1,
        userEngagementDuration: 960,
        avgEngagementSec: 80,
      },
      channels: [{ channel: 'Direct', sessions: 14, activeUsers: 12, screenPageViews: 37 }],
      topCountries: [],
      topPages: [
        { pagePath: '/pin2pin-global/en/', screenPageViews: 15, activeUsers: 5, sessions: 6 },
        { pagePath: '/pin2pin-global', screenPageViews: 5, activeUsers: 2, sessions: 2 },
        { pagePath: '/en/', screenPageViews: 12, activeUsers: 3, sessions: 4 },
        {
          pagePath: '/en/part/xc6206p332mr-g/',
          screenPageViews: 5,
          activeUsers: 2,
          sessions: 2,
        },
      ],
      topEvents: [],
    };

    const detected = detectLocalDevTraffic(mixedGa4, DEFAULT_GSC_SITE_URL);
    assert.equal(detected.basePath, '/pin2pin-global/');
    assert.equal(detected.suspiciousPages.length, 2);
    assert.deepEqual(
      detected.suspiciousPages.map((p) => p.pagePath),
      ['/en/', '/en/part/xc6206p332mr-g/'],
    );
    assert.equal(detected.suspiciousViews, 17);

    // Prefix fallback when siteUrl is root host + pathPrefix
    const viaPrefix = detectLocalDevTraffic(
      mixedGa4,
      'https://kbu3986.github.io/',
      '/pin2pin-global/',
    );
    assert.equal(viaPrefix.basePath, '/pin2pin-global/');
    assert.equal(viaPrefix.suspiciousViews, 17);

    // Root domain siteUrl (no non-root base path) does not flag `/en/`
    const rootDomainResult = detectLocalDevTraffic(mixedGa4, 'https://pin2pin.dev/');
    assert.equal(rootDomainResult.basePath, '/');
    assert.equal(rootDomainResult.suspiciousViews, 0);
    assert.deepEqual(rootDomainResult.suspiciousPages, []);

    // Clean production-only GA4 traffic produces 0 suspicious views and no warning in report
    const cleanGa4 = {
      ...mixedGa4,
      topPages: [
        { pagePath: '/pin2pin-global/en/', screenPageViews: 15, activeUsers: 5, sessions: 6 },
        { pagePath: '/pin2pin-global/', screenPageViews: 5, activeUsers: 2, sessions: 2 },
      ],
    };
    const cleanDetected = detectLocalDevTraffic(cleanGa4, DEFAULT_GSC_SITE_URL);
    assert.equal(cleanDetected.suspiciousViews, 0);
    assert.deepEqual(cleanDetected.suspiciousPages, []);

    const cleanGate = evaluatePin2PinKpis({
      ga4: cleanGa4,
      gsc: null,
      pilotDaysElapsed: 11,
      siteUrl: DEFAULT_GSC_SITE_URL,
    });
    assert.equal(cleanGate.localDevTraffic.suspiciousViews, 0);
    assert.ok(!cleanGate.reasons.some((r) => r.includes('로컬 개발 트래픽')));
    const cleanMd = formatMarkdownReport({
      ga4: cleanGa4,
      gsc: null,
      gate: cleanGate,
      siteUrl: DEFAULT_GSC_SITE_URL,
      propertyId: '111222333',
    });
    assert.ok(!cleanMd.includes('로컬 개발 트래픽 혼입 경고'));

    // Contaminated traffic surfaces warning cleanly in evaluatePin2PinKpis and formatMarkdownReport
    const dirtyGate = evaluatePin2PinKpis({
      ga4: mixedGa4,
      gsc: null,
      pilotDaysElapsed: 11,
      siteUrl: DEFAULT_GSC_SITE_URL,
    });
    assert.equal(dirtyGate.pilotDaysElapsed, 11);
    assert.equal(dirtyGate.localDevTraffic.suspiciousViews, 17);
    assert.ok(dirtyGate.reasons.some((r) => r.includes('로컬 개발 트래픽') && r.includes('17 PV')));

    const dirtyMd = formatMarkdownReport({
      ga4: mixedGa4,
      gsc: null,
      gate: dirtyGate,
      siteUrl: DEFAULT_GSC_SITE_URL,
      propertyId: '111222333',
    });
    assert.ok(dirtyMd.includes('로컬 개발 트래픽 혼입 경고'));
    assert.ok(dirtyMd.includes('/pin2pin-global/'));
    assert.ok(dirtyMd.includes('`/en/`'));
    assert.ok(dirtyMd.includes('D+11'));
    assert.ok(!dirtyMd.includes('NaN'));
    assert.ok(!dirtyMd.includes('undefined'));
  });

  it('auto-freezes expansion when GSC sitemap remains pending or unindexed at D+21+', () => {
    const pendingGsc = {
      days: 28,
      totals: { clicks: 0, impressions: 200, ctr: 0, position: 19.5 },
      sitemapTotals: { count: 1, pendingCount: 1, submitted: 0, indexed: null, warnings: 0, errors: 0 },
    };

    // Before D+21: still WAIT while waiting for initial crawl
    const earlyWait = evaluatePin2PinKpis({
      ga4: null,
      gsc: pendingGsc,
      submittedUrls: 895,
      pilotDaysElapsed: 20,
    });
    assert.equal(earlyWait.verdict, 'WAIT');

    // At D+21+: prolonged pending sitemap triggers automatic FREEZE
    const latePendingFreeze = evaluatePin2PinKpis({
      ga4: null,
      gsc: pendingGsc,
      submittedUrls: 895,
      pilotDaysElapsed: 21,
    });
    assert.equal(latePendingFreeze.verdict, 'FREEZE');
    assert.equal(latePendingFreeze.indexRatePct, null);
    assert.ok(latePendingFreeze.reasons.some((r) => r.includes('자동 동결(FREEZE)') && r.includes('isPending')));

    // At D+22 with non-pending GSC sitemap still reporting indexed=null: also FREEZE
    const lateUnknownFreeze = evaluatePin2PinKpis({
      ga4: null,
      gsc: {
        days: 28,
        totals: { clicks: 0, impressions: 50, ctr: 0, position: 22.0 },
        sitemapTotals: { count: 1, pendingCount: 0, submitted: 895, indexed: null, warnings: 0, errors: 0 },
      },
      submittedUrls: 895,
      pilotDaysElapsed: 22,
    });
    assert.equal(lateUnknownFreeze.verdict, 'FREEZE');

    // Without GSC data at all (e.g. GSC skipped): remains WAIT
    const noGscWait = evaluatePin2PinKpis({
      ga4: null,
      gsc: null,
      submittedUrls: 895,
      pilotDaysElapsed: 22,
    });
    assert.equal(noGscWait.verdict, 'WAIT');
  });
});
