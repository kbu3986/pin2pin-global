'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { PartRecord } from '@/types/schema';
import { trackEvent } from '@/lib/analytics';
import { copyToClipboard } from '@/lib/clipboard';
import { categoryShortLabel, getCompatibilityStyle } from '@/lib/format';
import { comparePartsClient, normalizeEpNet, pinoutSignature } from '@/lib/xref-client';
import { VsPinoutComparisonView, type DiffStatus } from '@/components/PackagePinoutSvg';
import { EngineeringReportExport } from '@/components/EngineeringReportExport';

export interface CompareWorkbenchProps {
  parts: PartRecord[];
  existingVsSlugs: string[];
}

/* ------------------------------------------------------------------------------------------------
 * Searchable part picker (combobox)
 * ---------------------------------------------------------------------------------------------- */

function partSearchText(p: PartRecord): string {
  return `${p.opn} ${p.family} ${p.manufacturer} ${p.package.code} ${p.category} ${p.sub_topology} ${p.slug}`.toLowerCase();
}

function PartPicker({
  label,
  accent,
  parts,
  value,
  onChange,
}: {
  label: string;
  accent: 'sky' | 'violet';
  parts: PartRecord[];
  value: PartRecord | null;
  onChange: (slug: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const listId = `picker-${label.replace(/\W/g, '').toLowerCase()}`;

  const results = useMemo(() => {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = tokens.length
      ? parts.filter((p) => {
          const t = partSearchText(p);
          return tokens.every((tok) => t.includes(tok));
        })
      : parts;
    return filtered.slice(0, 80);
  }, [parts, query]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const choose = (slug: string) => {
    onChange(slug);
    setOpen(false);
    setQuery('');
  };

  const ring = accent === 'sky' ? 'border-sky-400 focus:ring-sky-200' : 'border-violet-400 focus:ring-violet-200';
  const chip = accent === 'sky' ? 'bg-sky-700' : 'bg-violet-700';

  return (
    <div ref={wrapRef} className="relative">
      <label className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600">
        <span className={`rounded px-1.5 py-0.5 text-white ${chip}`}>{label}</span>
        {value && (
          <span className="font-mono normal-case text-slate-500">
            {value.manufacturer} · {value.package.code}
          </span>
        )}
      </label>
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        value={open ? query : value?.opn ?? ''}
        placeholder="Search OPN, family, manufacturer, package…"
        onFocus={() => {
          setOpen(true);
          setCursor(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setCursor(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setCursor((c) => Math.min(c + 1, results.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setCursor((c) => Math.max(c - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const pick = results[cursor];
            if (pick) choose(pick.slug);
          } else if (e.key === 'Escape') {
            setOpen(false);
            setQuery('');
          }
        }}
        className={`w-full rounded-md border-2 bg-white px-3 py-2 font-mono text-sm font-semibold text-slate-900 outline-none focus:ring-2 ${ring}`}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-80 w-full overflow-auto rounded-md border border-slate-300 bg-white py-1 shadow-lg"
        >
          {results.length === 0 && (
            <li className="px-3 py-2 text-xs text-slate-500">No parts match “{query}”.</li>
          )}
          {results.map((p, idx) => (
            <li
              key={p.slug}
              role="option"
              aria-selected={value?.slug === p.slug}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(p.slug);
              }}
              onMouseEnter={() => setCursor(idx)}
              className={`cursor-pointer px-3 py-1.5 text-xs ${idx === cursor ? 'bg-slate-100' : ''} ${
                value?.slug === p.slug ? 'font-bold' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-900">{p.opn}</span>
                <span className="shrink-0 rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-600">
                  {p.package.code}
                </span>
              </div>
              <div className="text-[11px] text-slate-500">
                {p.manufacturer} · {categoryShortLabel(p.category)} · {p.family}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Workbench (delegates 100% of compatibility judgment to canonical `comparePartsClient`)
 * ---------------------------------------------------------------------------------------------- */

interface Preset {
  a: string;
  b: string;
  label: string;
  kind: 'trap' | 'candidate';
}

function buildPresets(parts: PartRecord[]): Preset[] {
  const byPkg = new Map<string, Map<string, PartRecord[]>>();
  for (const p of parts) {
    const sig = pinoutSignature(p.package);
    const pk = byPkg.get(p.package.code) ?? new Map<string, PartRecord[]>();
    const arr = pk.get(sig) ?? [];
    arr.push(p);
    pk.set(sig, arr);
    byPkg.set(p.package.code, pk);
  }
  const traps: Preset[] = [];
  const candidates: Preset[] = [];
  const pkgs = [...byPkg.entries()].sort((x, y) => y[1].size - x[1].size || x[0].localeCompare(y[0]));
  for (const [code, clusters] of pkgs) {
    const sorted = [...clusters.values()].sort((x, y) => y.length - x.length);
    if (sorted.length >= 2) {
      let pair: [PartRecord, PartRecord] | null = null;
      outer: for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const hit = sorted[j].find((q) => q.category === sorted[i][0].category);
          if (hit) {
            pair = [sorted[i][0], hit];
            break outer;
          }
        }
      }
      pair ??= [sorted[0][0], sorted[1][0]];
      const epTrap = normalizeEpNet(pair[0].package) !== normalizeEpNet(pair[1].package);
      traps.push({
        a: pair[0].slug,
        b: pair[1].slug,
        label: `${code} ${epTrap ? 'tab/EP' : 'pinout'} trap`,
        kind: 'trap',
      });
    }
    for (const cluster of sorted) {
      const same = cluster.filter((q) => q.category === cluster[0].category);
      if (same.length >= 2 && candidates.length < 3) {
        candidates.push({ a: same[0].slug, b: same[1].slug, label: `${code} same pinout`, kind: 'candidate' });
        break;
      }
    }
  }
  return [...traps.slice(0, 6), ...candidates.slice(0, 3)];
}

const DISCLAIMER =
  '“Candidate Drop-In” is a review-candidate classification computed from parsed official-datasheet fields — it is not a guarantee of form, fit or function. Always verify pinout, absolute maximum ratings, stability and thermal limits against the latest official manufacturer datasheet revision before PCB release. Not for use in safety-critical (medical, automotive, aerospace, life-support) circuits without independent engineering qualification.';

export function CompareWorkbenchClient({ parts, existingVsSlugs }: CompareWorkbenchProps) {
  const sortedParts = useMemo(
    () => [...parts].sort((x, y) => x.category.localeCompare(y.category) || x.opn.localeCompare(y.opn)),
    [parts],
  );
  const bySlug = useMemo(() => new Map(parts.map((p) => [p.slug, p])), [parts]);
  const vsSet = useMemo(() => new Set(existingVsSlugs), [existingVsSlugs]);
  const presets = useMemo(() => buildPresets(parts), [parts]);

  const fallbackA = presets[0]?.a ?? sortedParts[0]?.slug ?? '';
  const fallbackB = presets[0]?.b ?? sortedParts[1]?.slug ?? sortedParts[0]?.slug ?? '';
  const [slugA, setSlugA] = useState<string>(fallbackA);
  const [slugB, setSlugB] = useState<string>(fallbackB);
  const [urlReady, setUrlReady] = useState(false);

  // Initial URL → state (client only, avoids useSearchParams Suspense requirement on static export)
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const qa = sp.get('a');
      const qb = sp.get('b');
      if (qa && bySlug.has(qa)) setSlugA(qa);
      if (qb && bySlug.has(qb)) setSlugB(qb);
      if (qa && bySlug.has(qa) && !(qb && bySlug.has(qb))) {
        const pa = bySlug.get(qa)!;
        const counterpart =
          parts.find((p) => p.slug !== qa && p.category === pa.category && p.package.code === pa.package.code) ??
          parts.find((p) => p.slug !== qa && p.category === pa.category);
        if (counterpart) setSlugB(counterpart.slug);
      }
      if (qa || qb) trackEvent('compare_launch', { a: qa ?? '', b: qb ?? '', source: 'url' });
    } catch {
      // ignore malformed URLs
    }
    setUrlReady(true);
  }, [bySlug, parts]);

  // State → URL (shareable)
  useEffect(() => {
    if (!urlReady) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('a', slugA);
      url.searchParams.set('b', slugB);
      window.history.replaceState(null, '', `${url.pathname}?${url.searchParams.toString()}${url.hash}`);
    } catch {
      // ignore
    }
  }, [slugA, slugB, urlReady]);

  const partA = bySlug.get(slugA) ?? null;
  const partB = bySlug.get(slugB) ?? null;

  const cmp = useMemo(() => (partA && partB ? comparePartsClient(partA, partB) : null), [partA, partB]);
  const diffHighlights = useMemo(() => {
    const m: Record<number, DiffStatus> = {};
    for (const r of cmp?.pinDiff ?? []) m[r.pin] = r.status;
    return m;
  }, [cmp]);

  const canonicalVs = useMemo(() => {
    if (!cmp || !cmp.canonicalVsSlug) return null;
    return vsSet.has(cmp.canonicalVsSlug) ? cmp.canonicalVsSlug : null;
  }, [cmp, vsSet]);

  const [copied, setCopied] = useState(false);

  const pick = useCallback((side: 'a' | 'b', slug: string, source: string) => {
    if (side === 'a') setSlugA(slug);
    else setSlugB(slug);
    trackEvent('compare_select', { side, slug, source });
  }, []);

  const swap = () => {
    setSlugA(slugB);
    setSlugB(slugA);
    trackEvent('compare_swap', { a: slugB, b: slugA });
  };

  const applyPreset = (p: Preset) => {
    setSlugA(p.a);
    setSlugB(p.b);
    trackEvent('compare_preset', { a: p.a, b: p.b, kind: p.kind, label: p.label });
  };

  const copyLink = async () => {
    const ok = await copyToClipboard(window.location.href);
    setCopied(ok);
    if (ok) {
      window.setTimeout(() => setCopied(false), 1600);
    }
    trackEvent('compare_copy_link', { a: slugA, b: slugB });
  };

  if (parts.length < 2) {
    return (
      <div className="rounded-lg border border-slate-300 bg-white p-6 text-sm text-slate-600">
        At least two parts are required to compare.
      </div>
    );
  }

  const style = cmp ? getCompatibilityStyle(cmp.compatibilityLevel) : null;
  const counts = {
    match: cmp?.pinDiff.filter((r) => r.status === 'MATCH').length ?? 0,
    caution: cmp?.pinDiff.filter((r) => r.status === 'CAUTION').length ?? 0,
    mismatch: cmp?.pinDiff.filter((r) => r.status === 'MISMATCH').length ?? 0,
  };

  return (
    <div className="space-y-5">
      {/* Selector panel */}
      <section aria-label="Select parts to compare" className="print:hidden space-y-3 rounded-lg border border-slate-300 bg-white p-4">
        <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_auto_1fr]">
          <PartPicker label="Part A (existing)" accent="sky" parts={sortedParts} value={partA} onChange={(s) => pick('a', s, 'picker')} />
          <button
            type="button"
            onClick={swap}
            className="h-10 rounded-md border border-slate-300 bg-slate-50 px-3 text-sm font-bold text-slate-700 hover:bg-slate-100"
            aria-label="Swap Part A and Part B"
          >
            ⇄ Swap A↔B
          </button>
          <PartPicker label="Part B (replacement)" accent="violet" parts={sortedParts} value={partB} onChange={(s) => pick('b', s, 'picker')} />
        </div>
        {presets.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Curated presets:</span>
            {presets.map((p) => {
              const pa = bySlug.get(p.a);
              const pb = bySlug.get(p.b);
              const active = p.a === slugA && p.b === slugB;
              return (
                <button
                  key={`${p.a}-${p.b}`}
                  type="button"
                  onClick={() => applyPreset(p)}
                  title={`${pa?.opn} vs ${pb?.opn}`}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    active
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : p.kind === 'trap'
                        ? 'border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                  }`}
                >
                  {p.kind === 'trap' ? '⚠ ' : '✓ '}
                  {p.label}: <span className="font-mono">{pa?.opn}</span> vs <span className="font-mono">{pb?.opn}</span>
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copyLink}
            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            {copied ? '✓ Link copied' : 'Copy Comparison Link'}
          </button>
          {partA && partB && cmp && style && (
            <EngineeringReportExport
              partA={{
                opn: partA.opn,
                manufacturer: partA.manufacturer,
                packageCode: partA.package.code,
                mfgPackageCode: partA.package.mfg_package_code,
                lifecycle: partA.lifecycle_status,
                datasheetUrl: partA.datasheet.pdf_url,
                datasheetRevision: partA.datasheet.revision,
                pinoutPage: partA.package.pinout_source_page,
              }}
              partB={{
                opn: partB.opn,
                manufacturer: partB.manufacturer,
                packageCode: partB.package.code,
                mfgPackageCode: partB.package.mfg_package_code,
                lifecycle: partB.lifecycle_status,
                datasheetUrl: partB.datasheet.pdf_url,
                datasheetRevision: partB.datasheet.revision,
                pinoutPage: partB.package.pinout_source_page,
              }}
              categoryLabel={
                partA.category === partB.category
                  ? categoryShortLabel(partA.category)
                  : `${categoryShortLabel(partA.category)} vs ${categoryShortLabel(partB.category)}`
              }
              compatibilityTier={style.tierCode}
              compatibilityBadge={cmp.compatibilityBadge}
              verdictSummary={cmp.engineeringVerdict}
              packageMatch={cmp.packageMatch}
              pinoutExactMatch={cmp.pinoutExactMatch}
              exposedPadMatch={cmp.exposedPadMatch}
              pinDiff={[
                ...cmp.pinDiff.map((r) => ({
                  pin: r.pin,
                  partA: `${r.part_a_name} (${r.part_a_role})`,
                  partB: `${r.part_b_name} (${r.part_b_role})`,
                  status: r.status,
                  note: r.note,
                })),
                {
                  pin: 'EP',
                  partA: normalizeEpNet(partA.package),
                  partB: normalizeEpNet(partB.package),
                  status: cmp.epDiffStatus,
                  note: cmp.epNote,
                },
              ]}
              paramMatrix={cmp.parameterRows.map((row) => ({
                metric: row.metric,
                unit: row.unit || '—',
                partA: row.part_a_value,
                partB: row.part_b_value,
                winner:
                  row.winner === 'CONTEXT' ? 'Context' : row.winner === 'TIE' ? 'Tie' : `Part ${row.winner}`,
                note: row.note,
              }))}
              hazards={cmp.swapRisks}
              disclaimer={DISCLAIMER}
              source="compare_workbench"
              variant="compact"
            />
          )}
        </div>
      </section>

      {partA && partB && cmp && style && (
        <>
          {/* Print header */}
          <div className="hidden print:block text-sm">
            <strong>Pin2Pin Freeform Comparison:</strong> {partA.opn} ({partA.package.code}) vs {partB.opn} ({partB.package.code})
          </div>

          {slugA === slugB && (
            <div className="rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-xs text-slate-700">
              Part A and Part B are the same OPN — pick a different Part B to run a real comparison.
            </div>
          )}

          {canonicalVs && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-sky-400 bg-sky-50 px-4 py-3">
              <div className="text-sm text-sky-950">
                <strong>Pre-audited comparison available.</strong> This pair has a canonical, human-auditable VS page with verified
                pin-diff notes and swap risks.
              </div>
              <Link
                href={`/en/vs/${canonicalVs}/`}
                onClick={() => trackEvent('compare_open_canonical_vs', { slug: canonicalVs })}
                className="rounded-md bg-sky-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-800"
              >
                Open /en/vs/{canonicalVs}/ →
              </Link>
            </div>
          )}

          {/* Verdict */}
          <section aria-label="Compatibility summary" className={`rounded-lg border-2 p-4 ${style.bannerBg} ${style.bannerBorder}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-xs font-bold uppercase ${style.badgeBg} ${style.badgeText} ${style.badgeBorder}`}>
                    <span className={`h-2 w-2 rounded-full ${style.dotColor}`} />
                    {style.tierCode} · {style.shortLabel}
                  </span>
                  <span className="text-sm font-bold text-slate-950 sm:text-base">{cmp.compatibilityBadge}</span>
                </div>
                <p className="font-mono text-xs text-slate-700">
                  Pin audit: <strong className="text-emerald-800">{counts.match} Match</strong> ·{' '}
                  <strong className="text-amber-800">{counts.caution} Caution</strong> ·{' '}
                  <strong className="text-rose-800">{counts.mismatch} Mismatch</strong> · EP/Tab:{' '}
                  <strong
                    className={
                      cmp.epDiffStatus === 'MATCH'
                        ? 'text-emerald-800'
                        : cmp.epDiffStatus === 'CAUTION'
                          ? 'text-amber-800'
                          : 'text-rose-800'
                    }
                  >
                    {cmp.epDiffStatus}
                  </strong>{' '}
                  · Package:{' '}
                  <strong className={cmp.packageMatch ? 'text-emerald-800' : cmp.footprintCompatible ? 'text-amber-800' : 'text-rose-800'}>
                    {cmp.packageMatch ? 'Same' : cmp.footprintCompatible ? 'Shared Land Pattern' : 'Different'}
                  </strong>
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                <a
                  href={partA.datasheet.pdf_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-semibold text-sky-800 hover:bg-slate-50"
                  onClick={() => trackEvent('datasheet_pdf_click', { opn: partA.opn, source: 'compare' })}
                >
                  A: Official PDF ↗
                </a>
                <a
                  href={partB.datasheet.pdf_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-semibold text-violet-800 hover:bg-slate-50"
                  onClick={() => trackEvent('datasheet_pdf_click', { opn: partB.opn, source: 'compare' })}
                >
                  B: Official PDF ↗
                </a>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-slate-800">{cmp.engineeringVerdict}</p>
            <ul className="mt-3 space-y-1 text-xs">
              {cmp.swapRisks.map((risk, i) => {
                const isCritical = risk.startsWith('CRITICAL');
                const isHighOrCaution = risk.startsWith('HIGH') || risk.startsWith('CAUTION');
                return (
                  <li key={i} className="flex items-start gap-2">
                    <span
                      className={`mt-0.5 shrink-0 rounded px-1 font-mono text-[10px] font-bold text-white ${
                        isCritical ? 'bg-rose-600' : isHighOrCaution ? 'bg-amber-600' : 'bg-slate-500'
                      }`}
                    >
                      {isCritical ? 'CRITICAL' : isHighOrCaution ? 'CHECK' : 'INFO'}
                    </span>
                    <span className="text-slate-800">{risk}</span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 border-t border-slate-300/70 pt-2 text-[11px] leading-relaxed text-slate-600">{DISCLAIMER}</p>
          </section>

          {/* Side-by-side interactive pinouts */}
          <section aria-label="Side-by-side pinout diagrams" className="space-y-2">
            <h2 className="text-lg font-bold text-slate-950">Side-by-Side Pinout Diff</h2>
            <VsPinoutComparisonView
              partAOpn={partA.opn}
              partAPkg={partA.package}
              partBOpn={partB.opn}
              partBPkg={partB.package}
              exposedPadMatch={cmp.exposedPadMatch}
              epDiffStatus={cmp.epDiffStatus}
              diffHighlights={diffHighlights}
              partAHref={`/en/part/${partA.slug}/`}
              partBHref={`/en/part/${partB.slug}/`}
              partAManufacturer={partA.manufacturer}
              partBManufacturer={partB.manufacturer}
            />
          </section>

          {/* Pin table */}
          <section aria-label="Pin-by-pin diff table" className="space-y-2">
            <h2 className="text-lg font-bold text-slate-950">Pin-by-Pin Diff</h2>
            <div className="overflow-x-auto rounded-lg border border-slate-300 bg-white">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-900 font-mono text-[11px] uppercase text-slate-100">
                  <tr>
                    <th className="w-14 px-3 py-2 text-left">Pin</th>
                    <th className="px-3 py-2 text-left">{partA.opn} (A)</th>
                    <th className="px-3 py-2 text-left">{partB.opn} (B)</th>
                    <th className="w-24 px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-left">Engineering note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {cmp.pinDiff.map((r) => (
                    <tr
                      key={r.pin}
                      className={
                        r.status === 'MISMATCH'
                          ? 'bg-rose-50/70'
                          : r.status === 'CAUTION'
                            ? 'bg-amber-50/70'
                            : ''
                      }
                    >
                      <td className="px-3 py-1.5 font-mono font-bold">{r.pin}</td>
                      <td className="px-3 py-1.5 font-mono">
                        {r.part_a_name} ({r.part_a_role})
                      </td>
                      <td className="px-3 py-1.5 font-mono">
                        {r.part_b_name} ({r.part_b_role})
                      </td>
                      <td className="px-3 py-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold text-white ${
                            r.status === 'MATCH'
                              ? 'bg-emerald-600'
                              : r.status === 'CAUTION'
                                ? 'bg-amber-600'
                                : 'bg-rose-600'
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-slate-700">{r.note}</td>
                    </tr>
                  ))}
                  <tr
                    className={
                      cmp.epDiffStatus === 'MISMATCH'
                        ? 'bg-rose-50/70'
                        : cmp.epDiffStatus === 'CAUTION'
                          ? 'bg-amber-50/70'
                          : ''
                    }
                  >
                    <td className="px-3 py-1.5 font-mono font-bold">EP</td>
                    <td className="px-3 py-1.5 font-mono">{normalizeEpNet(partA.package)}</td>
                    <td className="px-3 py-1.5 font-mono">{normalizeEpNet(partB.package)}</td>
                    <td className="px-3 py-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold text-white ${
                          cmp.epDiffStatus === 'MATCH'
                            ? 'bg-emerald-600'
                            : cmp.epDiffStatus === 'CAUTION'
                              ? 'bg-amber-600'
                              : 'bg-rose-600'
                        }`}
                      >
                        {cmp.epDiffStatus}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-slate-700">{cmp.epNote}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Parameter table */}
          <section aria-label="Electrical and thermal parameter diff" className="space-y-2">
            <h2 className="text-lg font-bold text-slate-950">Electrical &amp; Thermal Parameter Diff</h2>
            <div className="overflow-x-auto rounded-lg border border-slate-300 bg-white">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-100 font-mono text-[11px] uppercase text-slate-700">
                  <tr>
                    <th className="px-3 py-2 text-left">Metric</th>
                    <th className="px-3 py-2 text-left">Unit</th>
                    <th className="px-3 py-2 text-left">{partA.opn} (A)</th>
                    <th className="px-3 py-2 text-left">{partB.opn} (B)</th>
                    <th className="px-3 py-2 text-left">Advantage</th>
                    <th className="px-3 py-2 text-left">Engineering context</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cmp.parameterRows.map((row) => (
                    <tr key={row.metric}>
                      <td className="px-3 py-1.5 font-semibold text-slate-800">{row.metric}</td>
                      <td className="px-3 py-1.5 font-mono text-[11px] text-slate-500">{row.unit}</td>
                      <td className={`px-3 py-1.5 font-mono ${row.winner === 'A' ? 'font-bold text-emerald-800' : ''}`}>
                        {row.part_a_value}
                      </td>
                      <td className={`px-3 py-1.5 font-mono ${row.winner === 'B' ? 'font-bold text-emerald-800' : ''}`}>
                        {row.part_b_value}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-[11px] text-slate-600">
                        {row.winner === 'CONTEXT' ? '—' : row.winner === 'TIE' ? 'Tie' : `Part ${row.winner}`}
                      </td>
                      <td className="px-3 py-1.5 text-slate-600">{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-500">
              Values parsed from official manufacturer datasheets (A: {partA.datasheet.revision}, p.{partA.package.pinout_source_page}; B:{' '}
              {partB.datasheet.revision}, p.{partB.package.pinout_source_page}). “Advantage” is a directional hint only — the right choice depends on your circuit.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

export default CompareWorkbenchClient;
