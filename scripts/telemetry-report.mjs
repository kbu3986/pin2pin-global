import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

function resolveDefaultExpectedSitemapUrls() {
  try {
    const manifestPath = path.join(REPO_ROOT, 'data', 'pilot-manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const total = Number.parseInt(String(manifest?.page_budget?.total_en_pages ?? ''), 10);
      if (Number.isFinite(total) && total > 0) return total;
    }
  } catch {
    // fallback below
  }
  return 652;
}

export const DEFAULT_GSC_SITE_URL = 'https://kbu3986.github.io/pin2pin-global/';
export const DEFAULT_GA4_MEASUREMENT_ID = 'G-Q51M6YDXDR';
export const DEFAULT_TELEMETRY_DAYS = 7;
export const DEFAULT_GSC_DAYS = 28;
export const DEFAULT_SITEMAP_EXPECTED_URLS = resolveDefaultExpectedSitemapUrls();
export const PILOT_LAUNCH_DATE = '2026-11-22';
export const DEFAULT_PILOT_DAYS_ELAPSED = 10;

const MS_PER_UTC_DAY = 24 * 60 * 60 * 1000;

export const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GA4_READONLY_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
export const GSC_READONLY_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

const PRIVATE_KEY_BLOCK_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const GOOGLE_ACCESS_TOKEN_RE = /\bya29\.[A-Za-z0-9._-]{10,}\b/g;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;

function round1(value) {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

function toFiniteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function toPositiveInt(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function toNonNegativeInt(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function normalizePropertyId(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'none') return '';
  return trimmed.replace(/^properties\//i, '').trim();
}

function normalizePathPrefix(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'none') return '';
  return trimmed;
}

function expandHomePath(filePath) {
  if (!filePath || typeof filePath !== 'string') return '';
  const trimmed = filePath.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function sanitizeSecretText(rawText, secrets = []) {
  let out = String(rawText ?? '');
  out = out.replace(PRIVATE_KEY_BLOCK_RE, '[REDACTED_PRIVATE_KEY]');
  out = out.replace(JWT_TOKEN_RE, '[REDACTED_JWT]');
  out = out.replace(GOOGLE_ACCESS_TOKEN_RE, '[REDACTED_TOKEN]');
  out = out.replace(BEARER_TOKEN_RE, 'Bearer [REDACTED_TOKEN]');

  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length < 8) continue;
    if (out.includes(secret)) {
      out = out.split(secret).join('[REDACTED]');
    }
    const normalized = secret.replace(/\\n/g, '\n');
    if (normalized !== secret && out.includes(normalized)) {
      out = out.split(normalized).join('[REDACTED]');
    }
    for (const line of normalized.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length >= 16 && out.includes(trimmed)) {
        out = out.split(trimmed).join('[REDACTED]');
      }
    }
  }

  return out.replace(/\s+/g, ' ').trim();
}

async function readResponsePayload(res) {
  if (typeof res.text === 'function') {
    const raw = await res.text();
    if (!raw) return { data: null, raw: '' };
    try {
      return { data: JSON.parse(raw), raw };
    } catch {
      return { data: null, raw };
    }
  }
  if (typeof res.json === 'function') {
    try {
      const data = await res.json();
      return { data, raw: JSON.stringify(data) };
    } catch {
      return { data: null, raw: '' };
    }
  }
  return { data: null, raw: '' };
}

function extractApiErrorDetail(payload, secrets = []) {
  const data = payload?.data;
  const candidate =
    data?.error_description ||
    data?.error?.message ||
    (typeof data?.error === 'string' ? data.error : '') ||
    payload?.raw ||
    'Unknown API error';
  return sanitizeSecretText(String(candidate).slice(0, 300), secrets) || 'Unknown API error';
}

function formatUtcDate(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildUtcDateRange(days, now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  return {
    startDate: formatUtcDate(start),
    endDate: formatUtcDate(end),
  };
}

function parseUtcDayStartMs(input) {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate());
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dateOnlyMatch) {
      return Date.UTC(
        Number(dateOnlyMatch[1]),
        Number(dateOnlyMatch[2]) - 1,
        Number(dateOnlyMatch[3]),
      );
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
  }
  if (typeof input === 'number' && Number.isFinite(input)) {
    const parsed = new Date(input);
    if (Number.isNaN(parsed.getTime())) return null;
    return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
  }
  return null;
}

/**
 * Computes whole UTC days elapsed since launchDateIso (clamped to >= 0).
 */
export function computePilotDaysElapsed(now = new Date(), launchDateIso = PILOT_LAUNCH_DATE) {
  const nowUtcMs = parseUtcDayStartMs(now);
  const launchUtcMs = parseUtcDayStartMs(launchDateIso);
  if (nowUtcMs === null || launchUtcMs === null) {
    return DEFAULT_PILOT_DAYS_ELAPSED;
  }
  const diffDays = Math.floor((nowUtcMs - launchUtcMs) / MS_PER_UTC_DAY);
  return Math.max(0, diffDays);
}

function resolveSiteBasePath(siteUrl = DEFAULT_GSC_SITE_URL, pathPrefix = '') {
  let pathname = '/';
  const rawSite = String(siteUrl ?? '').trim();
  if (/^https?:\/\//i.test(rawSite)) {
    try {
      pathname = new URL(rawSite).pathname || '/';
    } catch {
      pathname = '/';
    }
  } else if (rawSite.startsWith('/')) {
    pathname = rawSite;
  }

  const trimmedSitePath = pathname.replace(/^\/+|\/+$/g, '');
  if (trimmedSitePath) {
    return `/${trimmedSitePath}/`;
  }

  const cleanPrefix = normalizePathPrefix(pathPrefix);
  if (cleanPrefix) {
    const trimmedPrefix = cleanPrefix.replace(/^\/+|\/+$/g, '');
    if (trimmedPrefix) {
      return `/${trimmedPrefix}/`;
    }
  }

  return '/';
}

/**
 * Detects potential localhost/dev GA4 traffic contamination when siteUrl has a non-root base path
 * (e.g., `/pin2pin-global/`) by flagging topPages paths that do not start with that base path.
 */
export function detectLocalDevTraffic(ga4, siteUrl = DEFAULT_GSC_SITE_URL, pathPrefix = '') {
  const basePath = resolveSiteBasePath(siteUrl, pathPrefix);
  if (basePath === '/' || !ga4 || !Array.isArray(ga4.topPages)) {
    return { suspiciousPages: [], suspiciousViews: 0, basePath };
  }

  const basePathNoSlash = basePath.slice(0, -1);
  const suspiciousPages = [];
  let suspiciousViews = 0;

  for (const entry of ga4.topPages) {
    const rawPath = String(entry?.pagePath ?? '').trim();
    if (!rawPath) continue;

    const matchesBase =
      rawPath === basePathNoSlash ||
      rawPath.startsWith(basePath) ||
      rawPath.startsWith(`${basePathNoSlash}?`) ||
      rawPath.startsWith(`${basePathNoSlash}#`);

    if (!matchesBase) {
      const views = toFiniteNumber(entry?.screenPageViews, 0);
      suspiciousPages.push({
        pagePath: rawPath,
        screenPageViews: views,
        activeUsers: toFiniteNumber(entry?.activeUsers, 0),
        sessions: toFiniteNumber(entry?.sessions, 0),
      });
      suspiciousViews += views;
    }
  }

  return {
    suspiciousPages,
    suspiciousViews,
    basePath,
  };
}

function parseQuotedValue(raw, quoteChar) {
  let result = '';
  let i = 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (quoteChar === '"' && ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === 'n') result += '\n';
      else if (next === 'r') result += '\r';
      else if (next === 't') result += '\t';
      else if (next === '"') result += '"';
      else if (next === '\\') result += '\\';
      else result += next;
      i += 2;
      continue;
    }
    if (ch === quoteChar) {
      return result;
    }
    result += ch;
    i += 1;
  }
  return result;
}

/**
 * Parses KEY=VALUE dotenv text, stripping BOM, comments, quotes, export prefix, and CR/LF.
 */
export function parseDotEnv(text) {
  const result = {};
  if (typeof text !== 'string' || text.length === 0) return result;

  const cleaned = text.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r\n|\n|\r/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const strippedExport = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const eqIndex = strippedExport.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = strippedExport.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    const rawValue = strippedExport.slice(eqIndex + 1).trim();
    if (!rawValue) {
      result[key] = '';
      continue;
    }

    if (rawValue[0] === '"' || rawValue[0] === "'") {
      result[key] = parseQuotedValue(rawValue, rawValue[0]);
      continue;
    }

    const commentMatch = rawValue.match(/\s+#/);
    const unquoted = commentMatch ? rawValue.slice(0, commentMatch.index).trim() : rawValue.trim();
    result[key] = unquoted;
  }

  return result;
}

