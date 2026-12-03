import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANALYTICS_TS_PATH = path.join(ROOT_DIR, 'web', 'src', 'lib', 'analytics.ts');
const ROOT_LAYOUT_PATH = path.join(ROOT_DIR, 'web', 'src', 'app', 'layout.tsx');
const EN_LAYOUT_PATH = path.join(ROOT_DIR, 'web', 'src', 'app', 'en', 'layout.tsx');

const EXPECTED_PRODUCTION_HOSTS = ['kbu3986.github.io', 'pin2pin.dev', 'www.pin2pin.dev'];

async function loadAnalyticsModule() {
  const tsSource = fs.readFileSync(ANALYTICS_TS_PATH, 'utf8');
  if (typeof stripTypeScriptTypes === 'function') {
    const jsSource = stripTypeScriptTypes(tsSource, { mode: 'strip' });
    const dataUrl = `data:text/javascript;base64,${Buffer.from(jsSource, 'utf8').toString('base64')}`;
    return import(dataUrl);
  }
  return import(new URL('../web/src/lib/analytics.ts', import.meta.url));
}

function renderGa4LoaderScript(layoutSource, ga4Id = 'G-TEST123456') {
  const match = layoutSource.match(/const ga4LoaderScript\s*=\s*ga4Id\s*\?\s*(`[\s\S]*?`)\s*:\s*'';/);
  assert.ok(match, 'Expected ga4LoaderScript template literal in web/src/app/layout.tsx');
  const buildScript = new Function('ga4Id', `return ${match[1]};`);
  return buildScript(ga4Id);
}

