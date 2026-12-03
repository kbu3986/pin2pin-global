import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, ChevronRight, Lock, ShieldCheck } from 'lucide-react';
import {
  getAllAltHubs,
  getAllParts,
  getAllVsComparisons,
  getBomIndexParts,
  getSiteConfig,
} from '@/lib/data-loader';
import { BomCheckerClient } from '@/components/tools/BomCheckerClient';
import { DisclaimerStrip } from '@/components/DisclaimerStrip';
import { ErrorReportButton } from '@/components/ErrorReportButton';
import { LabGearAffiliate } from '@/components/LabGearAffiliate';
import { JsonLd } from '@/components/JsonLd';
import {
  buildBreadcrumbJsonLd,
  buildPageMetadata,
  buildSoftwareAppJsonLd,
  getCompatibilityStyle,
} from '@/lib/format';

const siteConfig = getSiteConfig();

export const metadata: Metadata = buildPageMetadata({
  siteUrl: siteConfig.site_url,
  siteName: siteConfig.site_name,
  path: '/en/tools/bom-checker',
  title: 'Zero-Upload BOM CSV Alternative & EOL Checker',
  description:
    'Audit KiCad, Altium, PADS, and JLCPCB BOM CSVs locally in browser memory. Flag EOL parts, footprint conflicts, ESR/pinout traps, and drop-in candidates.',
});

interface AuditedLinkCard {
  href: string;
  title: string;
  badge: string;
  badgeClass: string;
  kindLabel: string;
  note: string;
}

const FEATURED_AUDIT_TARGETS: ReadonlyArray<{
  kind: 'part' | 'vs' | 'alt';
  slug: string;
  note: string;
}> = [
  {
    kind: 'part',
    slug: 'ams1117-3-3',
    note: 'SOT-223-3 tab ties to VOUT and requires a 22 µF solid tantalum output capacitor (not MLCC-stable).',
  },
  {
    kind: 'vs',
    slug: 'ams1117-3-3-vs-lm2937imp-3-3-nopb',
    note: 'Identical SOT-223-3 outline with reversed pins and VOUT-vs-GND thermal tab — soldering onto 1117 pads shorts VOUT to GND.',
  },
  {
    kind: 'part',
    slug: 'lm2576sx-5-0-nopb',
    note: 'Matches LM2596 TO-263-5 pinout, but runs at 52 kHz (100 µH inductor) and its active-low ON/OFF pin must not float.',
  },
  {
    kind: 'vs',
    slug: 'lm358dr-vs-lm393dr',
    note: 'Identical dual SOIC-8 pinout, but push-pull linear op-amp vs uncompensated open-collector comparator needing a pull-up.',
  },
  {
    kind: 'vs',
    slug: 'tps54302ddcr-vs-tps563201ddcr',
    note: 'Same SOT-23-6 buck footprint, but Vin max drops from 28 V to 17 V, Vout max drops to 7 V, and Vref shifts 0.596 V → 0.768 V.',
  },
  {
    kind: 'vs',
    slug: 'tps610994drvr-vs-tps61099drvr',
    note: 'Same WSON-6 boost family: fixed 3.3 V TPS610994 grounds Pin 3 (FB), while adjustable TPS61099 requires an R1/R2 divider.',
  },
  {
    kind: 'vs',
    slug: 'ap7313-33sag-7-vs-ap7313-33srg-7',
    note: 'Single-letter SA vs SR ordering suffix reverses SOT-23-3 Pin 1 (VIN) and Pin 3 (GND) on the exact same footprint.',
  },
  {
    kind: 'alt',
    slug: 'ams1117-3-3-alternatives',
    note: 'Ranked SOT-223-3 and linear regulator replacements screened for thermal tab net and MLCC stability.',
  },
  {
    kind: 'alt',
    slug: 'lm358dr-alternatives',
    note: 'Ranked dual SOIC-8 op-amp replacements compared on rail-to-rail swing, Vos, GBWP, and supply ceiling.',
  },
  {
    kind: 'alt',
    slug: 'tps54302ddcr-alternatives',
    note: 'Ranked SOT-23-6 synchronous buck candidates checked for EN abs-max voltage, fsw, and Vin/Vout limits.',
  },
];

