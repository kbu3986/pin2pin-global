'use client';

import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  GitCompareArrows,
  Lock,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { BomIndexPart, PartCategory } from '@/types/schema';
import {
  buildCompareHref,
  categoryShortLabel,
  getCompatibilityStyle,
  subTopologyLabel,
} from '@/lib/format';
import { trackCompareLaunch, trackEvent } from '@/lib/analytics';
import {
  FREE_LINE_LIMIT,
  SAMPLE_BOM_CSV,
  auditBomText,
  buildBomIndexMaps,
} from '@/lib/bom-parser';

export interface BomCheckerClientProps {
  parts: BomIndexPart[];
  siteUrl: string;
  disclaimerShort: string;
  proWaitlistUrl: string;
}

type ResultFilter = 'all' | 'matched' | 'eol' | 'gotchas' | 'unmatched';
type CategoryFilter = 'all' | PartCategory;

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) && !/^[A-Za-z0-9]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function BomCheckerClient({
  parts,
  siteUrl,
  disclaimerShort,
  proWaitlistUrl,
}: BomCheckerClientProps) {
  const [rawInput, setRawInput] = useState<string>('');
  const [submittedText, setSubmittedText] = useState<string>('');
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [skipPassives, setSkipPassives] = useState<boolean>(true);
  const [copiedMarkdown, setCopiedMarkdown] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const indexMaps = useMemo(() => buildBomIndexMaps(parts), [parts]);

  const auditState = useMemo(() => {
    if (!submittedText.trim()) return null;
    return auditBomText(submittedText, indexMaps, skipPassives);
  }, [submittedText, skipPassives, indexMaps]);

  const runScan = (text: string, mode: 'csv_upload' | 'paste' | 'sample', label: string) => {
    setUploadError(null);
    setRawInput(text);
    setSubmittedText(text);
    setSourceLabel(label);
    setFilter('all');
    setCategoryFilter('all');

    const result = auditBomText(text, indexMaps, skipPassives);
    trackEvent('bom_scan', {
      mode,
      total_lines: result.kpis.totalLines,
      skipped_passives: result.meta.skippedPassiveCount,
      matched_lines: result.kpis.matchedCount,
      eol_alerts: result.kpis.eolNrndCount,
      critical_gotchas: result.kpis.criticalGotchaCount,
      mismatches: result.kpis.mismatchCount,
      truncated: result.meta.truncatedLines > 0,
    });
  };

  const handleFile = (file: File) => {
    setUploadError(null);
    if (file.size > 2 * 1024 * 1024) {
      setUploadError(
        'File exceeds 2 MB browser safety cap. Export a standard BOM CSV/TSV file and retry.',
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (!content.trim()) {
        setUploadError('The selected file appears empty.');
        return;
      }
      runScan(content, 'csv_upload', `Local File: ${file.name}`);
    };
    reader.onerror = () => {
      setUploadError('Could not read the selected file in browser memory.');
    };
    reader.readAsText(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  const handleLoadSample = () => {
    runScan(
      SAMPLE_BOM_CSV,
      'sample',
      'Sample Industrial IoT Sensor Power BOM (10 ICs + 3 passives)',
    );
  };

  const handlePasteAudit = () => {
    if (!rawInput.trim()) {
      setUploadError('Paste a CSV/TSV BOM or line-by-line OPN list first, or load the sample BOM.');
      return;
    }
    runScan(rawInput, 'paste', 'Pasted BOM / OPN List');
  };

  const handleReset = () => {
    setRawInput('');
    setSubmittedText('');
    setSourceLabel('');
    setFilter('all');
    setCategoryFilter('all');
    setUploadError(null);
    setCopiedMarkdown(false);
  };

  const handleDownloadCsv = () => {
    if (!auditState || auditState.rows.length === 0) return;

    const cleanBaseUrl = siteUrl.replace(/\/+$/, '');
    // Mandatory AUD-04 Engineering Disclaimer in Row 1 + Parse/Truncation summary in Row 2
    const disclaimerRow = [
      `DISCLAIMER: ${disclaimerShort} Generated client-side by Pin2Pin Global (${cleanBaseUrl}/en/tools/bom-checker/).`,
    ];
    const summaryRow = [
      `AUDIT_SUMMARY: RawRows=${auditState.meta.totalRawRows} | SkippedPassives=${auditState.meta.skippedPassiveCount} | AuditedICs=${auditState.rows.length}/${auditState.meta.totalIcLines} | TruncatedICs=${auditState.meta.truncatedLines} | Matched=${auditState.kpis.matchedCount} | EOL_NRND=${auditState.kpis.eolNrndCount} | Mismatches=${auditState.kpis.mismatchCount}`,
    ];
    const headerRow = [
      'Line',
      'Designator',
      'Qty',
      'Input_MPN',
      'BOM_Footprint',
      'Match_Tier',
      'Verified_OPN',
      'Manufacturer',
      'Category',
      'DB_Package',
      'Footprint_Check',
      'Voltage_Check',
      'Lifecycle_Status',
      'Risk_Level',
      'Critical_Gotchas',
      'Top_Candidate_1',
      'Candidate_1_Tier',
      'Candidate_1_Compare_URL',
      'Top_Candidate_2',
      'Candidate_2_Tier',
      'Part_Reference_URL',
      'Alternatives_URL',
      'VS_Diff_URL',
    ];

    const dataRows = auditState.rows.map((r) => {
      const p = r.matchedPart;
      const alt1 = p?.alts[0] ?? null;
      const alt2 = p?.alts[1] ?? null;
      const firstVs = alt1?.vs ?? alt2?.vs ?? null;
      const gotchaNotes = p
        ? [
            ...(p.life === 'EOL' ? ['OBSOLETE / EOL DEVICE'] : []),
            ...(p.life === 'NRND' ? ['NRND LIFECYCLE'] : []),
            ...(r.footprintMismatch
              ? [
                  `FOOTPRINT MISMATCH: BOM "${r.footprintMismatch.bomFootprint}" vs DB "${r.footprintMismatch.dbPackage}"`,
                ]
              : []),
            ...(r.voltageMismatch ? [`VOLTAGE_MISMATCH: ${r.voltageMismatch.note}`] : []),
            ...(p.ceramic === false ? ['NOT CERAMIC-CAP STABLE (ESR REQUIRED)'] : []),
            ...p.crit,
            ...(r.matchTier === 'family_prefix'
              ? ['FAMILY PREFIX MATCH — VERIFY EXACT PACKAGE & VOLTAGE SUFFIX']
              : []),
          ].join(' | ')
        : 'Outside current verified analog/power DB';

      return [
        String(r.input.lineNumber),
        r.input.designator,
        r.input.qty,
        r.input.rawMpn,
        r.input.footprint || '—',
        r.matchTier,
        p?.opn ?? 'UNMATCHED',
        p?.mfg ?? '—',
        p ? subTopologyLabel(p.sub) : '—',
        p?.pkg ?? '—',
        r.footprintMismatch
          ? `FOOTPRINT MISMATCH (${r.footprintMismatch.bomCanonical} vs ${r.footprintMismatch.dbCanonical})`
          : p && r.input.footprint
            ? 'OK'
            : '—',
        r.voltageMismatch
          ? `VOLTAGE_MISMATCH (${r.voltageMismatch.inputLabel} vs ${r.voltageMismatch.dbLabel})`
          : p
            ? 'OK'
            : '—',
        p?.life ?? 'Unknown',
        r.riskLevel,
        gotchaNotes || 'None flagged',
        alt1 ? `${alt1.opn} (${alt1.pkg})` : '—',
        alt1 ? getCompatibilityStyle(alt1.lvl).shortLabel : '—',
        p && alt1 ? `${cleanBaseUrl}${buildCompareHref(p.slug, alt1.slug)}` : '—',
        alt2 ? `${alt2.opn} (${alt2.pkg})` : '—',
        alt2 ? getCompatibilityStyle(alt2.lvl).shortLabel : '—',
        p ? `${cleanBaseUrl}/en/part/${p.slug}/` : '—',
        p && p.hasAlt ? `${cleanBaseUrl}/en/alt/${p.slug}-alternatives/` : '—',
        firstVs ? `${cleanBaseUrl}/en/vs/${firstVs}/` : '—',
      ];
    });

    const csvContent = [disclaimerRow, summaryRow, headerRow, ...dataRows]
      .map((cols) => cols.map((c) => escapeCsvCell(c)).join(','))
      .join('\r\n');

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `pin2pin-audited-bom-${dateStamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    trackEvent('bom_export_csv', {
      exported_lines: auditState.rows.length,
      skipped_passives: auditState.meta.skippedPassiveCount,
      matched_lines: auditState.kpis.matchedCount,
      eol_alerts: auditState.kpis.eolNrndCount,
    });
  };

  const buildMarkdownReport = (): string | null => {
    if (!auditState || auditState.rows.length === 0) return null;

    const cleanBaseUrl = siteUrl.replace(/\/+$/, '');
    const dateStamp = new Date().toISOString().slice(0, 10);
    const lines: string[] = [
      `# Pin2Pin Global — Local BOM Risk Audit (${dateStamp})`,
      '',
      `> **Engineering Disclaimer (AUD-04):** ${disclaimerShort}`,
      '',
      `- **Source:** ${sourceLabel} (${auditState.meta.formatLabel})`,
      `- **Input Summary:** ${auditState.meta.totalRawRows} raw BOM rows → **${auditState.meta.skippedPassiveCount} passive/mechanical lines skipped**, **${auditState.rows.length} of ${auditState.meta.totalIcLines} IC lines audited**${auditState.meta.truncatedLines > 0 ? ` (${auditState.meta.truncatedLines} IC lines truncated at ${FREE_LINE_LIMIT}-IC free preview cap)` : ''}`,
      `- **Audit KPIs:** ${auditState.kpis.matchedCount} matched | ${auditState.kpis.eolNrndCount} EOL/NRND | ${auditState.kpis.mismatchCount} Voltage/Footprint conflicts | ${auditState.kpis.dropInFoundCount} Candidate Drop-In alts found`,
      '',
      '| # | RefDes | Qty | Input MPN | Match | Verified OPN | Package | Status | Flags & Gotchas | Top Candidate & Compare |',
      '|---:|---|---:|---|---|---|---|---|---|---|',
    ];

    for (const r of auditState.rows) {
      const p = r.matchedPart;
      const flags: string[] = [];
      if (p?.life === 'EOL') flags.push('**EOL**');
      if (p?.life === 'NRND') flags.push('NRND');
      if (r.footprintMismatch) {
        flags.push(
          `**FOOTPRINT MISMATCH** (${r.footprintMismatch.bomFootprint} vs ${r.footprintMismatch.dbPackage})`,
        );
      }
      if (r.voltageMismatch) {
        flags.push(
          `**CRITICAL VOLTAGE_MISMATCH** (${r.voltageMismatch.inputLabel} vs ${r.voltageMismatch.dbLabel}; family match only, verify fixed Vout)`,
        );
      }
      if (p?.ceramic === false) flags.push('NOT MLCC-STABLE');
      if (p && p.crit.length > 0) flags.push(p.crit[0]);
      if (r.matchTier === 'family_prefix' && !r.voltageMismatch) {
        flags.push('Verify exact OPN suffix');
      }

      const alt1 = p?.alts[0] ?? null;
      const altText =
        p && alt1
          ? `[${alt1.opn}](${cleanBaseUrl}/en/part/${alt1.slug}/) (${getCompatibilityStyle(alt1.lvl).shortLabel}) · [Compare](${cleanBaseUrl}${buildCompareHref(p.slug, alt1.slug)})${alt1.vs ? ` · [1:1 Diff](${cleanBaseUrl}/en/vs/${alt1.vs}/)` : ''}`
          : p
            ? `[Specs](${cleanBaseUrl}/en/part/${p.slug}/)`
            : '—';

      lines.push(
        `| ${r.input.lineNumber} | ${escapeMdCell(r.input.designator)} | ${escapeMdCell(r.input.qty)} | \`${escapeMdCell(r.input.rawMpn)}\` | ${r.matchTier} | ${p ? `[${escapeMdCell(p.opn)}](${cleanBaseUrl}/en/part/${p.slug}/)` : 'Unmatched'} | ${escapeMdCell(p?.pkg ?? (r.input.footprint || '—'))} | ${p?.life ?? '—'} | ${escapeMdCell(flags.join('; ') || (p ? 'OK' : 'Outside DB'))} | ${altText} |`,
      );
    }

    lines.push(
      '',
      '---',
      '',
      '> **Safety Notice:** Candidate Drop-In — Verify Datasheet Before Production. Not for use in safety-critical (medical, automotive, aerospace, life-support) circuits without independent engineering qualification.',
      '',
    );

    return lines.join('\n');
  };

  const handleCopyMarkdown = async () => {
    const md = buildMarkdownReport();
    if (!md || !auditState) return;
    try {
      await navigator.clipboard.writeText(md);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = md;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }

    setCopiedMarkdown(true);
    window.setTimeout(() => setCopiedMarkdown(false), 2500);

    trackEvent('bom_export_markdown', {
      exported_lines: auditState.rows.length,
      skipped_passives: auditState.meta.skippedPassiveCount,
      matched_lines: auditState.kpis.matchedCount,
    });
  };

  const handleDownloadMarkdown = () => {
    const md = buildMarkdownReport();
    if (!md || !auditState) return;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `pin2pin-bom-audit-report-${dateStamp}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    trackEvent('bom_download_markdown', {
      exported_lines: auditState.rows.length,
      skipped_passives: auditState.meta.skippedPassiveCount,
      matched_lines: auditState.kpis.matchedCount,
    });
  };

  const visibleRows = useMemo(() => {
    if (!auditState) return [];
    return auditState.rows.filter((r) => {
      if (categoryFilter !== 'all' && r.matchedPart?.cat !== categoryFilter) {
        return false;
      }
      if (filter === 'matched') return r.matchedPart !== null;
      if (filter === 'eol') return r.matchedPart?.life === 'EOL' || r.matchedPart?.life === 'NRND';
      if (filter === 'gotchas') {
        return (
          r.matchedPart !== null &&
          (r.matchedPart.crit.length > 0 ||
            r.matchedPart.ceramic === false ||
            r.voltageMismatch !== null ||
            r.footprintMismatch !== null)
        );
      }
      if (filter === 'unmatched') return r.matchedPart === null;
      return true;
    });
  }, [auditState, filter, categoryFilter]);

  return (
    <div className="space-y-6">
      {/* Main Interactive Workbench Card */}
      <div className="rounded-lg border border-slate-300 bg-white overflow-hidden shadow-sm">
        {/* Workbench Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-3 text-white">
          <div className="flex flex-wrap items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold tracking-tight">
              Client-Side BOM CSV / TSV Alternative &amp; EOL Risk Workbench
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded border border-emerald-400/50 bg-emerald-500/20 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-200">
              <Lock className="h-3 w-3" aria-hidden="true" />
              100% Client-Side • Zero-Upload Privacy
            </span>
            <span className="rounded border border-slate-600 bg-slate-800 px-2 py-0.5 font-mono text-xs text-slate-100">
              Free Local Audit — up to {FREE_LINE_LIMIT} IC rows
            </span>
          </div>
        </div>

        {/* Input Modes Panel */}
        <div className="p-4 sm:p-5 space-y-4">
          {/* Quick Preset & Smart Passive-Skip Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#0f0f0f]/20 bg-[#f7f7f5] px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs text-[#0f0f0f]">
              <Sparkles className="h-4 w-4 text-[#0f0f0f] shrink-0" aria-hidden="true" />
              <span>
                No CSV handy? Inspect real <strong>SOT-223 tab short / ESR</strong>,{' '}
                <strong>SOT-23-3 reversed pinout</strong>, and <strong>EOL / Vout / footprint</strong>{' '}
                traps in 1 click:
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleLoadSample}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0f0f0f] px-3.5 py-1.5 text-xs font-bold text-[#dafa9c] hover:bg-[#0f0f0f]/90 transition-colors cursor-pointer"
              >
                Load Demo BOM (3 Rev-A Traps)
              </button>
              {(rawInput || submittedText) && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Mode A: Drag-and-Drop CSV/TSV Upload */}
            <div className="lg:col-span-5 flex flex-col">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                1. Drop or Select CAD BOM File (.csv / .tsv)
              </div>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`flex-1 rounded-lg border-2 border-dashed p-5 text-center flex flex-col items-center justify-center gap-2.5 transition-colors ${
                  isDragging
                    ? 'border-emerald-600 bg-emerald-50/70'
                    : 'border-slate-300 bg-slate-50/70 hover:border-slate-400'
                }`}
              >
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white border border-slate-200 text-slate-700 shadow-xs">
                  <Upload className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="space-y-1">
                  <p className="text-xs font-bold text-slate-900">
                    Drag &amp; drop KiCad, Altium, PADS, or EasyEDA BOM CSV / TSV
                  </p>
                  <p className="text-xs text-slate-600">
                    RFC 4180 parser handles multi-line quotes, Altium preambles (15 rows),{' '}
                    <span className="font-mono">Manf#</span> vs <span className="font-mono">Manf</span>,
                    and semicolon/tab files locally in RAM.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                  onChange={handleFileChange}
                  className="sr-only"
                  aria-label="Choose BOM CSV or TSV file"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:border-slate-500 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Select Local .CSV / .TSV File
                </button>
                <p className="text-xs font-mono text-emerald-800 flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Zero bytes transmitted — verify in browser Network tab
                </p>
              </div>
            </div>

            {/* Mode B: Paste Raw CSV/TSV or OPN List */}
            <div className="lg:col-span-7 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="bom-raw-input"
                  className="text-xs font-bold uppercase tracking-wider text-slate-700"
                >
                  2. Or Paste Raw CSV / TSV / Line-by-Line OPN List
                </label>
                <span className="font-mono text-xs text-slate-600">
                  Indexed DB: {parts.length} verified OPNs
                </span>
              </div>
              <textarea
                id="bom-raw-input"
                rows={7}
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                placeholder={`Paste CSV/TSV with headers (Designator,Qty,Manf#,Footprint) or one OPN per line:\nCAT6219-330TD-GT3\nAMS1117-5.0\nAP7313-33SRG-7\nTPS54302DDCR`}
                className="w-full flex-1 rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 placeholder:text-slate-500 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
              />
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={skipPassives}
                    onChange={(e) => setSkipPassives(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-400 text-emerald-700 focus:ring-emerald-600"
                  />
                  <span>
                    <strong>Smart Passive-Skip</strong> (skip R/C/L/FB/J/TP/LED/SW before 100-IC
                    cap)
                  </span>
                </label>
                <button
                  type="button"
                  onClick={handlePasteAudit}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 transition-colors cursor-pointer"
                >
                  Run Local BOM Risk Audit
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          {uploadError && (
            <div
              role="alert"
              className="rounded-md border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900 flex items-center gap-2"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
              <span>{uploadError}</span>
            </div>
          )}
        </div>
      </div>

      {/* Audit Results Dashboard */}
      {auditState && (
        <section aria-labelledby="bom-audit-results-heading" className="space-y-4">
          <h2 id="bom-audit-results-heading" className="sr-only">
            Local BOM Audit Results
          </h2>

          {/* Truncation Notice for >100 IC Lines */}
          {auditState.meta.truncatedLines > 0 && (
            <div className="rounded-lg border border-amber-400 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-950">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
                <div>
                  <strong className="font-bold">
                    Free Local Audit processed the first {FREE_LINE_LIMIT} of{' '}
                    {auditState.meta.totalIcLines} IC lines
                  </strong>{' '}
                  ({auditState.meta.truncatedLines} additional IC lines omitted
                  {auditState.meta.skippedPassiveCount > 0
                    ? ` after skipping ${auditState.meta.skippedPassiveCount} passive/mechanical rows`
                    : ''}
                  ). Upgrade for 500-line team BOM audits and custom ERP column presets.
                </div>
              </div>
              <a
                href={proWaitlistUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  trackEvent('bom_pro_waitlist_click', {
                    source: 'bom_checker_limit',
                    line_count: auditState.meta.totalIcLines,
                  })
                }
                className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800 shrink-0"
              >
                Request Pro Early Access ($19/mo) →
              </a>
            </div>
          )}

          {/* Parse Provenance Strip + Passive-Skip Summary + Export CTAs */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-900">
                <span>{sourceLabel}</span>
                <span className="rounded bg-slate-100 border border-slate-200 px-2 py-0.5 font-mono text-xs font-medium text-slate-700">
                  {auditState.meta.formatLabel}
                </span>
                {auditState.meta.skippedPassiveCount > 0 && (
                  <span className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-900">
                    {auditState.meta.skippedPassiveCount} passive/mech row
                    {auditState.meta.skippedPassiveCount === 1 ? '' : 's'} skipped
                  </span>
                )}
              </div>
              <p className="text-xs font-mono text-slate-600">
                {auditState.meta.detectedColumns.join(' · ')}
              </p>
              {auditState.meta.skippedPassiveSample.length > 0 && (
                <p className="text-xs text-slate-600">
                  Skipped examples:{' '}
                  {auditState.meta.skippedPassiveSample
                    .slice(0, 4)
                    .map((s) => `${s.designator} (${s.rawMpn})`)
                    .join(', ')}
                  {auditState.meta.skippedPassiveCount > 4
                    ? ` +${auditState.meta.skippedPassiveCount - 4} more`
                    : ''}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                {copiedMarkdown ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    Copied Markdown
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-slate-700" aria-hidden="true" />
                    Copy Markdown Report
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#0f0f0f]/30 bg-[#f7f7f5] px-3 py-2 text-xs font-bold text-[#0f0f0f] hover:bg-[#dafa9c]/40 transition-colors cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[#0f0f0f]" aria-hidden="true" />
                Download Audit Report (.md)
              </button>
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                Download Audited BOM CSV
              </button>
            </div>
          </div>

          {/* 5 Summary KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="rounded-lg border border-slate-300 bg-white p-3.5">
              <div className="text-xs font-semibold text-slate-600">Audited IC Lines</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-950">
                {auditState.kpis.totalLines}
              </div>
              <div className="mt-0.5 text-xs text-slate-600">
                {auditState.meta.skippedPassiveCount > 0
                  ? `${auditState.meta.skippedPassiveCount} passives skipped`
                  : auditState.meta.truncatedLines > 0
                    ? `of ${auditState.meta.totalIcLines} IC lines`
                    : 'Audited in RAM'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-300 bg-white p-3.5">
              <div className="text-xs font-semibold text-slate-600">Matched Parts</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-sky-700">
                {auditState.kpis.matchedCount}
              </div>
              <div className="mt-0.5 text-xs text-slate-600">
                {auditState.kpis.totalLines > 0
                  ? `${Math.round((auditState.kpis.matchedCount / auditState.kpis.totalLines) * 100)}% DB coverage`
                  : '0% coverage'}
              </div>
            </div>

            <div
              className={`rounded-lg border p-3.5 ${
                auditState.kpis.eolNrndCount > 0
                  ? 'border-rose-300 bg-rose-50/70'
                  : 'border-slate-300 bg-white'
              }`}
            >
              <div className="text-xs font-semibold text-slate-700">EOL / NRND Alerts</div>
              <div
                className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                  auditState.kpis.eolNrndCount > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {auditState.kpis.eolNrndCount}
              </div>
              <div className="mt-0.5 text-xs text-slate-700">
                {auditState.kpis.eolNrndCount > 0 ? 'Migration review needed' : 'All matched Active'}
              </div>
            </div>

            <div
              className={`rounded-lg border p-3.5 ${
                auditState.kpis.criticalGotchaCount > 0
                  ? 'border-amber-300 bg-amber-50/70'
                  : 'border-slate-300 bg-white'
              }`}
            >
              <div className="text-xs font-semibold text-slate-700">
                Gotchas &amp; Mismatches
              </div>
              <div
                className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                  auditState.kpis.criticalGotchaCount > 0 ? 'text-amber-900' : 'text-emerald-700'
                }`}
              >
                {auditState.kpis.criticalGotchaCount}
              </div>
              <div className="mt-0.5 text-xs text-slate-700">
                {auditState.kpis.mismatchCount > 0
                  ? `${auditState.kpis.mismatchCount} Vout/Pkg conflict${auditState.kpis.mismatchCount > 1 ? 's' : ''}`
                  : 'Review before layout'}
              </div>
            </div>

            <div className="rounded-lg border border-emerald-300 bg-emerald-50/60 p-3.5 col-span-2 sm:col-span-1">
              <div className="text-xs font-semibold text-emerald-950">
                Candidate Drop-In Alts
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-800">
                {auditState.kpis.dropInFoundCount}
              </div>
              <div className="mt-0.5 text-xs text-emerald-900">
                {auditState.kpis.anyAltFoundCount} lines w/ ranked alts
              </div>
            </div>
          </div>

          {/* Status & Category Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Risk / Status Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by audit status">
              {(
                [
                  ['all', `All IC Lines (${auditState.rows.length})`],
                  ['matched', `Matched (${auditState.kpis.matchedCount})`],
                  ['eol', `EOL / NRND (${auditState.kpis.eolNrndCount})`],
                  ['gotchas', `Gotchas & Mismatches (${auditState.kpis.criticalGotchaCount})`],
                  [
                    'unmatched',
                    `Unmatched (${auditState.rows.length - auditState.kpis.matchedCount})`,
                  ],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-md border px-3 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                    filter === key
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Category Filter Toggle */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by part category">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 mr-0.5">
                <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                Category:
              </span>
              {(
                [
                  ['all', 'All'],
                  ['ldo', `${categoryShortLabel('ldo')} (${auditState.kpis.categoryCounts.ldo})`],
                  ['dcdc', `${categoryShortLabel('dcdc')} (${auditState.kpis.categoryCounts.dcdc})`],
                  [
                    'opamp',
                    `${categoryShortLabel('opamp')} (${auditState.kpis.categoryCounts.opamp})`,
                  ],
                ] as const
              ).map(([catKey, catLabel]) => (
                <button
                  key={catKey}
                  type="button"
                  onClick={() => setCategoryFilter(catKey)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                    categoryFilter === catKey
                      ? 'border-sky-800 bg-sky-800 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {catLabel}
                </button>
              ))}
            </div>
          </div>

          {/* Interactive Results Table */}
          <div className="rounded-lg border border-slate-300 bg-white overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-900 text-slate-100 font-mono text-xs uppercase">
                <tr>
                  <th className="px-3.5 py-2.5 text-left whitespace-nowrap">Line / Ref</th>
                  <th className="px-3.5 py-2.5 text-left">BOM MPN &amp; Match</th>
                  <th className="px-3.5 py-2.5 text-left whitespace-nowrap">Package &amp; Status</th>
                  <th className="px-3.5 py-2.5 text-left">EOL, Vout &amp; Gotcha Audit</th>
                  <th className="px-3.5 py-2.5 text-left">Candidate Alternatives &amp; Compare</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-600">
                      No BOM lines match the selected status and category filter.
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row) => {
                    const p = row.matchedPart;
                    const matchBadge =
                      row.matchTier === 'exact'
                        ? {
                            text: 'Exact OPN',
                            cls: 'bg-emerald-50 text-emerald-900 border-emerald-300',
                          }
                        : row.matchTier === 'normalized'
                          ? { text: 'Normalized OPN', cls: 'bg-sky-50 text-sky-900 border-sky-300' }
                          : row.matchTier === 'family_prefix'
                            ? {
                                text: 'Family Prefix',
                                cls: 'bg-amber-50 text-amber-950 border-amber-300',
                              }
                            : {
                                text: 'Unmatched',
                                cls: 'bg-slate-100 text-slate-700 border-slate-300',
                              };

                    const lifeBadge =
                      p?.life === 'EOL'
                        ? 'bg-rose-700 text-white'
                        : p?.life === 'NRND'
                          ? 'bg-amber-700 text-white'
                          : p?.life === 'Active'
                            ? 'bg-emerald-100 text-emerald-950 border border-emerald-300'
                            : 'bg-slate-100 text-slate-700 border border-slate-300';

                    return (
                      <tr
                        key={`${row.input.lineNumber}-${row.input.rawMpn}`}
                        className={
                          p?.life === 'EOL' || row.footprintMismatch || row.voltageMismatch
                            ? 'bg-rose-50/40 hover:bg-rose-50/70'
                            : 'hover:bg-slate-50/80'
                        }
                      >
                        {/* Col 1: Line / Designator / Qty */}
                        <td className="px-3.5 py-3 align-top whitespace-nowrap">
                          <div className="font-mono font-bold text-slate-950">
                            #{row.input.lineNumber} · {row.input.designator}
                          </div>
                          <div className="font-mono text-xs text-slate-600">
                            Qty: {row.input.qty}
                          </div>
                        </td>

                        {/* Col 2: Input MPN & Matched Part Link */}
                        <td className="px-3.5 py-3 align-top min-w-[210px]">
                          <div className="font-mono font-bold text-slate-950 break-all">
                            {row.input.rawMpn}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-bold ${matchBadge.cls}`}
                            >
                              {matchBadge.text}
                            </span>
                            {p && (
                              <Link
                                href={`/en/part/${p.slug}`}
                                onClick={() =>
                                  trackEvent('bom_result_link_click', {
                                    link_type: 'part',
                                    target_slug: p.slug,
                                  })
                                }
                                className="font-mono text-xs font-semibold text-sky-800 hover:underline"
                              >
                                {p.opn} →
                              </Link>
                            )}
                          </div>
                          {p && (
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                              <span>
                                {p.mfg} · {subTopologyLabel(p.sub)}
                              </span>
                              {p.pdf_url && (
                                <a
                                  href={p.pdf_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 font-semibold text-slate-700 hover:text-sky-800 hover:underline"
                                >
                                  PDF
                                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                          )}
                          {!p && row.input.comment && (
                            <div className="mt-1 text-xs text-slate-600 truncate max-w-[220px]">
                              {row.input.comment}
                            </div>
                          )}
                        </td>

                        {/* Col 3: Package, Footprint Conflict & Lifecycle */}
                        <td className="px-3.5 py-3 align-top whitespace-nowrap">
                          {p ? (
                            <div className="space-y-1.5">
                              <span className="inline-block rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-900">
                                {p.pkg}
                              </span>
                              {row.footprintMismatch && (
                                <div className="rounded border border-rose-400 bg-rose-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-rose-950 whitespace-normal max-w-[175px]">
                                  FOOTPRINT MISMATCH
                                  <div className="font-normal text-rose-900">
                                    BOM: {row.footprintMismatch.bomFootprint} ≠ DB:{' '}
                                    {row.footprintMismatch.dbPackage}
                                  </div>
                                </div>
                              )}
                              <div>
                                <span
                                  className={`inline-block rounded px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase ${lifeBadge}`}
                                >
                                  {p.life}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <span className="font-mono text-xs text-slate-600">
                              {row.input.footprint || 'Not Verified'}
                            </span>
                          )}
                        </td>

                        {/* Col 4: Risk, Voltage Mismatch & Gotchas */}
                        <td className="px-3.5 py-3 align-top min-w-[260px]">
                          {!p ? (
                            <span className="text-slate-600">
                              Outside verified LDO / DC-DC / Op-Amp database.
                            </span>
                          ) : (
                            <div className="space-y-1.5">
                              {p.life === 'EOL' && (
                                <div className="flex items-start gap-1.5 text-rose-900 font-semibold">
                                  <AlertOctagon
                                    className="h-3.5 w-3.5 shrink-0 mt-0.5"
                                    aria-hidden="true"
                                  />
                                  <span>OBSOLETE / EOL: Plan active second-source migration.</span>
                                </div>
                              )}
                              {p.life === 'NRND' && (
                                <div className="flex items-start gap-1.5 text-amber-900 font-semibold">
                                  <AlertTriangle
                                    className="h-3.5 w-3.5 shrink-0 mt-0.5"
                                    aria-hidden="true"
                                  />
                                  <span>NRND: Not Recommended for New Designs.</span>
                                </div>
                              )}
                              {row.footprintMismatch && (
                                <div className="flex items-start gap-1.5 text-rose-950 bg-rose-50 border border-rose-300 rounded px-2 py-1 text-xs">
                                  <AlertOctagon
                                    className="h-3.5 w-3.5 shrink-0 text-rose-700 mt-0.5"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    <strong>FOOTPRINT MISMATCH:</strong> BOM specifies{' '}
                                    <code className="font-mono font-bold">
                                      {row.footprintMismatch.bomFootprint}
                                    </code>{' '}
                                    but matched DB OPN is{' '}
                                    <code className="font-mono font-bold">
                                      {row.footprintMismatch.dbPackage}
                                    </code>
                                    . Not physically drop-in compatible.
                                  </span>
                                </div>
                              )}
                              {row.voltageMismatch && (
                                <div className="flex items-start gap-1.5 text-rose-950 bg-rose-50 border border-rose-300 rounded px-2 py-1 text-xs">
                                  <AlertOctagon
                                    className="h-3.5 w-3.5 shrink-0 text-rose-700 mt-0.5"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    <strong className="font-mono">CRITICAL · VOLTAGE_MISMATCH:</strong>{' '}
                                    {row.voltageMismatch.note}
                                  </span>
                                </div>
                              )}
                              {row.matchTier === 'family_prefix' && !row.voltageMismatch && (
                                <div className="flex items-start gap-1.5 text-amber-950 bg-amber-50 border border-amber-200 rounded px-2 py-1 text-xs">
                                  <AlertTriangle
                                    className="h-3.5 w-3.5 shrink-0 text-amber-700 mt-0.5"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    Family prefix match
                                    {row.familyVariantCount > 1
                                      ? ` (${row.familyVariantCount} OPN variants in DB)`
                                      : ''}
                                    : verify exact package &amp; voltage suffix before drop-in swap
                                    (AUD-02).
                                  </span>
                                </div>
                              )}
                              {p.ceramic === false && (
                                <div className="inline-block rounded bg-rose-100 border border-rose-300 px-1.5 py-0.5 font-mono text-[11px] font-bold text-rose-950">
                                  NOT MLCC-STABLE (ESR REQUIRED)
                                </div>
                              )}
                              {p.crit.length > 0 ? (
                                <ul className="space-y-1 text-xs text-slate-800">
                                  {p.crit.slice(0, 2).map((title, idx) => (
                                    <li key={idx} className="flex items-start gap-1.5">
                                      <AlertCircle
                                        className="h-3.5 w-3.5 shrink-0 text-rose-700 mt-0.5"
                                        aria-hidden="true"
                                      />
                                      <span className="leading-snug">{title}</span>
                                    </li>
                                  ))}
                                </ul>
                              ) : p.warn.length > 0 ? (
                                <div className="flex items-start gap-1.5 text-xs text-amber-950">
                                  <AlertTriangle
                                    className="h-3.5 w-3.5 shrink-0 text-amber-700 mt-0.5"
                                    aria-hidden="true"
                                  />
                                  <span>{p.warn[0]}</span>
                                </div>
                              ) : !row.voltageMismatch && !row.footprintMismatch ? (
                                <div className="flex items-center gap-1 text-xs text-emerald-800 font-medium">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  <span>No critical pinout/ESR traps flagged</span>
                                </div>
                              ) : null}
                            </div>
                          )}
                        </td>

                        {/* Col 5: Top Candidate Alternatives, Live Compare & 1:1 Pin Diff Links */}
                        <td className="px-3.5 py-3 align-top min-w-[260px]">
                          {!p ? (
                            <span className="text-slate-600">—</span>
                          ) : p.alts.length === 0 ? (
                            <Link
                              href={`/en/part/${p.slug}`}
                              className="text-sky-800 font-semibold hover:underline"
                            >
                              View Part Specs →
                            </Link>
                          ) : (
                            <div className="space-y-1.5">
                              {(row.voltageMismatch || row.footprintMismatch) && (
                                <p className="text-[11px] font-semibold text-rose-950 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                                  Alternatives below reference {p.opn} ({p.pkg}) — confirm matching
                                  Vout &amp; package before use.
                                </p>
                              )}
                              {p.alts.map((alt) => {
                                const style = getCompatibilityStyle(alt.lvl);
                                return (
                                  <div
                                    key={alt.slug}
                                    className="rounded border border-slate-200 bg-slate-50/90 px-2.5 py-1.5 space-y-1"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                                      <Link
                                        href={`/en/part/${alt.slug}`}
                                        onClick={() =>
                                          trackEvent('bom_result_link_click', {
                                            link_type: 'part',
                                            target_slug: alt.slug,
                                          })
                                        }
                                        className="font-mono text-xs font-bold text-slate-950 hover:text-sky-800 hover:underline"
                                      >
                                        {alt.opn}
                                      </Link>
                                      <span
                                        className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase ${style.badgeBg} ${style.badgeText} ${style.badgeBorder}`}
                                      >
                                        {style.tierCode}: {style.shortLabel}
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700 font-mono">
                                      <span>{alt.pkg}</span>
                                      <div className="flex items-center gap-2.5 font-sans">
                                        <Link
                                          href={buildCompareHref(p.slug, alt.slug)}
                                          onClick={() =>
                                            trackCompareLaunch('bom_checker', p.slug, alt.slug)
                                          }
                                          className="inline-flex items-center gap-0.5 font-bold text-emerald-800 hover:underline"
                                        >
                                          <GitCompareArrows
                                            className="h-3 w-3"
                                            aria-hidden="true"
                                          />
                                          Compare
                                        </Link>
                                        {alt.vs && (
                                          <Link
                                            href={`/en/vs/${alt.vs}`}
                                            onClick={() =>
                                              trackEvent('bom_result_link_click', {
                                                link_type: 'vs',
                                                target_slug: alt.vs ?? '',
                                              })
                                            }
                                            className="font-bold text-sky-800 hover:underline"
                                          >
                                            1:1 Pin Diff →
                                          </Link>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                              {p.hasAlt && (
                                <Link
                                  href={`/en/alt/${p.slug}-alternatives`}
                                  onClick={() =>
                                    trackEvent('bom_result_link_click', {
                                      link_type: 'alt',
                                      target_slug: `${p.slug}-alternatives`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-800 hover:underline pt-0.5"
                                >
                                  All Ranked Alternatives
                                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                                </Link>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Non-Intrusive Phase 4 Micro-SaaS Pro Early Access Funnel */}
      <section
        aria-labelledby="bom-pro-heading"
        className="rounded-lg border border-slate-300 bg-gradient-to-r from-slate-900 to-slate-800 p-5 text-slate-100 flex flex-wrap items-center justify-between gap-4"
      >
        <div className="space-y-1 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Pin2Pin BOM Pro · Phase 4 Early Access
          </div>
          <h2 id="bom-pro-heading" className="text-sm sm:text-base font-bold text-white">
            Need 500-Line Team BOM Audits &amp; Custom ERP Mapping?
          </h2>
          <p className="text-xs text-slate-200 leading-relaxed">
            Unlock 500-line client-side batch audits, saved Altium/KiCad/ERP column profiles,
            multi-package pin-diff batch reports, and priority datasheet onboarding for your team.
          </p>
        </div>
        <a
          href={proWaitlistUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() =>
            trackEvent('bom_pro_waitlist_click', {
              source: 'bom_checker_banner',
              line_count: auditState?.meta.totalIcLines ?? 0,
            })
          }
          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 transition-colors shrink-0"
        >
          Request Pro Early Access ($19/mo)
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </section>
    </div>
  );
}
