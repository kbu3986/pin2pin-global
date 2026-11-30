# Pin2Pin Global — Engineering Case Study

> **System**: Datasheet-Verified Semiconductor Cross-Reference Engine & Zero-Upload BOM Workbench
> **Live Production**: [https://kbu3986.github.io/pin2pin-global/en/](https://kbu3986.github.io/pin2pin-global/en/)
> **Stack**: Node.js ESM (`Zod v3`, `node:test`), Python (`PyMuPDF` / 300 DPI Vision ingest), Next.js 15 App Router (Static Export), React 19, TypeScript, Tailwind CSS v4, GitHub Actions CI, GitHub Pages.

---

## 1. Problem Statement

When a power regulator, buck converter, or op-amp goes EOL or out of stock, hardware engineers typically search distributor parametric tables (DigiKey, Mouser, LCSC) by family name and package code. Those tables systematically fail on **sub-package physical hazards**:

1. **Single-letter ordering suffix pin reversals** inside the exact same datasheet (e.g., `AP7313-33SAG-7` vs `AP7313-33SRG-7` swaps `VIN` and `GND` on SOT-23-3).
2. **Exposed thermal tab potential conflicts** (e.g., `AMS1117-3.3` tab is `VOUT = +3.3 V`, while `LM2937IMP-3.3/NOPB` tab is `GND = 0 V` on identical SOT-223-3 pads).
3. **Hidden electrical cliffs behind identical pinouts** (e.g., `TPS54302DDCR` vs `TPS563201DDCR` shares an identical 6-pin pinout, yet differs in `VREF` `0.596 V` vs `0.768 V` and `EN` abs max `7.0 V` vs `19.0 V`).
4. **BOM confidentiality barriers** that prevent engineers from uploading proprietary manufacturing BOMs to cloud-hosted cross-reference tools.

**Goal**: Build a zero-scraping, deterministically verified semiconductor cross-reference pipeline and static web workbench that catches Rev-A board-destroying traps before layout, while keeping user BOM data 100% inside browser memory.

---

## 2. Architecture & Verification Guardrails

Pin2Pin Global enforces a 5-stage deterministic pipeline where unverified or physically contradictory data cannot reach production HTML:

```mermaid
flowchart LR
    S0["Stage 0: Official PDF Ingest (Text + 300 DPI PNG)"] -->|Low Text Ratio| Q["UNSUPPORTED_SCAN Quarantine (Exit 3)"]
    S0 --> S1["Stage 1: Structured Extraction (Page-Cited JSON)"]
    S1 --> S2["Stage 2: Zod v2 + Physics Verifier"]
    S2 --> S3["Stage 3: Deterministic Xref Engine (a < b Slugs)"]
    S3 --> S4["Stage 4: Next.js 15 Static Export (409 Pages)"]
    S4 --> S5["Stage 5: 7-Gate HTML, Link & SEO QA Gate"]
```

### Key Guardrails
- **Dual-Path Official PDF Ingest (`pipeline/stage0_pdf_ingest.py`)**: Uses manufacturer-origin PDFs only. Extracts `[PAGE N]` text/tables and renders pinout, thermal, and absolute-maximum pages at **300 DPI PNG** for visual verification. Image-only scanned PDFs with zero selectable text layer trigger `UNSUPPORTED_SCAN` (exit code `3`) and are explicitly rejected by Stage 2 (`AUD-01`).
- **2-Tier Strict OPN Schema (`schemas/part-schema.v2.mjs`)**: Enforces `Family 1:N OPN` granularity. Every JSON record binds one orderable part number to one JEDEC package, mandatory `pinout_view` (`TOP_VIEW` / `BOTTOM_VIEW`), `exposed_pad.net`, `tj_max_c`, `theta_ja_c_per_w`, and integer page citations.
- **Deterministic Physics Verifier (`pipeline/stage2_physics_verifier.mjs`)**: Rejects records where `V_abs < V_rec`, pin array length disagrees with `package.pin_count`, citations exceed PDF page count, or `parse_source_mode === 'UNSUPPORTED_SCAN'`.
- **Canonical Cross-Reference Engine (`pipeline/stage3_xref_engine.mjs`)**: Generates 1:1 comparisons in strict alphabetical `slugA < slugB` order (preventing duplicate reversed routes) and gates `LEVEL_1_CANDIDATE_DROP_IN` behind exact package, pinout, tab-net, and electrical margin rules.
- **Stage 5 Automated QA Gate (`pipeline/stage5_qa_gate.mjs`)**: Audits the static `web/out` bundle across 7 checks: sitemap-to-manifest parity, HTML file existence, zero `NaN`/`undefined`/`[object Object]`/empty `<td>` in rendered DOM, mandatory AUD-04 engineering disclaimers + canonical tags + valid JSON-LD (zero `FAQPage`), zero broken internal links across 10,000+ hrefs, alphabetical VS slug invariant, and embedded pinout `<svg>` + >=12 spec rows per part page.

---

## 3. Real Hardware Traps Caught

| Trap Class | Verified Pair | Root Cause Caught via Dual-Path Verification | Verdict |
| :--- | :--- | :--- | :--- |
| **Suffix Pin Swap** | `AP7313-33SAG-7` vs `AP7313-33SRG-7` | Single-letter ordering code flips Pin 1 (`IN`) and Pin 3 (`GND`) on `SOT-23-3`. | `LEVEL_3_LAYOUT_CHANGE` |
| **Thermal Tab Short** | `AMS1117-3.3` vs `LM2937IMP-3.3/NOPB` | `SOT-223-3` tab potential changes from `VOUT (+3.3 V)` to `GND (0 V)`, plus `AMS1117` requires tantalum ESR while MLCCs oscillate. | `LEVEL_3_LAYOUT_CHANGE` |
| **Pin-Identical Electrical Cliff** | `TPS54302DDCR` vs `TPS563201DDCR` | Identical 6-pin `SOT-23-6` pinout, but `VREF` shifts from `0.596 V` to `0.768 V` (+28.9% output overvoltage if resistor divider unchanged) and `EN` abs max drops from `19 V` to `7.0 V`. | `LEVEL_2_TUNING_REQUIRED` |
| **Topology Mismatch** | `LM358DR` vs `LM393DR` | Identical `SOIC-8` pinout, but `LM393DR` is an open-collector comparator lacking internal compensation and push-pull output stage. | `LEVEL_3_LAYOUT_CHANGE` |
| **Inverted Enable Polarity** | `LM2596SX-5.0/NOPB` | Pin 5 (`ON/OFF`) is **Active-Low**, opposite of modern synchronous buck converters. | Explicit gotcha + pin role flag |
| **Revision & EOL Drift** | `NE5532DR` / `CAT6219-330TD-GT3` | TI Rev K derated supply/slew specs; full-page EOL watermark invisible to plain text extraction was caught on 300 DPI PNG review. | Lifecycle & revision metadata locked |

---

## 4. Quantitative Metrics (Production Snapshot)

| Metric | Verified Value | Source / Gate |
| :--- | :--- | :--- |
| **Verified Golden OPNs** | **88 parts** (`38` LDO · `26` DC-DC · `24` Op-Amp/Comparator) | `data/parts/**` + `verify:schema` |
| **Unique JEDEC Packages** | **15 packages** (`SOT-23-5`, `SOIC-8`, `SOT-223-3`, `TSOT-23-6`, etc.) | `data/parts/**` |
| **300 DPI Vision Pinout Coverage** | **88 / 88 (100%)** | `package.pinout_vision_verified` |
| **Official Manufacturer PDFs Alive** | **81 / 81 (100%)** · `0` revision drifts | `npm run health:check` |
| **1:1 Pin-Diff Comparisons (`vs`)** | **203 pairs** (`4` Level 1 · `119` Level 2 · `80` Level 3) | `data/generated/xref-index.json` |
| **Canonical EN Static Pages** | **409 pages** (`88` part + `88` alt + `203` vs + `11` guides + `7` tools + `12` core) | `web/public/sitemap.xml` |
| **Stage 5 Static QA Gates** | **7 / 7 PASS** (0 broken links, 0 `NaN`/`undefined`, 100% disclaimers) | `npm run qa:gate` |
| **BOM Data Sent to Server** | **0 bytes** (100% browser memory CSV parse + local `.md` export) | `BomCheckerClient.tsx` |

---

## 5. Engineering Trade-Offs & Troubleshooting

### Trade-Off 1: Static Export (`output: 'export'`) vs. Dynamic Server DB
- **Choice**: Pre-render all 409 pages into static HTML/JSON at build time and host on GitHub Pages.
- **Why**: Semiconductor datasheet specs change infrequently (revision-driven), while static HTML delivers sub-100ms global CDN TTFB, zero database/hosting operational cost, and enables deterministic pre-deploy auditing of every single rendered `<td>` and `<a href>` in `web/out`.
- **Mitigation**: Client-side interactivity (freeform OPN comparator, live SVG thermal/ripple/Bode calculators, Zero-Upload BOM checker, Markdown sign-off export) runs directly in React 19 against bundled verified JSON.

### Trade-Off 2: Zero-Dependency Inline SVG Charts vs. Heavy Charting Libraries
- **Choice**: Hand-crafted responsive inline SVG charts for Thermal Derating ($T_J$ vs. $I_{OUT}$), Inductor Current Waveform ($i_L(t)$), and Closed-Loop Bode Magnitude plots.
- **Why**: Avoids shipping 150+ KB of charting bundle weight, preserves crisp vector typography in print/PDF engineering sign-offs, and gives exact control over physical limit overlays ($T_{J,\max}$, CCM/DCM 0 A boundary, $f_{-3\text{dB}}$ / $f_{\text{FPBW}}$ markers).

### Troubleshooting Lesson: Next.js RSC Flight Payload False Positives in Stage 5 QA
- **Issue**: Initial HTML regex scans for `undefined` and `NaN` across `web/out/**/*.html` triggered false positives on Next.js 15 App Router RSC hydration `<script>` payloads.
- **Fix**: `pipeline/stage5_qa_gate.mjs` strips `<script>`, `<style>`, `<noscript>`, and HTML comments before auditing visible DOM text and `<td>` cells, ensuring zero false positives while still catching any real rendering defect.

### Troubleshooting Lesson: Scanned Legacy PDFs Without Text Layers
- **Issue**: Older semiconductor datasheets occasionally ship as rasterized scans where text extractors return empty strings, risking silent `null` spec hallucination.
- **Fix**: Added an explicit `AUD-01` regression fixture (`data/audit/unsupported-scan-regression.json`) proving Stage 0 exits with code `3` (`UNSUPPORTED_SCAN`) and Stage 2 blocks publication with a hard error.