function buildFrequentlyAuditedItems(): AuditedLinkCard[] {
  const partMap = new Map(getAllParts().map((p) => [p.slug, p]));
  const vsMap = new Map(getAllVsComparisons().map((v) => [v.slug, v]));
  const altMap = new Map(getAllAltHubs().map((a) => [a.slug, a]));

  const items: AuditedLinkCard[] = [];
  for (const target of FEATURED_AUDIT_TARGETS) {
    if (target.kind === 'part') {
      const part = partMap.get(target.slug);
      if (!part) continue;
      items.push({
        href: `/en/part/${part.slug}`,
        title: part.opn,
        badge: part.package.code,
        badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
        kindLabel: 'OPN Pinout',
        note: target.note,
      });
    } else if (target.kind === 'vs') {
      const vs = vsMap.get(target.slug);
      if (!vs) continue;
      const style = getCompatibilityStyle(vs.compatibility_level);
      items.push({
        href: `/en/vs/${vs.slug}`,
        title: `${vs.part_a_opn} vs ${vs.part_b_opn}`,
        badge: `${style.tierCode}: ${style.shortLabel}`,
        badgeClass: `${style.badgeBg} ${style.badgeText} ${style.badgeBorder}`,
        kindLabel: '1:1 Pin Diff',
        note: target.note,
      });
    } else {
      const alt = altMap.get(target.slug);
      if (!alt) continue;
      items.push({
        href: `/en/alt/${alt.slug}`,
        title: `${alt.target_opn} Alternatives`,
        badge: `${alt.candidates.length} ranked`,
        badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-300',
        kindLabel: 'Alt Hub',
        note: target.note,
      });
    }
  }
  return items;
}