describe('GA4 Production Hostname Guard', () => {
  it('exports PRODUCTION_ANALYTICS_HOSTS and isProductionAnalyticsHost and guards trackEvent in web/src/lib/analytics.ts', async () => {
    const source = fs.readFileSync(ANALYTICS_TS_PATH, 'utf8');

    assert.match(source, /export const PRODUCTION_ANALYTICS_HOSTS\s*=/);
    assert.match(source, /export function isProductionAnalyticsHost\s*\(/);

    const trackEventStart = source.indexOf('export function trackEvent(');
    assert.ok(trackEventStart !== -1, 'trackEvent export must exist');
    const trackEventBody = source.slice(trackEventStart, source.indexOf('\n}', trackEventStart) + 2);
    const hostGuardPos = trackEventBody.indexOf('isProductionAnalyticsHost(window.location?.hostname)');
    const gtagAccessPos = trackEventBody.indexOf('window.gtag');

    assert.ok(hostGuardPos !== -1, 'trackEvent must check isProductionAnalyticsHost(window.location?.hostname)');
    assert.ok(gtagAccessPos !== -1, 'trackEvent must reference window.gtag');
    assert.ok(
      hostGuardPos < gtagAccessPos,
      'trackEvent must verify production hostname BEFORE accessing or calling window.gtag',
    );

    const mod = await loadAnalyticsModule();
    assert.deepEqual([...mod.PRODUCTION_ANALYTICS_HOSTS], EXPECTED_PRODUCTION_HOSTS);
    assert.equal(typeof mod.isProductionAnalyticsHost, 'function');
    assert.equal(typeof mod.trackEvent, 'function');
  });

  it('matches exact production hosts (including uppercase, whitespace, trailing dot, optional port) and blocks dev/unknown hosts', async () => {
    const { isProductionAnalyticsHost } = await loadAnalyticsModule();

    const allowedHosts = [
      'kbu3986.github.io',
      'pin2pin.dev',
      'www.pin2pin.dev',
      'KBU3986.GITHUB.IO',
      'PIN2PIN.DEV',
      'WWW.PIN2PIN.DEV',
      'kbu3986.github.io.',
      'pin2pin.dev.',
      'www.pin2pin.dev.',
      '  PIN2PIN.DEV.  ',
      'pin2pin.dev:443',
      'www.pin2pin.dev:80',
      'kbu3986.github.io.:443',
    ];
    for (const host of allowedHosts) {
      assert.equal(
        isProductionAnalyticsHost(host),
        true,
        `Expected production host "${host}" to be allowed`,
      );
    }

    const blockedHosts = [
      'localhost',
      'localhost:3000',
      'LOCALHOST',
      '127.0.0.1',
      '127.0.0.1:8080',
      '::1',
      '[::1]:3000',
      '0.0.0.0',
      'example.com',
      'kbu3986.github.io.evil.com',
      'pin2pin.dev.evil.com',
      'evil.pin2pin.dev',
      'preview-pin2pin.dev',
      'pin2pin.dev..',
      'pin2pin.dev:abc',
      'https://pin2pin.dev',
      '',
      '   ',
      null,
      undefined,
    ];
    for (const host of blockedHosts) {
      assert.equal(
        isProductionAnalyticsHost(host),
        false,
        `Expected non-production host "${String(host)}" to be blocked`,
      );
    }
  });

  it('silently no-ops trackEvent on SSR and blocked hosts, and dispatches cleaned payloads on production hosts', async () => {
    const { trackEvent } = await loadAnalyticsModule();
    const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
    const prevWindow = globalThis.window;

    try {
      // 1. SSR (window undefined)
      delete globalThis.window;
      assert.doesNotThrow(() => trackEvent('compare_launch', { source: 'ssr' }));

      // 2. Blocked hosts (even when window.gtag exists)
      const blockedHosts = [
        'localhost',
        '127.0.0.1',
        '::1',
        '0.0.0.0',
        'example.com',
        'kbu3986.github.io.evil.com',
        '',
      ];
      for (const hostname of blockedHosts) {
        const calls = [];
        globalThis.window = {
          location: { hostname },
          gtag: (...args) => calls.push(args),
        };
        trackEvent('compare_launch', { source: 'dev', part_a: 'ams1117-3-3' });
        assert.equal(calls.length, 0, `trackEvent must NOT call gtag on "${hostname}"`);
      }

      // 3. Missing window.location
      {
        const calls = [];
        globalThis.window = { gtag: (...args) => calls.push(args) };
        assert.doesNotThrow(() => trackEvent('compare_launch', { source: 'no-loc' }));
        assert.equal(calls.length, 0);
      }

      // 4. Production hosts dispatch cleaned event params
      for (const hostname of ['kbu3986.github.io', 'pin2pin.dev', 'www.pin2pin.dev', 'PIN2PIN.DEV.']) {
        const calls = [];
        globalThis.window = {
          location: { hostname },
          gtag: (...args) => calls.push(args),
        };
        trackEvent('compare_launch', { source: 'prod', part_a: 'ams1117-3-3', part_b: undefined });
        assert.equal(calls.length, 1, `trackEvent must dispatch on "${hostname}"`);
        assert.deepEqual(calls[0], ['event', 'compare_launch', { source: 'prod', part_a: 'ams1117-3-3' }]);
      }

      // 5. Production host without window.gtag safely no-ops
      globalThis.window = { location: { hostname: 'pin2pin.dev' } };
      assert.doesNotThrow(() => trackEvent('compare_launch', { source: 'no-gtag' }));
    } finally {
      if (hadWindow) {
        globalThis.window = prevWindow;
      } else {
        delete globalThis.window;
      }
    }
  });

  it('guards GA4 loader inside web/src/app/layout.tsx without static gtag script and preserves AdSense in en/layout.tsx', () => {
    const layoutSource = fs.readFileSync(ROOT_LAYOUT_PATH, 'utf8');

    // Must NOT emit an unconditional static <script async src="https://www.googletagmanager.com/gtag/js?...">
    assert.doesNotMatch(
      layoutSource,
      /<script\b[^>]*\bsrc\s*=\s*[{"'`][^"'`}]*googletagmanager\.com\/gtag\/js/i,
      'web/src/app/layout.tsx must not render an unconditional static googletagmanager.com/gtag/js <script> tag',
    );

    const guardSnippet =
      "['kbu3986.github.io','pin2pin.dev','www.pin2pin.dev'].indexOf(window.location.hostname.toLowerCase().replace(/\\\\.$/,''))!==-1";
    const guardIdx = layoutSource.indexOf(guardSnippet);
    assert.ok(guardIdx !== -1, 'web/src/app/layout.tsx must contain the production hostname whitelist guard');

    const gtagUrlIdx = layoutSource.indexOf('https://www.googletagmanager.com/gtag/js?id=');
    const dataLayerIdx = layoutSource.indexOf('window.dataLayer');
    const configIdx = layoutSource.indexOf("gtag('config'");

    assert.ok(gtagUrlIdx > guardIdx, 'dynamic gtag.js URL injection must occur inside the host guard');
    assert.ok(dataLayerIdx > guardIdx, 'window.dataLayer init must occur inside the host guard');
    assert.ok(configIdx > guardIdx, 'gtag config call must occur inside the host guard');

    // AdSense static script tag in web/src/app/en/layout.tsx must remain intact
    const enLayoutSource = fs.readFileSync(EN_LAYOUT_PATH, 'utf8');
    assert.match(
      enLayoutSource,
      /pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js/,
      'web/src/app/en/layout.tsx must retain static AdSense script tag untouched',
    );
  });

  it('executes inline GA4 loader script from web/src/app/layout.tsx ONLY on production hosts', () => {
    const layoutSource = fs.readFileSync(ROOT_LAYOUT_PATH, 'utf8');
    const loaderScript = renderGa4LoaderScript(layoutSource, 'G-TEST123456');

    const runInMockBrowser = (hostname) => {
      const appendedScripts = [];
      const mockWindow = { location: { hostname } };
      const mockDocument = {
        head: {
          appendChild(el) {
            appendedScripts.push(el);
          },
        },
        createElement(tagName) {
          return { tagName, async: false, src: '' };
        },
      };
      const sandbox = {
        window: mockWindow,
        document: mockDocument,
        Date,
      };
      vm.runInNewContext(loaderScript, sandbox);
      return { mockWindow, appendedScripts };
    };

    const blockedHosts = [
      'localhost',
      '127.0.0.1',
      '::1',
      '0.0.0.0',
      'example.com',
      'kbu3986.github.io.evil.com',
      '',
    ];
    for (const host of blockedHosts) {
      const { mockWindow, appendedScripts } = runInMockBrowser(host);
      assert.equal(mockWindow.dataLayer, undefined, `dataLayer must stay undefined on "${host}"`);
      assert.equal(mockWindow.gtag, undefined, `gtag must stay undefined on "${host}"`);
      assert.equal(appendedScripts.length, 0, `No gtag script may be injected on "${host}"`);
    }

    const allowedHosts = [
      'kbu3986.github.io',
      'pin2pin.dev',
      'www.pin2pin.dev',
      'PIN2PIN.DEV',
      'kbu3986.github.io.',
    ];
    for (const host of allowedHosts) {
      const { mockWindow, appendedScripts } = runInMockBrowser(host);
      assert.ok(Array.isArray(mockWindow.dataLayer), `dataLayer must be initialized on "${host}"`);
      assert.equal(typeof mockWindow.gtag, 'function', `window.gtag must be defined on "${host}"`);
      assert.equal(appendedScripts.length, 1, `Exactly 1 async gtag script must be appended on "${host}"`);
      assert.equal(appendedScripts[0].tagName, 'script');
      assert.equal(appendedScripts[0].async, true);
      assert.equal(appendedScripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-TEST123456');
      assert.equal(mockWindow.dataLayer.length, 2);
      assert.equal(Object.prototype.toString.call(mockWindow.dataLayer[0]), '[object Arguments]');
      assert.equal(mockWindow.dataLayer[0][0], 'js');
      assert.ok(mockWindow.dataLayer[0][1] instanceof Date);
      assert.equal(Object.prototype.toString.call(mockWindow.dataLayer[1]), '[object Arguments]');
      assert.equal(mockWindow.dataLayer[1][0], 'config');
      assert.equal(mockWindow.dataLayer[1][1], 'G-TEST123456');
      assert.deepEqual({ ...mockWindow.dataLayer[1][2] }, { anonymize_ip: true });
    }
  });
});
