'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, FileText, Printer } from 'lucide-react';
import { trackEvent } from '@/lib/analytics';

export interface ReportPinRow {
  pin: number | string;
  partA: string;
  partB: string;
  status: 'MATCH' | 'CAUTION' | 'MISMATCH';
  note: string;
}

export interface ReportParamRow {
  metric: string;
  unit?: string;
  partA: string;
  partB: string;
  winner?: string;
  note?: string;
}

export interface ReportPartSummary {
  opn: string;
  manufacturer?: string;
  packageCode?: string;
  mfgPackageCode?: string;
  lifecycle?: string;
  datasheetUrl?: string;
  datasheetRevision?: string;
  pinoutPage?: number;
}

export interface EngineeringReportExportProps {
  partA: ReportPartSummary;
  partB: ReportPartSummary;
  categoryLabel: string;
  compatibilityTier: string;
  compatibilityBadge: string;
  verdictSummary: string;
  packageMatch: boolean;
  pinoutExactMatch: boolean;
  exposedPadMatch: boolean;
  pinDiff: ReportPinRow[];
  paramMatrix: ReportParamRow[];
  hazards: string[];
  pageUrl?: string;
  disclaimer?: string;
  source?: 'vs_page' | 'compare_workbench';
  variant?: 'bar' | 'compact';
}

const DEFAULT_DISCLAIMER =
  'Candidate Drop-In — Verify Datasheet Before Production. This engineering sign-off report is generated from parsed official manufacturer datasheet fields and is a review candidate only, not a guarantee of form, fit, or function. Always verify pinout, exposed pad net, absolute maximum ratings, stability, and thermal limits against the latest official manufacturer datasheet revision before PCB release. Not for use in safety-critical (medical, automotive, aerospace, life-support) circuits without independent engineering qualification.';