export default function BomCheckerPage() {
  const bomParts = getBomIndexParts();
  const frequentlyAudited = buildFrequentlyAuditedItems();
  const proWaitlistUrl =
    siteConfig.monetization.bom_pro_waitlist_url || siteConfig.error_report_issue_url;
  const pagePath = '/en/tools/bom-checker';

  const jsonLd = [
    buildBreadcrumbJsonLd(siteConfig.site_url, [
      { name: 'Home', path: '/en' },
      { name: 'Tools', path: '/en/tools' },
      { name: 'Zero-Upload BOM Checker', path: pagePath },
    ]),
    buildSoftwareAppJsonLd({
      siteUrl: siteConfig.site_url,
      siteName: siteConfig.site_name,
      path: pagePath,
      name: 'Pin2Pin Zero-Upload Client-Side BOM CSV Alternative & EOL Risk Checker',
      description:
        'Browser-local semiconductor BOM CSV auditing tool that detects EOL/NRND lifecycle alerts, footprint mismatches, pinout reversals, ceramic-cap ESR traps, and datasheet-verified candidate alternatives without uploading files.',
      featureList: [
        '100% browser-local CSV parsing (KiCad, Altium, PADS, JLCPCB)',
        'Footprint vs datasheet package conflict detection',
        'EOL/NRND lifecycle and critical pinout gotcha flags',
        'Candidate Drop-In ranking and printable/CSV audit export',
      ],
    }),
  ];

  return (
    <div className="space-y-6">
      <JsonLd data={jsonLd} />

      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
        <Link href="/en" className="hover:text-slate-900">
          Home
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <Link href="/en/tools" className="hover:text-slate-900">
          Tools
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="font-medium text-slate-900">Zero-Upload BOM Checker</span>
      </nav>

      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-2 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold uppercase">
            <span className="text-emerald-700">Engineering Tool 04 · BOM Risk Audit</span>
            <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-emerald-900 normal-case">
              <Lock className="h-3 w-3" aria-hidden="true" />
              100% Client-Side • Zero-Upload Privacy
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950">
            Zero-Upload Client-Side BOM CSV Alternative &amp; EOL Risk Checker
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Drop your KiCad, Altium, PADS, or JLCPCB BOM CSV directly into browser memory to flag
            EOL/NRND lifecycle hazards, footprint mismatches, reversed-pinout SOT-23 traps, non-MLCC
            ESR stability risks, and ranked candidate drop-in replacements — with zero server upload.
          </p>
        </div>

        <ErrorReportButton
          siteConfig={siteConfig}
          subject="Zero-Upload BOM Checker"
          pagePath={pagePath}
        />
      </header>

      <DisclaimerStrip siteConfig={siteConfig} />

      <BomCheckerClient
        parts={bomParts}
        siteUrl={siteConfig.site_url}
        disclaimerShort={siteConfig.legal.engineering_disclaimer_short}
        proWaitlistUrl={proWaitlistUrl}
      />

      {/* Engineering Privacy Guarantee & Cross-Links */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-2.5">
          <h2 className="text-sm font-bold text-slate-950 flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            How Zero-Upload BOM Auditing Protects Your IP
          </h2>
          <ul className="space-y-1.5 text-xs text-slate-700 leading-relaxed list-disc pl-4">
            <li>
              <strong>100% Browser Memory Execution:</strong> Your CSV is read locally via the
              browser <code className="font-mono text-slate-900">FileReader</code> API against a
              pre-built static OPN index. No BOM text ever leaves your workstation.
            </li>
            <li>
              <strong>Strict OPN-Level Isolation (AUD-02):</strong> Exact and normalized OPN
              matches link directly to verified package pinouts; family prefix hits are explicitly
              flagged for package suffix confirmation before substitution.
            </li>
            <li>
              <strong>Compliance-Ready Export (AUD-04):</strong> Downloaded audited CSV reports
              embed the mandatory engineering verification disclaimer in Row 1 for design reviews.
            </li>
          </ul>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-2.5">
          <h2 className="text-sm font-bold text-slate-950">Related Tools &amp; Field Guides</h2>
          <ul className="space-y-2 text-xs">
            <li>
              <Link href="/en/compare" className="font-semibold text-emerald-700 hover:underline">
                Freeform 2-OPN Pinout &amp; Spec Comparator →
              </Link>
            </li>
            <li>
              <Link href="/en/packages" className="font-semibold text-sky-700 hover:underline">
                Package Pinout Trap Matrix (SOT-23 / SOT-223 / SOIC-8) →
              </Link>
            </li>
            <li>
              <Link
                href="/en/tools/ldo-thermal-calculator"
                className="font-semibold text-sky-700 hover:underline"
              >
                LDO Thermal &amp; Tj Margin Calculator →
              </Link>
            </li>
            <li>
              <Link
                href="/en/tools/dcdc-efficiency-ripple-calculator"
                className="font-semibold text-sky-700 hover:underline"
              >
                DC-DC Efficiency, Ripple &amp; Ipeak Calculator →
              </Link>
            </li>
            <li>
              <Link
                href="/en/tools/opamp-gbwp-slewrate-checker"
                className="font-semibold text-sky-700 hover:underline"
              >
                Op-Amp GBWP &amp; Slew Rate Distortion Checker →
              </Link>
            </li>
            <li>
              <Link
                href="/en/guides/sot23-3-ldo-pinout-traps"
                className="font-semibold text-sky-700 hover:underline"
              >
                Read Guide: SOT-23-3 LDO Pinout Traps →
              </Link>
            </li>
          </ul>
        </div>
      </section>

      {frequentlyAudited.length > 0 && (
        <section
          aria-labelledby="bom-frequently-audited-h"
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h2 id="bom-frequently-audited-h" className="text-base font-bold text-slate-950">
                Frequently Audited OPNs &amp; Pinout Traps
              </h2>
              <p className="text-xs text-slate-600">
                Datasheet-verified pinouts, high-risk same-package conflicts, and ranked replacement hubs commonly flagged during BOM reviews.
              </p>
            </div>
            <Link href="/en/catalog" className="text-xs font-semibold text-sky-700 hover:underline">
              Full OPN Catalog →
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {frequentlyAudited.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="group rounded-md border border-slate-200 bg-slate-50/70 p-3 hover:border-sky-600 hover:bg-white transition-colors flex flex-col justify-between gap-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-white shrink-0">
                      {item.kindLabel}
                    </span>
                    <span className="font-mono text-xs font-bold text-slate-950 group-hover:text-sky-800 truncate">
                      {item.title}
                    </span>
                  </div>
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold shrink-0 ${item.badgeClass}`}
                  >
                    {item.badge}
                  </span>
                </div>
                <div className="flex items-end justify-between gap-2">
                  <p className="text-[11px] text-slate-700 leading-relaxed">{item.note}</p>
                  <ArrowRight
                    className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-sky-700 group-hover:translate-x-0.5 transition-all"
                    aria-hidden="true"
                  />
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <LabGearAffiliate siteConfig={siteConfig} category="ldo" />
    </div>
  );
}
