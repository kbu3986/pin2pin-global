# Pin2Pin Global — Datasheet-Verified Semiconductor Pinout & Cross-Reference DB

[![Status](https://img.shields.io/badge/Status-Portfolio%20Archive%20(Live)-64748b?style=flat-square)](https://kbu3986.github.io/pin2pin-global/en/)
[![Live Site](https://img.shields.io/badge/Live-895%20Verified%20EN%20Pages-059669?style=flat-square)](https://kbu3986.github.io/pin2pin-global/en/)
[![Verified OPNs](https://img.shields.io/badge/Verified%20OPNs-184%20Parts%20%7C%20496%20Pin%20Diffs-0f172a?style=flat-square)](https://kbu3986.github.io/pin2pin-global/en/catalog/)
[![Stage 5 QA Gate](https://img.shields.io/badge/Stage%205%20QA-8%2F8%20Gates%20PASS-16a34a?style=flat-square)](https://kbu3986.github.io/pin2pin-global/en/methodology/)
[![Tests](https://img.shields.io/badge/Tests-57%2F57%20node%3Atest%20PASS-16a34a?style=flat-square)](./tests/)
[![Zero-Upload BOM](https://img.shields.io/badge/BOM%20Checker-Zero--Upload%20Browser%20Memory-0284c7?style=flat-square)](https://kbu3986.github.io/pin2pin-global/en/tools/bom-checker/)

> **Archive Notice**: Active automated expansion is frozen as of `2026-12` following a 34-day pilot KPI gate review. The verified 184-OPN dataset, 5-stage verification pipeline, automated test suite, and live GitHub Pages engineering workbench remain preserved as an open engineering portfolio reference.

**Pin2Pin Global** is an open, datasheet-verified semiconductor cross-reference and pin-compatibility engineering workbench built to prevent Rev-A PCB power shorts, MLCC ESR oscillation, `VREF` overvoltage, and EOL substitution failures. Every parameter is extracted strictly from official manufacturer PDFs with 300 DPI visual pinout verification and deterministic physics gating.

- **Engineering Case Study (한국어)**: [docs/PORTFOLIO-CASE-STUDY.md](./docs/PORTFOLIO-CASE-STUDY.md)
- **Live Engineering Workbench**: [https://kbu3986.github.io/pin2pin-global/en/](https://kbu3986.github.io/pin2pin-global/en/)
- **Interactive Freeform Comparator**: [https://kbu3986.github.io/pin2pin-global/en/compare/](https://kbu3986.github.io/pin2pin-global/en/compare/)
- **Package Pinout Trap Matrix**: [https://kbu3986.github.io/pin2pin-global/en/packages/](https://kbu3986.github.io/pin2pin-global/en/packages/)
- **Zero-Upload Client-Side BOM Checker**: [https://kbu3986.github.io/pin2pin-global/en/tools/bom-checker/](https://kbu3986.github.io/pin2pin-global/en/tools/bom-checker/) *(100% browser memory — zero bytes leave your machine)*
- **7 Interactive Engineering Tools**: [https://kbu3986.github.io/pin2pin-global/en/tools/](https://kbu3986.github.io/pin2pin-global/en/tools/)
- **12 Deep Engineering Field Guides**: [https://kbu3986.github.io/pin2pin-global/en/guides/](https://kbu3986.github.io/pin2pin-global/en/guides/)

---

## System Architecture

```mermaid
flowchart LR
    A["Official Manufacturer PDFs (174 Live)"] --> B["Stage 0: Dual-Path Ingest (Text + 300 DPI PNG Vision)"]
    B -->|Image-Only Scan| Q["UNSUPPORTED_SCAN Quarantine"]
    B --> C["Stage 2: Zod v2 Schema & Physics Verifier (184 OPNs)"]
    C --> D["Stage 3: Deterministic Xref Engine (496 VS + 184 Alt)"]
    D --> E["Next.js 15 App Router Static Export (895 EN Pages)"]
    E --> F["Stage 5: 8-Gate HTML, Link & SEO QA Gate"]
    F --> G["GitHub Pages Zero-Downtime CDN"]
```

---

## Real Hardware Traps Caught by 300 DPI Vision

Distributor parametric filters group parts by generic family name, hiding lethal package-level hazards. Across **496 verified 1:1 comparisons**, only **8 pairs (1.6%)** qualify as `LEVEL_1_CANDIDATE_DROP_IN`, while **298 (60.1%)** require passive/thermal tuning and **190 (38.3%)** require a PCB layout change:

| Real Trap Caught by 300 DPI Vision | Example OPN Comparison | Failure Mode Prevented |
| :--- | :--- | :--- |
| **SOT-23-3 single-letter pin reversal** | [AP7313-33SAG-7 vs AP7313-33SRG-7](https://kbu3986.github.io/pin2pin-global/en/vs/ap7313-33sag-7-vs-ap7313-33srg-7/) | Reverses `VIN` (Pin 1) and `GND` (Pin 3) inside the same datasheet |
| **SOT-223 thermal tab potential short** | [AMS1117-3.3 vs LM2937IMP-3.3/NOPB](https://kbu3986.github.io/pin2pin-global/en/vs/ams1117-3-3-vs-lm2937imp-3-3-nopb/) | `Tab = VOUT (+3.3 V)` vs `Tab = GND (0 V)` direct power rail short |
| **6-pin Buck `VREF` & `EN` cliff** | [TPS54302DDCR vs TPS563201DDCR](https://kbu3986.github.io/pin2pin-global/en/vs/tps54302ddcr-vs-tps563201ddcr/) | Identical pinout, but `0.596 V` vs `0.768 V` `VREF` and `7 V` vs `19 V` `EN` abs max |
| **Op-Amp vs Open-Collector Comparator** | [LM358DR vs LM393DR](https://kbu3986.github.io/pin2pin-global/en/vs/lm358dr-vs-lm393dr/) | Identical SOIC-8 pinout; missing pull-up & MHz linear instability |
| **Datasheet revision & EOL watermark drift** | [NE5532DR](https://kbu3986.github.io/pin2pin-global/en/part/ne5532dr/) · [CAT6219-330TD-GT3](https://kbu3986.github.io/pin2pin-global/en/part/cat6219-330td-gt3/) | TI Rev K ±18 V / 5 V/µs derating; full-page EOL watermark caught via Vision |

---

## Interactive Engineering Workbench Features

- **SVG Pinout Diff & PCB Bottom-View Mirror** – Side-by-side package pinout visualizers with net-role coloring, exposed-pad/tab potential flags, and bottom-view PCB mirror toggle to eliminate mirror-image footprint mistakes.
- **Real-Time Interactive SVG Engineering Charts** – Zero-dependency, responsive inline SVG plots across bench calculators:
  - **LDO Thermal Derating Curve**: $T_J$ vs. load current $I_{OUT}$ ($0$ to $1.5\times$ rated max) with live operating point, $T_{J,\max}$ limit line, and thermal margin.
  - **DC-DC Inductor Current Waveform**: $i_L(t)$ over two switching cycles showing $I_{avg}$, $I_{peak}$, $I_{valley}$, $\Delta I_L$, and CCM/DCM boundary.
  - **Op-Amp Closed-Loop Bode Magnitude Plot**: Gain (dB) vs. log frequency showing open-loop GBWP roll-off, $f_{-3\text{dB}}$, full-power bandwidth $f_{\text{FPBW}}$, and signal frequency marker.
- **One-Click Engineering Sign-Off Report Export** – Export any 1:1 comparison or BOM audit as a structured Markdown sign-off report (`Copy Markdown`, `Download .md`, or `Print / PDF`) with pin-by-pin diffs, compatibility verdict, hazards, official datasheet links, and mandatory safety disclaimers.
- **Zero-Upload BOM CSV Checker** – Client-side browser-memory BOM parser with 1-click **Load Demo BOM (3 Rev-A Traps)** and instant Markdown audit report download.

---

## Engineering Design Decisions (ADR)

| Decision | Choice Made | Why (Trade-off & Guardrail) |
| :--- | :--- | :--- |
| **Data Provenance** | Official Manufacturer PDFs + 300 DPI PNG Vision (`Zero Scraping`) | Distributor APIs/HTML flatten package variants and strip footnoted traps. Dual-path text + Vision catches single-letter pin swaps and EOL watermarks while quarantining image-only scans (`UNSUPPORTED_SCAN`). |
| **Part Granularity** | Strict 2-Tier `Family 1:N OPN` Schema (`schemas/part-schema.v2.mjs`) | Maps one orderable part number 1:1 to one JEDEC package, `pinout_view`, `exposed_pad.net`, and page-cited thermal/abs-max specs. Prevents false `Level 1 Drop-In` across mismatched packages. |
| **BOM Privacy** | 100% Client-Side Browser Memory (`Zero-Upload`) | Hardware teams cannot upload proprietary manufacturing BOMs to third-party servers. Parsing CSVs strictly in-browser guarantees zero network exfiltration. |
| **Deployment & Hosting** | Next.js 15 App Router Static Export + Stage 5 QA Gate on GitHub Pages | Pre-renders all 895 canonical EN pages at build time with zero server runtime cost, deterministic SEO/JSON-LD verification, and 100% reproducible static audits before publish. |
| **KPI-Gated Operations** | Automated D+21/D+30 Freeze Gate (`docs/05-RISK-AND-KPI-AUDIT.md`) | Halts automated expansion cleanly when search indexing falls below threshold instead of burning compute on unindexed pages. |

---

## Final Dataset & Verification Snapshot

- **184 Verified OPNs** across 3 core analog/power categories (`70 LDO`, `59 DC-DC Buck/Boost`, `55 Op-Amp / Comparator`), **18 unique JEDEC packages**, and **4 manufacturers** (Texas Instruments, Diodes Incorporated, onsemi, Advanced Monolithic Systems).
- **184 / 184 (100%)** pinouts visually verified at 300 DPI; **174 / 174** official manufacturer PDF URLs verified live (`0` revision drifts as of final `2026-12-14` audit).
- **895 Canonical EN Pages** (`184` part specs + `184` alternative hubs + `496` alphabetical VS diffs + `12` field guides + `7` bench tools + `12` core/hub/trust pages).
- **Stage 5 QA Gate (8/8 PASS)** (`56,244` internal links checked, `0` broken) + **57/57 `node:test` PASS** across 13 suites covering Zod v2 schema invariants, deterministic physics rules, hardware trap cross-reference pairs, telemetry/KPI gate logic, and zero-PII hygiene.

---

## Local Commands

```bash
npm test                # Run zero-dependency node:test unit & integrity test suite (57 tests)
npm run verify:schema   # Stage 2: Zod v2 + deterministic physics checks on all 184 Golden Parts
npm run sync:manifest   # Sync pilot-manifest.json & backlog status from verified parts
npm run build:xref      # Stage 3: Regenerate all 184 alt hubs & 496 alphabetical vs comparisons
npm run web:dev         # Next.js 15 local development server
npm run web:build       # Next.js 15 static export (web/out) + sitemap.xml / robots.txt
npm run qa:gate         # Stage 5: Run all 8 automated static HTML, link, tree & SEO QA gates
npm run health:check    # Verify live official PDF links, revision drift & production CDN 200 OK
```

---

## Engineering Disclaimer

All cross-reference recommendations are strictly **Engineering Reference Only (`Candidate Drop-In — Verify Datasheet Before Production`)**. Always verify pinout, thermal derating, and absolute maximum ratings against the latest official manufacturer datasheet prior to PCB layout or production. Not approved for medical (IEC 60601), automotive (AEC-Q100), aerospace, or life-support safety-critical systems.