function escapeMd(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  return String(val).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function sanitizeFilename(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function EngineeringReportExport({
  partA,
  partB,
  categoryLabel,
  compatibilityTier,
  compatibilityBadge,
  verdictSummary,
  packageMatch,
  pinoutExactMatch,
  exposedPadMatch,
  pinDiff,
  paramMatrix,
  hazards,
  pageUrl,
  disclaimer = DEFAULT_DISCLAIMER,
  source = 'vs_page',
  variant = 'bar',
}: EngineeringReportExportProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const markdownReport = useMemo(() => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const matchCount = pinDiff.filter((r) => r.status === 'MATCH').length;
    const cautionCount = pinDiff.filter((r) => r.status === 'CAUTION').length;
    const mismatchCount = pinDiff.filter((r) => r.status === 'MISMATCH').length;

    const lines: string[] = [
      `# Engineering Sign-Off Report: ${partA.opn} vs ${partB.opn}`,
      '',
      `- **Generated:** ${dateStamp} (Pin2Pin Global)`,
      `- **Category:** ${categoryLabel}`,
      `- **Compatibility Verdict:** \`${compatibilityTier}\` — ${compatibilityBadge}`,
      `- **Physical Audit:** Package ${packageMatch ? 'MATCH' : 'DIFFERENT'} | Pinout ${pinoutExactMatch ? 'EXACT MATCH' : 'MISMATCH'} | Exposed Pad / Tab ${exposedPadMatch ? 'COMPATIBLE' : 'CONFLICT'}`,
      `- **Pin Diff Tally:** ${matchCount} Match · ${cautionCount} Caution · ${mismatchCount} Mismatch`,
    ];

    if (pageUrl) {
      lines.push(`- **Reference URL:** ${pageUrl}`);
    }

    lines.push(
      '',
      '## 1. Compatibility Verdict',
      '',
      verdictSummary,
      '',
      '## 2. Part Specifications & Official Datasheet Sources',
      '',
      '| Field | Part A (Existing) | Part B (Candidate) |',
      '|---|---|---|',
      `| **OPN** | \`${escapeMd(partA.opn)}\` | \`${escapeMd(partB.opn)}\` |`,
      `| **Manufacturer** | ${escapeMd(partA.manufacturer)} | ${escapeMd(partB.manufacturer)} |`,
      `| **Package** | ${escapeMd(partA.packageCode)}${partA.mfgPackageCode ? ` (${escapeMd(partA.mfgPackageCode)})` : ''} | ${escapeMd(partB.packageCode)}${partB.mfgPackageCode ? ` (${escapeMd(partB.mfgPackageCode)})` : ''} |`,
      `| **Lifecycle** | ${escapeMd(partA.lifecycle)} | ${escapeMd(partB.lifecycle)} |`,
      `| **Datasheet Revision** | ${escapeMd(partA.datasheetRevision)}${partA.pinoutPage ? ` (Pinout p.${partA.pinoutPage})` : ''} | ${escapeMd(partB.datasheetRevision)}${partB.pinoutPage ? ` (Pinout p.${partB.pinoutPage})` : ''} |`,
      `| **Official Datasheet PDF** | ${partA.datasheetUrl ? `[Official PDF](${partA.datasheetUrl})` : '—'} | ${partB.datasheetUrl ? `[Official PDF](${partB.datasheetUrl})` : '—'} |`,
      '',
      '## 3. Pin-by-Pin Diff Summary',
      '',
      `| Pin | ${escapeMd(partA.opn)} (Part A) | ${escapeMd(partB.opn)} (Part B) | Status | Engineering Note |`,
      '|---|---|---|---|---|',
    );

    for (const row of pinDiff) {
      lines.push(
        `| **${escapeMd(row.pin)}** | ${escapeMd(row.partA)} | ${escapeMd(row.partB)} | \`${row.status}\` | ${escapeMd(row.note)} |`,
      );
    }

    if (paramMatrix.length > 0) {
      lines.push(
        '',
        '## 4. Parametric Comparison Summary',
        '',
        `| Metric | Unit | ${escapeMd(partA.opn)} | ${escapeMd(partB.opn)} | Advantage | Context |`,
        '|---|---|---:|---:|---|---|',
      );
      for (const row of paramMatrix) {
        lines.push(
          `| ${escapeMd(row.metric)} | ${escapeMd(row.unit)} | ${escapeMd(row.partA)} | ${escapeMd(row.partB)} | ${escapeMd(row.winner)} | ${escapeMd(row.note)} |`,
        );
      }
    }

    lines.push('', '## 5. Swap Hazards, Traps & Mandatory Bench Checks', '');
    if (hazards.length > 0) {
      for (const h of hazards) {
        lines.push(`- ${h}`);
      }
    } else {
      lines.push(
        '- No critical pinout, package, or parsed electrical conflicts flagged; still verify stability, thermal budget, and absolute maximum ratings on the bench.',
      );
    }

    lines.push(
      '',
      '## 6. Pre-Release Engineering Sign-Off Checklist',
      '',
      '- [ ] Verified latest official manufacturer datasheet revision for both OPNs.',
      '- [ ] Confirmed PCB footprint, pin 1 orientation, and exposed pad / thermal tab net.',
      '- [ ] Confirmed output capacitor ESR / stability window and worst-case Tj thermal margin.',
      '- [ ] Bench-verified startup, load transient, and shutdown / enable polarity on target hardware.',
      '',
      '---',
      '',
      `> **Mandatory Safety & Engineering Disclaimer:** ${disclaimer}`,
      '',
    );

    return lines.join('\n');
  }, [
    partA,
    partB,
    categoryLabel,
    compatibilityTier,
    compatibilityBadge,
    verdictSummary,
    packageMatch,
    pinoutExactMatch,
    exposedPadMatch,
    pinDiff,
    paramMatrix,
    hazards,
    pageUrl,
    disclaimer,
  ]);

  const handleCopy = async () => {
    const ok = await copyToClipboard(markdownReport);
    setCopyState(ok ? 'copied' : 'error');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopyState('idle'), 2200);
    trackEvent('engineering_report_copy', {
      source,
      part_a: partA.opn,
      part_b: partB.opn,
      tier: compatibilityTier,
      copied: ok,
    });
  };

  const handleDownload = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `pin2pin-signoff-${sanitizeFilename(partA.opn)}-vs-${sanitizeFilename(partB.opn)}-${dateStamp}.md`;
    const blob = new Blob([markdownReport], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    trackEvent('engineering_report_download', {
      source,
      part_a: partA.opn,
      part_b: partB.opn,
      tier: compatibilityTier,
    });
  };

  const handlePrint = () => {
    trackEvent('engineering_report_print', {
      source,
      part_a: partA.opn,
      part_b: partB.opn,
      tier: compatibilityTier,
    });
    window.print();
  };

  if (variant === 'compact') {
    return (
      <div className="print:hidden flex flex-wrap items-center gap-1.5" role="group" aria-label="Export Engineering Sign-Off Report">
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded border border-[#0f0f0f] bg-[#0f0f0f] px-2.5 py-1 text-xs font-semibold text-[#dafa9c] hover:bg-[#0f0f0f]/90 transition-colors cursor-pointer"
        >
          {copyState === 'copied' ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {copyState === 'copied' ? 'Copied Report' : copyState === 'error' ? 'Copy Failed' : 'Copy Markdown Report'}
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-1.5 rounded border border-[#0f0f0f]/30 bg-[#f7f7f5] px-2.5 py-1 text-xs font-semibold text-[#0f0f0f] hover:bg-[#dafa9c]/40 transition-colors cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Download .md
        </button>
        <button
          type="button"
          onClick={handlePrint}
          className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          Print / PDF
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="Engineering Sign-Off Report Export"
      className="print:hidden rounded-lg border border-[#0f0f0f]/20 bg-[#f7f7f5] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#0f0f0f] text-[#dafa9c]">
          <FileText className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="text-xs font-bold text-[#0f0f0f] tracking-tight">
            Engineering Sign-Off Report ({partA.opn} vs {partB.opn})
          </div>
          <p className="text-[11px] font-mono text-slate-600 truncate">
            Markdown diff, specs, hazards, official PDF links &amp; mandatory safety disclaimer — ready for Jira / GitHub PR / ECO.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#0f0f0f] px-3 py-1.5 text-xs font-bold text-[#dafa9c] hover:bg-[#0f0f0f]/90 transition-colors cursor-pointer"
        >
          {copyState === 'copied' ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {copyState === 'copied' ? 'Copied Markdown' : copyState === 'error' ? 'Copy Failed' : 'Copy Markdown Report'}
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#0f0f0f]/30 bg-white px-3 py-1.5 text-xs font-bold text-[#0f0f0f] hover:bg-[#dafa9c]/40 transition-colors cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Download .md
        </button>
        <button
          type="button"
          onClick={handlePrint}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          Print / PDF
        </button>
      </div>
    </section>
  );
}

export default EngineeringReportExport;