function getTelemetryEnvFileCandidates(cwd) {
  return [
    path.join(cwd, 'scripts', '.env.telemetry.local'),
    path.join(cwd, '.env.telemetry.local'),
  ];
}

function readTelemetryEnvFiles(cwd) {
  const fileEnv = {};
  for (const candidate of getTelemetryEnvFileCandidates(cwd)) {
    if (fs.existsSync(candidate)) {
      const content = fs.readFileSync(candidate, 'utf8');
      Object.assign(fileEnv, parseDotEnv(content));
    }
  }
  return fileEnv;
}

function pickEnvValue(env, fileEnv, keys) {
  for (const k of keys) {
    const val = env?.[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  for (const k of keys) {
    const val = fileEnv[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function readExpectedUrlsFromManifest(cwd) {
  try {
    const manifestPath = path.join(cwd, 'data', 'pilot-manifest.json');
    if (!fs.existsSync(manifestPath)) return DEFAULT_SITEMAP_EXPECTED_URLS;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const total = manifest?.page_budget?.total_en_pages;
    return toPositiveInt(total, DEFAULT_SITEMAP_EXPECTED_URLS);
  } catch {
    return DEFAULT_SITEMAP_EXPECTED_URLS;
  }
}

/**
 * Loads optional gitignored .env.telemetry.local with process env vars taking strict precedence.
 */
export function loadTelemetryConfig({ cwd = process.cwd(), env = process.env } = {}) {
  const fileEnv = readTelemetryEnvFiles(cwd);
  const pick = (keys) => pickEnvValue(env, fileEnv, keys);

  const keyPath = pick(['PIN2PIN_GCP_SA_KEY_PATH', 'GOOGLE_APPLICATION_CREDENTIALS']);
  const ga4PropertyId = normalizePropertyId(pick(['PIN2PIN_GA4_PROPERTY_ID']));
  const gscSiteUrl = pick(['PIN2PIN_GSC_SITE_URL']) || DEFAULT_GSC_SITE_URL;
  const gscPathPrefix = normalizePathPrefix(pick(['PIN2PIN_GSC_PATH_PREFIX']));
  const days = toPositiveInt(
    pick(['PIN2PIN_TELEMETRY_DAYS', 'PIN2PIN_GA4_DAYS']),
    DEFAULT_TELEMETRY_DAYS,
  );
  const manifestExpected = readExpectedUrlsFromManifest(cwd);
  const sitemapExpectedUrls = toPositiveInt(
    pick(['PIN2PIN_SITEMAP_EXPECTED_URLS']),
    manifestExpected,
  );

  return {
    keyPath,
    ga4PropertyId,
    gscSiteUrl,
    gscPathPrefix,
    days,
    sitemapExpectedUrls,
  };
}

/**
 * Validates service account fields and creates an RS256-signed Google OAuth2 JWT assertion.
 */
export function createServiceAccountJwt(sa, scopes, nowSec = Math.floor(Date.now() / 1000)) {
  if (!sa || typeof sa !== 'object') {
    throw new Error('Invalid service account payload: expected an object.');
  }

  const clientEmail = typeof sa.client_email === 'string' ? sa.client_email.trim() : '';
  if (!clientEmail || !clientEmail.includes('@')) {
    throw new Error('Invalid service account payload: missing valid client_email.');
  }

  const rawPrivateKey = typeof sa.private_key === 'string' ? sa.private_key : '';
  const privateKeyPem = rawPrivateKey.replace(/\\n/g, '\n').trim();
  if (!privateKeyPem || !privateKeyPem.includes('PRIVATE KEY')) {
    throw new Error('Invalid service account payload: missing valid PEM private_key.');
  }

  const scopeStr = Array.isArray(scopes)
    ? scopes
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join(' ')
    : String(scopes || '')
        .trim()
        .replace(/\s+/g, ' ');

  if (!scopeStr) {
    throw new Error('OAuth2 scopes must be a non-empty string or array of scope strings.');
  }

  if (!Number.isFinite(nowSec)) {
    throw new Error('Invalid nowSec timestamp for JWT generation.');
  }

  const iat = Math.floor(nowSec);
  const exp = iat + 3600;

  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: clientEmail,
    scope: scopeStr,
    aud: OAUTH_TOKEN_URL,
    iat,
    exp,
  };

  const encodedHeader = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  try {
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign(privateKeyPem).toString('base64url');
    return `${signingInput}.${signature}`;
  } catch {
    throw new Error(
      'Failed to sign service account JWT with RSA-SHA256: verify private_key is a valid RSA PEM key.',
    );
  }
}

/**
 * Exchanges an RS256 service account JWT for a Google OAuth2 Bearer access token.
 */
export async function exchangeJwtForAccessToken(sa, scopes, fetchImpl = fetch) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl must be a function.');
  }

  const assertion = createServiceAccountJwt(sa, scopes);
  const secrets = [sa?.private_key, assertion];

  const formBody = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  let res;
  try {
    res = await fetchImpl(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody.toString(),
    });
  } catch (err) {
    const safeMsg = sanitizeSecretText(err?.message || 'Network error', secrets);
    throw new Error(`Google OAuth2 token request failed: ${safeMsg}`);
  }

  const payload = await readResponsePayload(res);
  if (!res.ok) {
    const safeDetail = extractApiErrorDetail(payload, secrets);
    const err = new Error(`Google OAuth2 token exchange failed (HTTP ${res.status}): ${safeDetail}`);
    err.status = res.status;
    throw err;
  }

  const accessToken = payload.data?.access_token;
  if (typeof accessToken !== 'string' || accessToken.trim().length === 0) {
    throw new Error('Google OAuth2 token exchange succeeded but response omitted access_token.');
  }

  return accessToken.trim();
}

function buildGa4Error(status, propertyId, detail) {
  let hint = '';
  if (status === 403) {
    hint =
      " Action required: grant the service account email 'Viewer' access in GA4 Admin > Property Access Management and ensure 'Google Analytics Data API' is enabled in Google Cloud Console.";
  } else if (status === 404) {
    hint =
      ' Action required: verify PIN2PIN_GA4_PROPERTY_ID is the numeric GA4 Property ID (GA4 Admin > Property Details), not the G-XXXXXXXX measurement ID.';
  }
  const err = new Error(
    `GA4 Data API HTTP ${status} for property ${propertyId}: ${detail}.${hint}`,
  );
  err.status = status;
  return err;
}

function mapGa4RowMetrics(row, metricHeaders, fallbackNames) {
  const values = Array.isArray(row?.metricValues) ? row.metricValues : [];
  const names =
    Array.isArray(metricHeaders) && metricHeaders.length > 0
      ? metricHeaders.map((h, idx) => h?.name || fallbackNames[idx])
      : fallbackNames;

  const metrics = {};
  for (let i = 0; i < fallbackNames.length; i += 1) {
    metrics[fallbackNames[i]] = 0;
  }
  for (let i = 0; i < values.length; i += 1) {
    const name = names[i];
    if (name) {
      metrics[name] = toFiniteNumber(values[i]?.value, 0);
    }
  }
  return metrics;
}

/**
 * Fetches GA4 Data API v1beta summary (totals, avg engagement seconds, channels,
 * top 5 countries, top 10 pages, and top 10 events).
 */
export async function fetchGa4Summary({ accessToken, propertyId, days = 7, fetchImpl = fetch } = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) {
    throw new Error('fetchGa4Summary requires a non-empty accessToken.');
  }
  const cleanPropertyId = normalizePropertyId(propertyId);
  if (!cleanPropertyId) {
    throw new Error('fetchGa4Summary requires a non-empty numeric GA4 propertyId.');
  }

  const safeDays = toPositiveInt(days, DEFAULT_TELEMETRY_DAYS);
  const dateRanges = [{ startDate: `${safeDays}daysAgo`, endDate: 'today' }];
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(cleanPropertyId)}:runReport`;
  const secrets = [accessToken];

  const runReport = async (body) => {
    let res;
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new Error(
        `GA4 Data API network failure: ${sanitizeSecretText(err?.message || 'Network error', secrets)}`,
      );
    }

    const payload = await readResponsePayload(res);
    if (!res.ok) {
      throw buildGa4Error(res.status, cleanPropertyId, extractApiErrorDetail(payload, secrets));
    }
    return payload.data || {};
  };

  const totalsData = await runReport({
    dateRanges,
    metrics: [
      { name: 'activeUsers' },
      { name: 'screenPageViews' },
      { name: 'sessions' },
      { name: 'eventCount' },
      { name: 'keyEvents' },
      { name: 'userEngagementDuration' },
    ],
  });

  const [channelsData, countriesData, pagesData, eventsData] = await Promise.all([
    runReport({
      dateRanges,
      dimensions: [{ name: 'sessionDefaultChannelGroup' }],
      metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'screenPageViews' }],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 10,
    }),
    runReport({
      dateRanges,
      dimensions: [{ name: 'country' }],
      metrics: [{ name: 'activeUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }],
      orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
      limit: 5,
    }),
    runReport({
      dateRanges,
      dimensions: [{ name: 'pagePath' }],
      metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }, { name: 'sessions' }],
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
      limit: 10,
    }),
    runReport({
      dateRanges,
      dimensions: [{ name: 'eventName' }],
      metrics: [{ name: 'eventCount' }],
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
      limit: 10,
    }),
  ]);

  const totalRow = totalsData.rows?.[0] || totalsData.totals?.[0] || null;
  const totals = mapGa4RowMetrics(totalRow, totalsData.metricHeaders, [
    'activeUsers',
    'screenPageViews',
    'sessions',
    'eventCount',
    'keyEvents',
    'userEngagementDuration',
  ]);
  const avgEngagementSec =
    totals.activeUsers > 0 ? round1(totals.userEngagementDuration / totals.activeUsers) : null;

  const channels = (Array.isArray(channelsData.rows) ? channelsData.rows : []).map((row) => {
    const m = mapGa4RowMetrics(row, channelsData.metricHeaders, [
      'sessions',
      'activeUsers',
      'screenPageViews',
    ]);
    return {
      channel: row?.dimensionValues?.[0]?.value || '(not set)',
      sessions: m.sessions,
      activeUsers: m.activeUsers,
      screenPageViews: m.screenPageViews,
    };
  });

  const topCountries = (Array.isArray(countriesData.rows) ? countriesData.rows : [])
    .slice(0, 5)
    .map((row) => {
      const m = mapGa4RowMetrics(row, countriesData.metricHeaders, [
        'activeUsers',
        'sessions',
        'screenPageViews',
      ]);
      return {
        country: row?.dimensionValues?.[0]?.value || '(not set)',
        activeUsers: m.activeUsers,
        sessions: m.sessions,
        screenPageViews: m.screenPageViews,
      };
    });

  const topPages = (Array.isArray(pagesData.rows) ? pagesData.rows : [])
    .slice(0, 10)
    .map((row) => {
      const m = mapGa4RowMetrics(row, pagesData.metricHeaders, [
        'screenPageViews',
        'activeUsers',
        'sessions',
      ]);
      return {
        pagePath: row?.dimensionValues?.[0]?.value || '/',
        screenPageViews: m.screenPageViews,
        activeUsers: m.activeUsers,
        sessions: m.sessions,
      };
    });

  const topEvents = (Array.isArray(eventsData.rows) ? eventsData.rows : [])
    .slice(0, 10)
    .map((row) => {
      const m = mapGa4RowMetrics(row, eventsData.metricHeaders, ['eventCount']);
      return {
        eventName: row?.dimensionValues?.[0]?.value || '(not set)',
        eventCount: m.eventCount,
      };
    });

  return {
    propertyId: cleanPropertyId,
    days: safeDays,
    dateRange: dateRanges[0],
    totals: {
      ...totals,
      avgEngagementSec,
    },
    channels,
    topCountries,
    topPages,
    topEvents,
  };
}

function buildGscError(status, siteUrl, detail) {
  let hint = '';
  if (status === 403) {
    hint =
      " Action required: add the service account email in Google Search Console > Settings > Users and permissions (Restricted or Full) and ensure 'Google Search Console API' is enabled in Google Cloud Console.";
  } else if (status === 404) {
    hint =
      ' Action required: verify PIN2PIN_GSC_SITE_URL matches the exact verified property (URL-prefix with trailing slash or sc-domain:<domain>).';
  }
  const err = new Error(
    `Google Search Console API HTTP ${status} for site ${siteUrl}: ${detail}.${hint}`,
  );
  err.status = status;
  return err;
}

function normalizeSitemaps(rawList, pathPrefix = '') {
  const mapped = (Array.isArray(rawList) ? rawList : []).map((sm) => {
    const contents = Array.isArray(sm?.contents) ? sm.contents : [];
    const webContents = contents.filter((c) => !c?.type || c.type === 'web');
    const targetContents = webContents.length > 0 ? webContents : contents;

    let submitted = 0;
    let indexedSum = 0;
    let hasIndexed = false;

    for (const entry of targetContents) {
      submitted += toFiniteNumber(entry?.submitted, 0);
      if (entry?.indexed !== undefined && entry?.indexed !== null && entry?.indexed !== '') {
        indexedSum += toFiniteNumber(entry.indexed, 0);
        hasIndexed = true;
      }
    }

    return {
      path: sm?.path || '',
      isSitemapsIndex: Boolean(sm?.isSitemapsIndex),
      isPending: Boolean(sm?.isPending),
      lastSubmitted: sm?.lastSubmitted || null,
      lastDownloaded: sm?.lastDownloaded || null,
      warnings: toFiniteNumber(sm?.warnings, 0),
      errors: toFiniteNumber(sm?.errors, 0),
      submitted,
      indexed: hasIndexed ? indexedSum : null,
    };
  });

  const cleanPrefix = normalizePathPrefix(pathPrefix);
  const sitemaps = cleanPrefix
    ? mapped.filter((sm) => sm.path.includes(cleanPrefix))
    : mapped;

  const indexMaps = sitemaps.filter((s) => s.isSitemapsIndex);
  const childMaps = sitemaps.filter((s) => !s.isSitemapsIndex);

  let aggregatePool = sitemaps;
  if (indexMaps.length > 0 && childMaps.length > 0) {
    const indexSubmitted = indexMaps.reduce((a, s) => a + s.submitted, 0);
    const childSubmitted = childMaps.reduce((a, s) => a + s.submitted, 0);
    aggregatePool = childSubmitted >= indexSubmitted ? childMaps : indexMaps;
  }

  const submitted = aggregatePool.reduce((a, s) => a + s.submitted, 0);
  const hasIndexedCount = aggregatePool.some((s) => s.indexed !== null);
  const indexed = hasIndexedCount
    ? aggregatePool.reduce((a, s) => a + (s.indexed ?? 0), 0)
    : null;
  const pendingCount = sitemaps.filter((s) => s.isPending).length;
  const warnings = sitemaps.reduce((a, s) => a + s.warnings, 0);
  const errors = sitemaps.reduce((a, s) => a + s.errors, 0);

  return {
    sitemaps,
    sitemapTotals: {
      count: sitemaps.length,
      pendingCount,
      submitted,
      indexed,
      hasIndexedCount,
      warnings,
      errors,
    },
  };
}

/**
 * Fetches Google Search Console sitemaps (including isPending), searchAnalytics totals,
 * top 10 queries, top 10 pages, and optional URL Inspection API result.
 */
export async function fetchGscSummary({
  accessToken,
  siteUrl,
  days = DEFAULT_GSC_DAYS,
  pathPrefix = '',
  inspectUrl = null,
  fetchImpl = fetch,
} = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) {
    throw new Error('fetchGscSummary requires a non-empty accessToken.');
  }
  const cleanSiteUrl = String(siteUrl || '').trim();
  if (!cleanSiteUrl) {
    throw new Error('fetchGscSummary requires a non-empty siteUrl.');
  }

  const cleanPrefix = normalizePathPrefix(pathPrefix);
  const safeDays = toPositiveInt(days, DEFAULT_GSC_DAYS);
  const dateRange = buildUtcDateRange(safeDays);
  const encodedSite = encodeURIComponent(cleanSiteUrl);
  const secrets = [accessToken];

  const requestJson = async (url, { method = 'GET', body } = {}) => {
    let res;
    try {
      const headers = { Authorization: `Bearer ${accessToken}` };
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      res = await fetchImpl(url, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (err) {
      throw new Error(
        `Google Search Console API network failure: ${sanitizeSecretText(
          err?.message || 'Network error',
          secrets,
        )}`,
      );
    }

    const payload = await readResponsePayload(res);
    if (!res.ok) {
      throw buildGscError(res.status, cleanSiteUrl, extractApiErrorDetail(payload, secrets));
    }
    return payload.data || {};
  };

  const sitemapsUrl = `https://www.googleapis.com/webmasters/v3/sites/${encodedSite}/sitemaps`;
  const analyticsUrl = `https://www.googleapis.com/webmasters/v3/sites/${encodedSite}/searchAnalytics/query`;
  const inspectEndpoint = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';

  const sitemapsRaw = await requestJson(sitemapsUrl, { method: 'GET' });

  const prefixFilter = cleanPrefix
    ? {
        dimensionFilterGroups: [
          {
            filters: [
              {
                dimension: 'page',
                operator: 'contains',
                expression: cleanPrefix,
              },
            ],
          },
        ],
      }
    : {};

  const pendingCalls = [
    requestJson(analyticsUrl, {
      method: 'POST',
      body: {
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        rowLimit: 1,
        ...prefixFilter,
      },
    }),
    requestJson(analyticsUrl, {
      method: 'POST',
      body: {
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        dimensions: ['query'],
        rowLimit: 10,
        ...prefixFilter,
      },
    }),
    requestJson(analyticsUrl, {
      method: 'POST',
      body: {
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        dimensions: ['page'],
        rowLimit: 10,
        ...prefixFilter,
      },
    }),
  ];

  const shouldInspect = typeof inspectUrl === 'string' && inspectUrl.trim().length > 0;
  if (shouldInspect) {
    pendingCalls.push(
      requestJson(inspectEndpoint, {
        method: 'POST',
        body: {
          inspectionUrl: inspectUrl.trim(),
          siteUrl: cleanSiteUrl,
        },
      }),
    );
  }

  const [totalsRaw, queriesRaw, pagesRaw, inspectRaw] = await Promise.all(pendingCalls);
  const { sitemaps, sitemapTotals } = normalizeSitemaps(sitemapsRaw.sitemap, cleanPrefix);

  const totalRow = totalsRaw?.rows?.[0] || {};
  const totals = {
    clicks: toFiniteNumber(totalRow.clicks, 0),
    impressions: toFiniteNumber(totalRow.impressions, 0),
    ctr: toFiniteNumber(totalRow.ctr, 0),
    position: toFiniteNumber(totalRow.position, 0),
  };

  const topQueries = (Array.isArray(queriesRaw?.rows) ? queriesRaw.rows : [])
    .slice(0, 10)
    .map((r) => ({
      query: r?.keys?.[0] || '',
      clicks: toFiniteNumber(r?.clicks, 0),
      impressions: toFiniteNumber(r?.impressions, 0),
      ctr: toFiniteNumber(r?.ctr, 0),
      position: toFiniteNumber(r?.position, 0),
    }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);

  const topPages = (Array.isArray(pagesRaw?.rows) ? pagesRaw.rows : [])
    .slice(0, 10)
    .map((r) => ({
      page: r?.keys?.[0] || '',
      clicks: toFiniteNumber(r?.clicks, 0),
      impressions: toFiniteNumber(r?.impressions, 0),
      ctr: toFiniteNumber(r?.ctr, 0),
      position: toFiniteNumber(r?.position, 0),
    }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);

  let urlInspection = null;
  if (shouldInspect && inspectRaw) {
    const result = inspectRaw.inspectionResult || inspectRaw;
    const idx = result.indexStatusResult || {};
    urlInspection = {
      inspectionUrl: inspectUrl.trim(),
      verdict: idx.verdict || 'UNKNOWN',
      coverageState: idx.coverageState || 'UNKNOWN',
      robotsTxtState: idx.robotsTxtState || null,
      indexingState: idx.indexingState || null,
      pageFetchState: idx.pageFetchState || null,
      lastCrawlTime: idx.lastCrawlTime || null,
      googleCanonical: idx.googleCanonical || null,
      userCanonical: idx.userCanonical || null,
      crawledAs: idx.crawledAs || null,
      inspectionResultLink: result.inspectionResultLink || null,
    };
  }

  return {
    siteUrl: cleanSiteUrl,
    pathPrefix: cleanPrefix || null,
    days: safeDays,
    dateRange,
    sitemaps,
    sitemapTotals,
    submittedUrls: sitemapTotals.submitted,
    indexedUrls: sitemapTotals.indexed,
    totals,
    topQueries,
    topPages,
    urlInspection,
  };
}

/**
 * Evaluates Pin2Pin Global KPI gates aligned with docs/05-RISK-AND-KPI-AUDIT.md.
 */
export function evaluatePin2PinKpis({
  ga4 = null,
  gsc = null,
  submittedUrls = DEFAULT_SITEMAP_EXPECTED_URLS,
  pilotDaysElapsed = DEFAULT_PILOT_DAYS_ELAPSED,
  siteUrl = gsc?.siteUrl || DEFAULT_GSC_SITE_URL,
  pathPrefix = gsc?.pathPrefix || '',
} = {}) {
  const safePilotDays = toNonNegativeInt(pilotDaysElapsed, DEFAULT_PILOT_DAYS_ELAPSED);
  const localDevTraffic = detectLocalDevTraffic(ga4, siteUrl, pathPrefix);

  const gscSubmitted =
    typeof gsc?.sitemapTotals?.submitted === 'number' && gsc.sitemapTotals.submitted > 0
      ? gsc.sitemapTotals.submitted
      : typeof gsc?.submittedUrls === 'number' && gsc.submittedUrls > 0
        ? gsc.submittedUrls
        : null;

  const effectiveSubmitted =
    gscSubmitted !== null
      ? gscSubmitted
      : toPositiveInt(submittedUrls, DEFAULT_SITEMAP_EXPECTED_URLS);

  let indexedUrls = null;
  if (typeof gsc?.sitemapTotals?.indexed === 'number' && Number.isFinite(gsc.sitemapTotals.indexed)) {
    indexedUrls = gsc.sitemapTotals.indexed;
  } else if (typeof gsc?.indexedUrls === 'number' && Number.isFinite(gsc.indexedUrls)) {
    indexedUrls = gsc.indexedUrls;
  }

  const pendingSitemaps = toNonNegativeInt(gsc?.sitemapTotals?.pendingCount, 0);
  const indexRatePct =
    indexedUrls !== null && effectiveSubmitted > 0
      ? round1((indexedUrls / effectiveSubmitted) * 100)
      : null;

  let monthlyProjectedPv = null;
  let organicSharePct = null;
  let avgEngagementSec = null;

  if (ga4 && typeof ga4 === 'object') {
    const ga4Days = toPositiveInt(ga4.days, DEFAULT_TELEMETRY_DAYS);
    const pv = toFiniteNumber(ga4.totals?.screenPageViews, 0);
    monthlyProjectedPv = Math.round((pv / ga4Days) * 30);

    if (
      typeof ga4.totals?.avgEngagementSec === 'number' &&
      Number.isFinite(ga4.totals.avgEngagementSec)
    ) {
      avgEngagementSec = round1(ga4.totals.avgEngagementSec);
    }

    const channels = Array.isArray(ga4.channels) ? ga4.channels : [];
    const channelTotalSessions = channels.reduce(
      (acc, ch) => acc + toFiniteNumber(ch?.sessions, 0),
      0,
    );
    const totalSessions =
      toFiniteNumber(ga4.totals?.sessions, 0) > 0
        ? toFiniteNumber(ga4.totals.sessions, 0)
        : channelTotalSessions;

    const organicSessions = channels.reduce((acc, ch) => {
      const name = String(ch?.channel || '')
        .trim()
        .toLowerCase();
      if (name === 'organic search' || name === 'organic') {
        return acc + toFiniteNumber(ch?.sessions, 0);
      }
      return acc;
    }, 0);

    organicSharePct = totalSessions > 0 ? round1((organicSessions / totalSessions) * 100) : 0;
  }

  const reasons = [];
  let verdict = 'WAIT';

  if (indexRatePct === null) {
    if (safePilotDays >= 21 && (pendingSitemaps > 0 || Boolean(gsc))) {
      verdict = 'FREEZE';
      if (pendingSitemaps > 0) {
        reasons.push(
          `파일럿 ${safePilotDays}일차에도 GSC 사이트맵 ${pendingSitemaps}건이 처리 대기(isPending) 상태로 색인 집계가 보고되지 않았습니다(예상 제출 ${effectiveSubmitted}개). 21일차 게이트에 따라 신규 증축을 자동 동결(FREEZE)하고 사이트맵 재제출 및 핵심 허브 색인 요청을 우선 점검하세요.`,
        );
      } else {
        reasons.push(
          `파일럿 ${safePilotDays}일차에도 GSC 사이트맵 색인 수치가 보고되지 않았습니다(기준 제출 ${effectiveSubmitted}개). 21일차 게이트에 따라 신규 증축을 자동 동결(FREEZE)하고 --inspect <url>로 대표 페이지 색인 상태를 점검하세요.`,
        );
      }
    } else {
      verdict = 'WAIT';
      if (pendingSitemaps > 0) {
        reasons.push(
          `GSC 사이트맵 ${pendingSitemaps}건이 처리 대기(isPending) 상태이며 색인 집계가 아직 보고되지 않았습니다(예상 제출 ${effectiveSubmitted}개, 파일럿 ${safePilotDays}일차). --inspect <url>로 핵심 페이지 색인 상태를 병행 확인하세요.`,
        );
      } else {
        reasons.push(
          `GSC 사이트맵 색인 수치가 아직 보고되지 않았습니다(기준 제출 ${effectiveSubmitted}개, 파일럿 ${safePilotDays}일차). --inspect <url>로 대표 부품·비교 URL을 직접 점검하세요.`,
        );
      }
    }
  } else if (indexRatePct >= 80) {
    verdict = 'GO';
    reasons.push(
      `GSC 색인율 ${indexRatePct}% (${indexedUrls}/${effectiveSubmitted})로 21일차 GO 기준(80% 이상)을 달성했습니다. 다음 Drip-Feed 배치 및 다국어(JA/DE/KO) 확장이 가능합니다.`,
    );
  } else if (safePilotDays >= 21 && indexRatePct < 50) {
    verdict = 'FREEZE';
    reasons.push(
      `파일럿 ${safePilotDays}일차 색인율 ${indexRatePct}% (${indexedUrls}/${effectiveSubmitted})로 위험 임계치(50% 미만)에 해당합니다. 신규 증축을 즉시 중단하고 미색인 URL 30건 분석 및 유사 vs 페이지 noindex 보강을 실행하세요.`,
    );
  } else if (safePilotDays < 21) {
    verdict = 'WAIT';
    reasons.push(
      `파일럿 관찰 기간 진행 중(${safePilotDays}/21일차, 현재 색인율 ${indexRatePct}% · ${indexedUrls}/${effectiveSubmitted}). 21일차 게이트(80% 이상 GO / 50% 미만 FREEZE)까지 추이를 관찰합니다.`,
    );
  } else {
    verdict = 'WAIT';
    reasons.push(
      `파일럿 ${safePilotDays}일차 색인율 ${indexRatePct}% (${indexedUrls}/${effectiveSubmitted})로 주의(Hold, 50–79%) 구간입니다. 핀맵·계산기·실무 주의사항 정보이득 보강 후 재평가하세요.`,
    );
  }

  if (gsc) {
    const clicks = toFiniteNumber(gsc.totals?.clicks, 0);
    const impressions = toFiniteNumber(gsc.totals?.impressions, 0);
    reasons.push(
      `GSC 최근 ${gsc.days}일 검색 성과: 클릭 ${clicks.toLocaleString('en-US')}회 · 노출 ${impressions.toLocaleString('en-US')}회 · 사이트맵 ${gsc.sitemapTotals?.count ?? 0}건(대기 ${pendingSitemaps}건).`,
    );
  }

  if (monthlyProjectedPv !== null) {
    const pvStatus =
      monthlyProjectedPv >= 50000
        ? '6개월차 Go 기준(월 50,000 PV) 충족'
        : monthlyProjectedPv >= 25000
          ? '3개월차 기본 시나리오(월 25,000 PV) 충족'
          : monthlyProjectedPv >= 4000
            ? '1개월차 기본 시나리오(월 4,000 PV) 충족'
            : '초기 램프업 구간(1개월차 기본 목표 월 4,000 PV 대비 성장 필요)';
    reasons.push(
      `월간 추정 PV ${monthlyProjectedPv.toLocaleString('en-US')} (${pvStatus}; 6개월차 게이트: Go >=50,000 PV & 색인율 >=75% & 월 매출 >=$800 / Kill <5,000 PV & 색인율 <40%).`,
    );
  } else {
    reasons.push(
      `GA4 미연동으로 월간 추정 PV·참여 시간은 생략되었습니다(.env.telemetry.local에 ${DEFAULT_GA4_MEASUREMENT_ID}의 숫자형 PIN2PIN_GA4_PROPERTY_ID를 추가하면 언제든 즉시 연동됩니다).`,
    );
  }

  if (avgEngagementSec !== null) {
    const engLabel =
      avgEngagementSec >= 90 ? '정상(Go >=90초)' : avgEngagementSec >= 45 ? '주의(Hold 45–89초)' : '위험(<45초)';
    reasons.push(`GA4 평균 참여 시간: ${avgEngagementSec}초 (${engLabel}).`);
  }

  if (organicSharePct !== null) {
    reasons.push(`GA4 오가닉 검색(Organic Search) 세션 비중: ${organicSharePct}%.`);
  }

  if (localDevTraffic.suspiciousViews > 0) {
    const samplePaths = localDevTraffic.suspiciousPages
      .slice(0, 3)
      .map((p) => `\`${p.pagePath}\``)
      .join(', ');
    reasons.push(
      `GA4 로컬 개발 트래픽 혼입 감지: 기준 경로(\`${localDevTraffic.basePath}\`) 외 ${localDevTraffic.suspiciousPages.length}개 경로에서 ${localDevTraffic.suspiciousViews.toLocaleString('en-US')} PV 발생(${samplePaths}). localhost 테스트 유입 및 호스트 가드를 점검하세요.`,
    );
  }

  return {
    verdict,
    pilotDaysElapsed: safePilotDays,
    indexRatePct,
    monthlyProjectedPv,
    organicSharePct,
    avgEngagementSec,
    pendingSitemaps,
    localDevTraffic,
    reasons,
  };
}

function fmtInt(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'N/A';
  return Math.round(Number(value)).toLocaleString('en-US');
}

function fmtPct(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'N/A';
  return `${round1(Number(value))}%`;
}

function fmtRatioPct(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'N/A';
  return `${(Number(value) * 100).toFixed(2)}%`;
}

function fmtDecimal(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'N/A';
  return Number(value).toFixed(digits);
}

function fmtSec(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'N/A';
  return `${round1(Number(value))}초`;
}

function escapeCell(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

/**
 * Formats a Korean Markdown telemetry report with Pin2Pin KPI tables and verdict.
 */
export function formatMarkdownReport({
  ga4 = null,
  gsc = null,
  gate = null,
  siteUrl = DEFAULT_GSC_SITE_URL,
  pathPrefix = '',
  propertyId = '',
  days = DEFAULT_TELEMETRY_DAYS,
  gscDays = DEFAULT_GSC_DAYS,
  errors = [],
} = {}) {
  const effectiveGate = gate || evaluatePin2PinKpis({ ga4, gsc, siteUrl, pathPrefix });
  const localDevTraffic =
    effectiveGate.localDevTraffic || detectLocalDevTraffic(ga4, siteUrl, pathPrefix);
  const effectivePilotDays = effectiveGate.pilotDaysElapsed ?? DEFAULT_PILOT_DAYS_ELAPSED;
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const lines = [];

  lines.push('# Pin2Pin Global — 헤드리스 텔레메트리 리포트');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| :--- | :--- |');
  lines.push(`| **대상 사이트 (GSC)** | \`${escapeCell(siteUrl || DEFAULT_GSC_SITE_URL)}\` |`);
  if (pathPrefix) {
    lines.push(`| **GSC 경로 필터** | \`${escapeCell(pathPrefix)}\` |`);
  }
  lines.push(
    `| **GA4 속성 ID** | ${propertyId ? `\`${escapeCell(propertyId)}\`` : `미설정 (선택 항목 · \`${DEFAULT_GA4_MEASUREMENT_ID}\`)`} |`,
  );
  lines.push(
    `| **파일럿 경과 일수** | D+${fmtInt(effectivePilotDays)} (런칭 \`${PILOT_LAUNCH_DATE}\` 기준 · D+21 게이트) |`,
  );
  lines.push(
    `| **조회 기간** | GSC 최근 ${fmtInt(gsc?.days ?? gscDays)}일${ga4 ? ` · GA4 최근 ${fmtInt(ga4.days ?? days)}일` : ' · GA4 생략(미설정)'} |`,
  );
  lines.push(`| **생성 시각 (UTC)** | \`${nowIso}\` |`);
  lines.push('');

  lines.push('### Pin2Pin KPI 게이트 판정 (`docs/05-RISK-AND-KPI-AUDIT.md`)');
  lines.push('');
  lines.push('| 지표 | 현재 수치 | 기준선 |');
  lines.push('| :--- | :---: | :--- |');
  lines.push(
    `| **파일럿 게이트 판정** | **${escapeCell(effectiveGate.verdict)}** | 21일차 색인율 >=80% GO · 50–79% WAIT · <50% FREEZE |`,
  );
  lines.push(
    `| **GSC 색인율** | ${fmtPct(effectiveGate.indexRatePct)} | 제출 ${fmtInt(gsc?.sitemapTotals?.submitted ?? gsc?.submittedUrls)} / 색인 ${fmtInt(gsc?.sitemapTotals?.indexed ?? gsc?.indexedUrls)} (대기 ${fmtInt(effectiveGate.pendingSitemaps)}건) |`,
  );
  lines.push(
    `| **월간 추정 PV (30일 환산)** | ${fmtInt(effectiveGate.monthlyProjectedPv)} | 1개월차 기본 4,000 · 3개월차 25,000 · 6개월차 Go >=50,000 |`,
  );
  lines.push(
    `| **GA4 평균 참여 시간** | ${fmtSec(effectiveGate.avgEngagementSec)} | 정상 >=90초 · 주의 45–89초 · 위험 <35초 |`,
  );
  lines.push(
    `| **오가닉 검색 비중** | ${fmtPct(effectiveGate.organicSharePct)} | GA4 Organic Search 세션 비율 |`,
  );
  lines.push('');

  for (const reason of effectiveGate.reasons || []) {
    lines.push(`- ${reason}`);
  }
  lines.push('');

  if (Array.isArray(errors) && errors.length > 0) {
    lines.push('### 수집 경고 및 오류');
    lines.push('');
    for (const errMsg of errors) {
      lines.push(`- ${escapeCell(errMsg)}`);
    }
    lines.push('');
  }

  lines.push('### Google Search Console (GSC) 요약');
  lines.push('');
  if (!gsc) {
    lines.push('GSC 데이터가 수집되지 않았습니다. `PIN2PIN_GSC_SITE_URL`과 서비스 계정 권한을 확인하세요.');
    lines.push('');
  } else {
    lines.push('| 클릭수 | 노출수 | 평균 CTR | 평균 게재순위 | 사이트맵 수 | 대기(`isPending`) | 제출 URL | 색인 URL |');
    lines.push('| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
    lines.push(
      `| ${fmtInt(gsc.totals?.clicks)} | ${fmtInt(gsc.totals?.impressions)} | ${fmtRatioPct(gsc.totals?.ctr)} | ${fmtDecimal(gsc.totals?.position, 1)} | ${fmtInt(gsc.sitemapTotals?.count)} | ${fmtInt(gsc.sitemapTotals?.pendingCount)} | ${fmtInt(gsc.sitemapTotals?.submitted)} | ${fmtInt(gsc.sitemapTotals?.indexed)} |`,
    );
    lines.push('');

    if (Array.isArray(gsc.sitemaps) && gsc.sitemaps.length > 0) {
      lines.push('#### 사이트맵 현황');
      lines.push('');
      lines.push('| 사이트맵 | 상태 | 제출 | 색인 | 경고 | 오류 | 최종 다운로드 |');
      lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :--- |');
      for (const sm of gsc.sitemaps) {
        const stateLabel = sm.isPending ? '대기(Pending)' : '처리됨(OK)';
        lines.push(
          `| \`${escapeCell(sm.path)}\` | ${stateLabel} | ${fmtInt(sm.submitted)} | ${fmtInt(sm.indexed)} | ${fmtInt(sm.warnings)} | ${fmtInt(sm.errors)} | ${escapeCell(sm.lastDownloaded || 'N/A')} |`,
        );
      }
      lines.push('');
    } else {
      lines.push('등록된 사이트맵이 없거나 경로 필터와 일치하는 사이트맵이 없습니다.');
      lines.push('');
    }

    if (Array.isArray(gsc.topQueries) && gsc.topQueries.length > 0) {
      lines.push('#### 상위 10개 검색어');
      lines.push('');
      lines.push('| 검색어 | 클릭 | 노출 | CTR | 평균 순위 |');
      lines.push('| :--- | :---: | :---: | :---: | :---: |');
      for (const q of gsc.topQueries) {
        lines.push(
          `| ${escapeCell(q.query)} | ${fmtInt(q.clicks)} | ${fmtInt(q.impressions)} | ${fmtRatioPct(q.ctr)} | ${fmtDecimal(q.position, 1)} |`,
        );
      }
      lines.push('');
    }

    if (Array.isArray(gsc.topPages) && gsc.topPages.length > 0) {
      lines.push('#### 상위 10개 노출 페이지');
      lines.push('');
      lines.push('| URL | 클릭 | 노출 | CTR | 평균 순위 |');
      lines.push('| :--- | :---: | :---: | :---: | :---: |');
      for (const p of gsc.topPages) {
        lines.push(
          `| \`${escapeCell(p.page)}\` | ${fmtInt(p.clicks)} | ${fmtInt(p.impressions)} | ${fmtRatioPct(p.ctr)} | ${fmtDecimal(p.position, 1)} |`,
        );
      }
      lines.push('');
    }

    if (gsc.urlInspection) {
      const ui = gsc.urlInspection;
      lines.push('#### URL 색인 검사 결과');
      lines.push('');
      lines.push('| 항목 | 상태 |');
      lines.push('| :--- | :--- |');
      lines.push(`| **검사 URL** | \`${escapeCell(ui.inspectionUrl)}\` |`);
      lines.push(`| **판정 (verdict)** | ${escapeCell(ui.verdict)} |`);
      lines.push(`| **색인 상태 (coverageState)** | ${escapeCell(ui.coverageState)} |`);
      lines.push(
        `| **robots.txt / 색인 허용** | ${escapeCell(ui.robotsTxtState || 'N/A')} / ${escapeCell(ui.indexingState || 'N/A')} |`,
      );
      lines.push(`| **최근 크롤링 시각** | ${escapeCell(ui.lastCrawlTime || 'N/A')} |`);
      lines.push(`| **Google 선택 표준 URL** | \`${escapeCell(ui.googleCanonical || 'N/A')}\` |`);
      lines.push('');
    }
  }

  lines.push('### GA4 트래픽 요약');
  lines.push('');
  if (!propertyId && !ga4) {
    lines.push(
      `GA4 속성 ID(\`PIN2PIN_GA4_PROPERTY_ID\`)가 미설정되어 GA4 조회를 오류 없이 생략했습니다. \`${DEFAULT_GA4_MEASUREMENT_ID}\`의 숫자형 GA4 속성 ID를 \`.env.telemetry.local\`에 추가하면 언제든 즉시 연동됩니다.`,
    );
    lines.push('');
  } else if (!ga4) {
    lines.push('GA4 데이터가 수집되지 않았습니다. `PIN2PIN_GA4_PROPERTY_ID`와 서비스 계정 뷰어 권한을 확인하세요.');
    lines.push('');
  } else {
    lines.push('| 활성 사용자 | 페이지뷰 (PV) | 세션 | 평균 참여 시간 | 전체 이벤트 | 주요 이벤트 |');
    lines.push('| :---: | :---: | :---: | :---: | :---: | :---: |');
    lines.push(
      `| ${fmtInt(ga4.totals?.activeUsers)} | ${fmtInt(ga4.totals?.screenPageViews)} | ${fmtInt(ga4.totals?.sessions)} | ${fmtSec(ga4.totals?.avgEngagementSec)} | ${fmtInt(ga4.totals?.eventCount)} | ${fmtInt(ga4.totals?.keyEvents)} |`,
    );
    lines.push('');

    if (localDevTraffic.suspiciousViews > 0) {
      const samplePaths = localDevTraffic.suspiciousPages
        .slice(0, 3)
        .map((p) => `\`${escapeCell(p.pagePath)}\``)
        .join(', ');
      lines.push(
        `- **로컬 개발 트래픽 혼입 경고** – 기준 경로(\`${escapeCell(localDevTraffic.basePath)}\`) 외 ${fmtInt(localDevTraffic.suspiciousPages.length)}개 경로에서 ${fmtInt(localDevTraffic.suspiciousViews)} PV가 감지되었습니다(${samplePaths}). 프로덕션 호스트 외 GA4 전송 차단 상태를 확인하세요.`,
      );
      lines.push('');
    }

    if (Array.isArray(ga4.channels) && ga4.channels.length > 0) {
      lines.push('#### 유입 채널별 현황');
      lines.push('');
      lines.push('| 채널 그룹 | 세션 | 활성 사용자 | 페이지뷰 |');
      lines.push('| :--- | :---: | :---: | :---: |');
      for (const ch of ga4.channels) {
        lines.push(
          `| ${escapeCell(ch.channel)} | ${fmtInt(ch.sessions)} | ${fmtInt(ch.activeUsers)} | ${fmtInt(ch.screenPageViews)} |`,
        );
      }
      lines.push('');
    }

    if (Array.isArray(ga4.topCountries) && ga4.topCountries.length > 0) {
      lines.push('#### 상위 5개 국가');
      lines.push('');
      lines.push('| 국가 | 활성 사용자 | 세션 | 페이지뷰 |');
      lines.push('| :--- | :---: | :---: | :---: |');
      for (const c of ga4.topCountries) {
        lines.push(
          `| ${escapeCell(c.country)} | ${fmtInt(c.activeUsers)} | ${fmtInt(c.sessions)} | ${fmtInt(c.screenPageViews)} |`,
        );
      }
      lines.push('');
    }

    if (Array.isArray(ga4.topPages) && ga4.topPages.length > 0) {
      lines.push('#### 상위 10개 페이지');
      lines.push('');
      lines.push('| 페이지 경로 | 페이지뷰 | 활성 사용자 | 세션 |');
      lines.push('| :--- | :---: | :---: | :---: |');
      for (const p of ga4.topPages) {
        lines.push(
          `| \`${escapeCell(p.pagePath)}\` | ${fmtInt(p.screenPageViews)} | ${fmtInt(p.activeUsers)} | ${fmtInt(p.sessions)} |`,
        );
      }
      lines.push('');
    }

    if (Array.isArray(ga4.topEvents) && ga4.topEvents.length > 0) {
      lines.push('#### 상위 10개 이벤트');
      lines.push('');
      lines.push('| 이벤트명 | 발생 수 |');
      lines.push('| :--- | :---: |');
      for (const ev of ga4.topEvents) {
        lines.push(`| \`${escapeCell(ev.eventName)}\` | ${fmtInt(ev.eventCount)} |`);
      }
      lines.push('');
    }
  }

  lines.push('### 결론');
  lines.push('');
  if (effectiveGate.verdict === 'GO') {
    lines.push('파일럿 색인 목표(80% 이상)를 달성해 **GO** 판정입니다. 다음 배치 및 다국어 확장을 진행할 수 있습니다.');
  } else if (effectiveGate.verdict === 'FREEZE') {
    const freezeCause =
      effectiveGate.indexRatePct === null
        ? '21일차 이후 GSC 사이트맵 장기 미처리(색인 미집계)'
        : '21일차 색인율 50% 미만';
    lines.push(`${freezeCause}로 **FREEZE** 판정입니다. 신규 페이지 증축을 즉시 중단하고 사이트맵 재제출 및 미색인 URL 원인 보강을 우선 실행하세요.`);
  } else {
    lines.push('현재 **WAIT** 판정입니다. 21일차 파일럿 관찰 또는 사이트맵 색인 반영을 기다린 뒤 재점검하세요.');
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Parses CLI flags for scripts/telemetry-report.mjs.
 */
export function parseCliArgs(argv = process.argv.slice(2)) {
  const args = {
    doctor: false,
    strict: false,
    help: false,
    json: false,
    days: null,
    pilotDays: null,
    property: null,
    site: null,
    pathPrefix: null,
    inspect: null,
    out: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const readValue = (flagName, { allowEmpty = false } = {}) => {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) return token.slice(eqIdx + 1);
      if (i + 1 < argv.length && (allowEmpty || !argv[i + 1].startsWith('--'))) {
        if (argv[i + 1].startsWith('--')) {
          throw new Error(`Missing value for ${flagName}`);
        }
        i += 1;
        return argv[i];
      }
      throw new Error(`Missing value for ${flagName}`);
    };

    if (token === '--doctor') args.doctor = true;
    else if (token === '--strict') args.strict = true;
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--json') args.json = true;
    else if (token === '--days' || token.startsWith('--days=')) {
      args.days = toPositiveInt(readValue('--days'), null);
    } else if (token === '--pilot-days' || token.startsWith('--pilot-days=')) {
      args.pilotDays = toNonNegativeInt(readValue('--pilot-days'), null);
    } else if (token === '--property' || token.startsWith('--property=')) {
      args.property = normalizePropertyId(readValue('--property', { allowEmpty: true }));
    } else if (token === '--site' || token.startsWith('--site=')) {
      args.site = readValue('--site').trim();
    } else if (token === '--path-prefix' || token.startsWith('--path-prefix=')) {
      args.pathPrefix = normalizePathPrefix(readValue('--path-prefix', { allowEmpty: true }));
    } else if (token === '--inspect' || token.startsWith('--inspect=')) {
      args.inspect = readValue('--inspect').trim();
    } else if (token === '--out' || token.startsWith('--out=')) {
      args.out = readValue('--out').trim();
    }
  }

  return args;
}

function maskServiceAccountEmail(email) {
  if (typeof email !== 'string' || !email.includes('@')) return '[invalid]';
  const [local, domain] = email.split('@');
  if (domain && domain.endsWith('.iam.gserviceaccount.com')) {
    const prefix = local.length > 3 ? `${local.slice(0, 3)}***` : '***';
    return `${prefix}@${domain}`;
  }
  return '[redacted-email]';
}

/**
 * Runs non-destructive diagnostics on env vars and service account JSON without leaking secrets or local paths.
 */
export function runDoctorCheck({ cwd = process.cwd(), env = process.env, config = null } = {}) {
  const cfg = config || loadTelemetryConfig({ cwd, env });
  const checks = [];

  const envFilesFound = getTelemetryEnvFileCandidates(cwd)
    .filter((p) => fs.existsSync(p))
    .map((p) => path.relative(cwd, p).replace(/\\/g, '/'));

  checks.push({
    name: 'runtime',
    status: 'OK',
    detail: `Node.js ${process.version}, built-in node:crypto RS256 ready (zero npm dependencies)`,
  });

  checks.push({
    name: 'env_files',
    status: envFilesFound.length > 0 ? 'OK' : 'INFO',
    detail:
      envFilesFound.length > 0
        ? `Loaded local env file(s): ${envFilesFound.join(', ')}`
        : 'No local .env.telemetry.local file found (using process env / defaults)',
  });

  let keyOk = false;
  if (!cfg.keyPath) {
    checks.push({
      name: 'service_account_key',
      status: 'MISSING',
      detail: 'PIN2PIN_GCP_SA_KEY_PATH / GOOGLE_APPLICATION_CREDENTIALS is not set',
    });
  } else {
    const resolvedKeyPath = path.resolve(cwd, expandHomePath(cfg.keyPath));
    if (!fs.existsSync(resolvedKeyPath)) {
      checks.push({
        name: 'service_account_key',
        status: 'MISSING',
        detail: 'Configured key path does not exist on disk (path redacted)',
      });
    } else {
      try {
        const parsed = JSON.parse(fs.readFileSync(resolvedKeyPath, 'utf8'));
        const hasType = parsed?.type === 'service_account';
        const hasEmail = typeof parsed?.client_email === 'string' && parsed.client_email.includes('@');
        const hasPem =
          typeof parsed?.private_key === 'string' &&
          parsed.private_key.replace(/\\n/g, '\n').includes('PRIVATE KEY');

        if (hasEmail && hasPem) {
          keyOk = true;
          checks.push({
            name: 'service_account_key',
            status: hasType ? 'OK' : 'WARN',
            detail: `Valid JSON key file (service_account=${hasType}, client_email=${maskServiceAccountEmail(
              parsed.client_email,
            )}, private_key=present [redacted])`,
          });
        } else {
          checks.push({
            name: 'service_account_key',
            status: 'INVALID',
            detail: `Key JSON missing required fields (client_email=${hasEmail}, private_key=${hasPem})`,
          });
        }
      } catch {
        checks.push({
          name: 'service_account_key',
          status: 'INVALID',
          detail: 'Key file exists but is not valid JSON',
        });
      }
    }
  }

  let ga4Ok = false;
  if (!cfg.ga4PropertyId) {
    checks.push({
      name: 'ga4_property_id',
      status: 'INFO',
      detail: `PIN2PIN_GA4_PROPERTY_ID is unset (optional; GA4 skipped cleanly until numeric property ID for ${DEFAULT_GA4_MEASUREMENT_ID} is added)`,
    });
  } else if (/^G-/i.test(cfg.ga4PropertyId)) {
    checks.push({
      name: 'ga4_property_id',
      status: 'WARN',
      detail:
        'Value looks like a GA4 Measurement ID (G-...); GA4 Data API requires the numeric Property ID from Admin > Property Details',
    });
  } else if (!/^\d+$/.test(cfg.ga4PropertyId)) {
    checks.push({
      name: 'ga4_property_id',
      status: 'WARN',
      detail: 'PIN2PIN_GA4_PROPERTY_ID should be numeric',
    });
  } else {
    ga4Ok = true;
    checks.push({
      name: 'ga4_property_id',
      status: 'OK',
      detail: `Configured numeric GA4 property ID (${cfg.ga4PropertyId})`,
    });
  }

  const gscOk = Boolean(cfg.gscSiteUrl);
  checks.push({
    name: 'gsc_site_url',
    status: gscOk ? 'OK' : 'MISSING',
    detail: gscOk
      ? `Configured: ${cfg.gscSiteUrl}${cfg.gscPathPrefix ? ` (pathPrefix=${cfg.gscPathPrefix})` : ''}`
      : 'PIN2PIN_GSC_SITE_URL is not set',
  });

  const ready = keyOk && (ga4Ok || gscOk);
  return {
    ready,
    checks,
    configSummary: {
      hasKeyPath: Boolean(cfg.keyPath),
      hasGa4PropertyId: Boolean(cfg.ga4PropertyId),
      gscSiteUrl: cfg.gscSiteUrl,
      gscPathPrefix: cfg.gscPathPrefix || null,
      days: cfg.days,
      sitemapExpectedUrls: cfg.sitemapExpectedUrls,
    },
  };
}

function formatDoctorOutput(result) {
  const lines = ['[telemetry:doctor] Pin2Pin Global Headless Telemetry Diagnostics'];
  for (const check of result.checks) {
    lines.push(`  [${check.status}] ${check.name}: ${check.detail}`);
  }
  lines.push(
    result.ready
      ? '[telemetry:doctor] READY — run `npm run report:telemetry` to fetch live telemetry.'
      : '[telemetry:doctor] SETUP REQUIRED — configure PIN2PIN_GCP_SA_KEY_PATH in local gitignored .env.telemetry.local, then re-run `npm run report:telemetry:doctor`.',
  );
  return `${lines.join('\n')}\n`;
}

function loadServiceAccountFromFile(keyPath, cwd) {
  const resolved = path.resolve(cwd, expandHomePath(keyPath));
  if (!fs.existsSync(resolved)) {
    throw new Error(
      'Service account key file not found at configured path. Run `npm run report:telemetry:doctor`.',
    );
  }
  try {
    return JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch {
    throw new Error('Service account key file is not valid JSON.');
  }
}

function printUsage() {
  process.stdout.write(
    [
      'Usage: node scripts/telemetry-report.mjs [options]',
      '',
      'Options:',
      '  --doctor                 Verify env vars and service account JSON without printing secrets',
      '  --days <n>               Lookback window in days (default: GA4 7d, GSC 28d)',
      `  --pilot-days <n>         Pilot days elapsed for 21-day KPI gate (default: auto from ${PILOT_LAUNCH_DATE})`,
      '  --property <id>          Override PIN2PIN_GA4_PROPERTY_ID (numeric ID, or "none" to skip)',
      '  --site <url>             Override PIN2PIN_GSC_SITE_URL',
      '  --path-prefix <prefix>   Override PIN2PIN_GSC_PATH_PREFIX (e.g. /pin2pin-global/)',
      '  --inspect <url>          Inspect a specific URL via GSC URL Inspection API',
      '  --json                   Output structured JSON instead of Markdown',
      '  --out <path>             Write report output to a file path',
      '  --strict                 Exit non-zero from --doctor if setup is incomplete',
      '  --help, -h               Show this help message',
      '',
    ].join('\n'),
  );
}

export async function runCli(
  argv = process.argv.slice(2),
  { cwd = process.cwd(), env = process.env } = {},
) {
  const cli = parseCliArgs(argv);
  if (cli.help) {
    printUsage();
    return 0;
  }

  const fileEnv = readTelemetryEnvFiles(cwd);
  const config = loadTelemetryConfig({ cwd, env });
  const propertyId = cli.property !== null ? cli.property : config.ga4PropertyId;
  const siteUrl = cli.site !== null ? cli.site : config.gscSiteUrl;
  const pathPrefix = cli.pathPrefix !== null ? cli.pathPrefix : config.gscPathPrefix;
  const ga4Days = cli.days ?? config.days;
  const gscDays = cli.days ?? DEFAULT_GSC_DAYS;
  const pilotDaysElapsed =
    cli.pilotDays ??
    toNonNegativeInt(
      pickEnvValue(env, fileEnv, ['PIN2PIN_PILOT_DAYS_ELAPSED']),
      computePilotDaysElapsed(),
    );

  if (cli.doctor) {
    const doctorResult = runDoctorCheck({
      cwd,
      env,
      config: {
        ...config,
        ga4PropertyId: propertyId,
        gscSiteUrl: siteUrl,
        gscPathPrefix: pathPrefix,
        days: ga4Days,
      },
    });
    const output = cli.json
      ? `${JSON.stringify(doctorResult, null, 2)}\n`
      : formatDoctorOutput(doctorResult);
    if (cli.out) {
      const outPath = path.resolve(cwd, cli.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, output, 'utf8');
    } else {
      process.stdout.write(output);
    }
    return cli.strict && !doctorResult.ready ? 1 : 0;
  }

  if (!config.keyPath) {
    throw new Error(
      'Missing service account key path (PIN2PIN_GCP_SA_KEY_PATH or GOOGLE_APPLICATION_CREDENTIALS). Run `npm run report:telemetry:doctor`.',
    );
  }

  const sa = loadServiceAccountFromFile(config.keyPath, cwd);
  const scopes = [];
  if (propertyId) scopes.push(GA4_READONLY_SCOPE);
  if (siteUrl) scopes.push(GSC_READONLY_SCOPE);
  if (scopes.length === 0) {
    throw new Error(
      'Neither GA4 property ID nor GSC site URL is configured. Pass --property or --site, or configure .env.telemetry.local.',
    );
  }

  const accessToken = await exchangeJwtForAccessToken(sa, scopes);
  const errors = [];
  let ga4 = null;
  let gsc = null;

  const tasks = [];
  if (propertyId) {
    tasks.push(
      fetchGa4Summary({ accessToken, propertyId, days: ga4Days })
        .then((res) => {
          ga4 = res;
        })
        .catch((err) => {
          errors.push(`GA4: ${sanitizeSecretText(err.message, [sa.private_key, accessToken])}`);
        }),
    );
  }
  if (siteUrl) {
    tasks.push(
      fetchGscSummary({
        accessToken,
        siteUrl,
        days: gscDays,
        pathPrefix,
        inspectUrl: cli.inspect,
      })
        .then((res) => {
          gsc = res;
        })
        .catch((err) => {
          errors.push(`GSC: ${sanitizeSecretText(err.message, [sa.private_key, accessToken])}`);
        }),
    );
  }

  await Promise.all(tasks);

  const gate = evaluatePin2PinKpis({
    ga4,
    gsc,
    submittedUrls: config.sitemapExpectedUrls,
    pilotDaysElapsed,
    siteUrl,
    pathPrefix,
  });

  const generatedAt = new Date().toISOString();
  const output = cli.json
    ? `${JSON.stringify(
        {
          generatedAt,
          siteUrl,
          pathPrefix: pathPrefix || null,
          propertyId: propertyId || null,
          pilotDaysElapsed,
          days: { ga4: propertyId ? ga4Days : null, gsc: gscDays },
          ga4,
          gsc,
          gate,
          errors,
        },
        null,
        2,
      )}\n`
    : formatMarkdownReport({
        ga4,
        gsc,
        gate,
        siteUrl,
        pathPrefix,
        propertyId,
        days: ga4Days,
        gscDays,
        errors,
      });

  if (cli.out) {
    const outPath = path.resolve(cwd, cli.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, output, 'utf8');
    process.stdout.write(`[telemetry] Wrote report to ${cli.out} (verdict=${gate.verdict})\n`);
  } else {
    process.stdout.write(output);
  }

  return ga4 === null && gsc === null && errors.length > 0 ? 1 : 0;
}

function isDirectRun(metaUrl) {
  if (!process.argv[1]) return false;
  const a = path.resolve(fileURLToPath(metaUrl));
  const b = path.resolve(process.argv[1]);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun(import.meta.url)) {
  runCli()
    .then((code) => {
      if (code !== 0) process.exit(code);
    })
    .catch((err) => {
      console.error('[telemetry] Error:', sanitizeSecretText(err?.message || String(err)));
      process.exit(1);
    });
}
