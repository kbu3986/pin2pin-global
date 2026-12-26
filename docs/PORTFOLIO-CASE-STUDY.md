# Pin2Pin Global — 엔지니어링 포트폴리오 케이스 스터디

> **프로젝트**: 제조사 공식 데이터시트 기반 반도체 핀호환 교차검증 엔진 & Zero-Upload BOM 워크벤치
> **현재 상태**: Portfolio Archive (`2026-12` D+34 KPI 게이트 평가 후 자동 증축 동결 · 라이브 워크벤치 및 오픈 검증 데이터셋 영구 보존)
> **라이브 프로덕션**: [https://kbu3986.github.io/pin2pin-global/en/](https://kbu3986.github.io/pin2pin-global/en/)
> **기술 스택**: Node.js ESM (`Zod v3`, `node:test`), Python (`PyMuPDF` · 300 DPI Vision 수집), Next.js 15 App Router (Static Export), React 19, TypeScript, Tailwind CSS v4, GitHub Pages

---

## 1. 문제 정의 (Problem Statement)

전원 레귤레이터(LDO), DC-DC 컨버터, Op-Amp가 단종(EOL)되거나 수급이 막힐 때, 하드웨어 엔지니어는 주로 유통사(DigiKey, Mouser, LCSC)의 파라메트릭 필터로 패밀리명과 패키지 코드를 검색합니다. 그러나 유통사 필터는 **패키지 내부의 치명적 물리·전기적 함정**을 구조적으로 걸러내지 못합니다.

1. **주문코드 한 글자 차이로 발생하는 핀 반전** – 동일 데이터시트 내에서도 `AP7313-33SAG-7`과 `AP7313-33SRG-7`은 `SOT-23-3`의 `VIN`과 `GND` 핀이 정반대입니다.
2. **방열 탭(Exposed Tab) 전위 충돌** – 외형이 동일한 `SOT-223-3`이라도 `AMS1117-3.3`은 탭이 `VOUT(+3.3 V)`인 반면 `LM2937IMP-3.3/NOPB`는 `GND(0 V)`여서, 그대로 교체하면 PCB 전원 레일이 즉시 쇼트됩니다.
3. **동일 핀아웃 뒤에 숨은 전기적 절벽** – `TPS54302DDCR`과 `TPS563201DDCR`은 6핀 핀아웃이 100% 같지만 기준전압(`VREF`)이 `0.596 V` vs `0.768 V`로 다르고(피드백 저항 미수정 시 출력 +28.9% 과전압), `EN` 절대최대정격도 `19 V` vs `7.0 V`로 급감합니다.
4. **사내 BOM 기밀 유출 장벽** – 제조 기업·개발팀 보안 정책상 기밀 BOM CSV 파일을 외부 클라우드 서버에 업로드하는 도구는 실무에서 사용할 수 없습니다.

**목표**: 유통사 스크래핑 없이 제조사 공식 PDF와 300 DPI Vision 교차검증, 결정론적 물리 검증 파이프라인을 통해 Rev-A 보드 파손 함정을 사전 차단하고, 사용자의 BOM 데이터는 단 1바이트도 서버로 전송하지 않는 100% 브라우저 메모리(Zero-Upload) 기반 엔지니어링 워크벤치를 구축했습니다.

---

## 2. 아키텍처 및 검증 가드레일 (Architecture & Guardrails)

Pin2Pin Global은 미검증 데이터나 물리적으로 모순된 스펙이 프로덕션 HTML에 도달할 수 없도록 **5단계 결정론적 파이프라인**으로 설계했습니다.

```mermaid
flowchart LR
    S0["Stage 0: 공식 PDF 수집 (텍스트 + 300 DPI PNG)"] -->|텍스트 레이어 부재| Q["UNSUPPORTED_SCAN 격리 (Exit 3)"]
    S0 --> S1["Stage 1: 구조화 추출 (페이지 인용 JSON)"]
    S1 --> S2["Stage 2: Zod v2 + 물리 정합성 검증 (184 OPNs)"]
    S2 --> S3["Stage 3: 결정론적 교차참조 엔진 (496 VS + 184 Alt)"]
    S3 --> S4["Stage 4: Next.js 15 정적 Export (895 페이지)"]
    S4 --> S5["Stage 5: 8대 HTML · 링크 · 트리 · SEO QA 게이트"]
```

### 핵심 설계 가드레일
- **Dual-Path 공식 PDF 수집 (`pipeline/stage0_pdf_ingest.py`)** – 제조사 공식 도메인 PDF만 허용합니다. `[PAGE N]` 기준 텍스트·테이블 추출과 함께 핀아웃·열저항·절대최대정격 페이지를 **300 DPI PNG**로 렌더링해 시각 검증을 병행합니다. 텍스트 레이어가 없는 구형 스캔 PDF는 `UNSUPPORTED_SCAN`(Exit Code `3`)으로 자동 격리하며 Stage 2에서 배포를 차단합니다(`AUD-01`).
- **2계층 엄격 OPN 스키마 (`schemas/part-schema.v2.mjs`)** – `Family 1:N OPN` 구조를 강제합니다. 모든 JSON 레코드는 단일 주문코드(OPN)와 단일 JEDEC 패키지를 1:1로 바인딩하며, `pinout_view`(`TOP_VIEW`/`BOTTOM_VIEW`), `exposed_pad.net`, `tj_max_c`, `theta_ja_c_per_w`, 정수 페이지 인용 번호를 필수 필드로 요구합니다.
- **결정론적 물리 검증기 (`pipeline/stage2_physics_verifier.mjs`)** – `V_abs < V_rec` 모순, 핀 배열 개수와 `package.pin_count` 불일치, PDF 총 페이지 수를 초과하는 허위 인용, `UNSUPPORTED_SCAN` 잔류 레코드를 빌드 전에 즉시 차단합니다.
- **정규화 교차참조 엔진 (`pipeline/stage3_xref_engine.mjs`)** – 모든 1:1 비교 페이지를 알파벳순 `slugA < slugB`로 정규화해 중복 URL을 원천 차단하고, 패키지·핀아웃·탭 전위·전기적 마진이 모두 일치할 때만 `LEVEL_1_CANDIDATE_DROP_IN` 판정을 허용합니다.
- **Stage 5 자동화 QA 게이트 (`pipeline/stage5_qa_gate.mjs`)** – 빌드된 정적 산출물(`web/out`) 전체에 대해 8개 게이트를 자동 검사합니다: ① Sitemap·매니페스트 1:1 일치, ② HTML 파일 실존, ③ 렌더링 DOM 내 `NaN`/`undefined`/`[object Object]`/빈 `<td>` 0건, ④ 필수 엔지니어링 면책 조항(`AUD-04`)·Canonical·JSON-LD 무결성, ⑤ **56,244개 내부 링크** 중 깨진 링크 0건, ⑥ VS 슬러그 알파벳 정렬 불변식, ⑦ 부품 페이지당 SVG 핀아웃 도면 및 12개 이상 스펙 행 존재 여부, ⑧ 출력 트리 위생(관리자·디버그·민감 산출물 0건).

---

## 3. 실제 탐지한 하드웨어 설계 함정 사례

| 함정 유형 | 검증 완료 비교 쌍 | Dual-Path 검증으로 잡아낸 근본 원인 | 판정 등급 |
| :--- | :--- | :--- | :--- |
| **접미사 핀 반전** | `AP7313-33SAG-7` vs `AP7313-33SRG-7` | `SOT-23-3` 주문코드 한 글자 차이로 1번(`IN`)·3번(`GND`) 핀 위치 역전 | `LEVEL_3_LAYOUT_CHANGE` |
| **방열 탭 쇼트** | `AMS1117-3.3` vs `LM2937IMP-3.3/NOPB` | `SOT-223-3` 탭 전위가 `VOUT(+3.3 V)`에서 `GND(0 V)`로 변경 + `AMS1117`의 MLCC 저-ESR 발진 위험 | `LEVEL_3_LAYOUT_CHANGE` |
| **동일 핀아웃 전기적 절벽** | `TPS54302DDCR` vs `TPS563201DDCR` | 6핀 `SOT-23-6` 핀아웃은 완전 동일하나 `VREF`(`0.596 V` vs `0.768 V`, +28.9% 과전압) 및 `EN` 최대정격(`19 V` vs `7.0 V`) 급감 | `LEVEL_2_TUNING_REQUIRED` |
| **토폴로지 불일치** | `LM358DR` vs `LM393DR` | `SOIC-8` 핀아웃은 같으나 `LM393DR`은 내부 보상·푸시풀 출력이 없는 오픈콜렉터 비교기 | `LEVEL_3_LAYOUT_CHANGE` |
| **Enable 극성 반전** | `LM2596SX-5.0/NOPB` | 5번 핀(`ON/OFF`)이 최신 동기식 벅 컨버터와 반대인 **Active-Low** 동작 | 전용 경고 플래그 + 핀 역할 명시 |
| **리비전·EOL 워터마크 드리프트** | `NE5532DR` · `CAT6219-330TD-GT3` | TI Rev K의 전원/슬루율 스펙 하향 조정 및 텍스트 파서에서 누락되는 전면 EOL 워터마크를 300 DPI PNG로 검출 | 라이프사이클·리비전 메타데이터 고정 |

---

## 4. 정량적 성과 (최종 아카이브 실측 기준)

| 지표 | 실측 수치 | 검증 출처 / 게이트 |
| :--- | :--- | :--- |
| **검증 완료 Golden OPN** | **184종** (LDO `70` · DC-DC `59` · Op-Amp/비교기 `55`) | `data/parts/**` · `npm run verify:schema` |
| **지원 JEDEC 패키지** | **18종** (`DFN-6`, `SC-70-5/6`, `SOIC-8/8E`, `SOT-23-3/5/6`, `TSOT-23-5/6`, `SOT-89-3`, `SOT-223-3`, `SOT-563`, `TO-252-3`, `TO-263-5`, `VSON-10/14`, `WSON-6`) | `data/parts/**` |
| **300 DPI Vision 핀아웃 검증률** | **184 / 184 (100%)** | `package.pinout_vision_verified` |
| **제조사 공식 PDF 생존율** | **174 / 174 (100%)** · 리비전 드리프트 `0건` (`2026-12-14` 기준) | `npm run health:check` |
| **1:1 핀 디프 비교 (`vs`)** | **496쌍** (Level 1 `8` · Level 2 `298` · Level 3 `190`) | `data/generated/vs/**` |
| **정적 생성 EN 페이지** | **895페이지** (부품 `184` · 대체허브 `184` · 비교 `496` · 가이드 `12` · 도구 `7` · 코어/신뢰 `12`) | `web/public/sitemap.xml` |
| **자동화 테스트 & QA 게이트** | **`node:test` 57/57 PASS (13 suites)** · **Stage 5 QA 8/8 PASS** (내부 링크 `56,244건`, 오류 `0건`) | `npm test` · `npm run qa:gate` |
| **BOM 서버 전송 바이트** | **0 bytes** (100% 브라우저 메모리 CSV 파싱 · 로컬 `.md` 리포트 생성) | `BomCheckerClient.tsx` |

---

## 5. 엔지니어링 의사결정 및 트러블슈팅

### 의사결정 1: 정적 Export (`output: 'export'`) vs 동적 서버 DB
- **선택**: 895개 페이지 전체를 빌드 타임에 정적 HTML/JSON으로 사전 렌더링하여 GitHub Pages에 호스팅.
- **근거**: 반도체 데이터시트 스펙은 리비전 단위로 드물게 갱신되는 반면, 정적 Export는 글로벌 CDN 기준 100 ms 미만의 응답 속도, DB/서버 운영 비용 0원, 그리고 배포 전 `web/out`의 모든 `<td>`와 `<a href>`를 결정론적으로 전수 감사할 수 있는 이점을 제공합니다.
- **보완**: 자유 비교 워크벤치, 실시간 SVG 계산기 3종, Zero-Upload BOM 체커, Markdown 설계 리뷰 리포트 Export는 번들링된 검증 JSON 위에서 React 19 클라이언트로 즉시 동작합니다.

### 의사결정 2: 무의존성 인라인 SVG 차트 vs 대형 차트 라이브러리
- **선택**: LDO 열 디레이팅 커브($T_J$ vs $I_{OUT}$), DC-DC 2주기 인덕터 리플 파형($i_L(t)$), Op-Amp 폐루프 보드 선도(Bode Magnitude Plot)를 외부 라이브러리 없이 순수 반응형 인라인 SVG로 구현.
- **근거**: 150 KB 이상의 차트 번들 오버헤드를 제거하고, 설계 리뷰 인쇄/PDF 출력 시에도 벡터 선명도를 유지하며, 물리적 한계선($T_{J,\max}$, CCM/DCM 0 A 경계, $f_{-3\text{dB}}$ / $f_{\text{FPBW}}$ 슬루율 왜곡 구간)을 픽셀 단위로 정밀 제어할 수 있습니다.

### 트러블슈팅 1: Stage 5 QA 게이트의 Next.js RSC 페이로드 오탐 해결
- **문제**: 초기 `web/out/**/*.html` 전수 정규식 검사에서 `undefined`와 `NaN`을 탐지할 때, Next.js 15 App Router의 RSC 하이드레이션 `<script>` 페이로드 문자열이 오탐(False Positive)으로 잡히는 문제가 발생했습니다.
- **해결**: `pipeline/stage5_qa_gate.mjs`가 가시 DOM 텍스트와 `<td>` 셀을 감사하기 전에 `<script>`, `<style>`, `<noscript>`, HTML 주석 블록을 정확히 제거하도록 개선하여 오탐 0건을 달성하면서도 실제 렌더링 결함은 100% 탐지하도록 유지했습니다.

### 트러블슈팅 2: 텍스트 레이어가 없는 구형 스캔 PDF의 묵시적 할루시네이션 방지
- **문제**: 일부 구형 제조사 데이터시트는 이미지 스캔 PDF로 제공되어 텍스트 추출기가 빈 문자열을 반환하고, 이로 인해 스펙 필드가 `null`로 조용히 누락되거나 추정값으로 오염될 위험이 있었습니다.
- **해결**: `AUD-01` 회귀 테스트 픽스처(`data/audit/unsupported-scan-regression.json`)와 `tests/schema-and-physics.test.mjs` 단위 테스트를 구축해 Stage 0이 Exit Code `3`(`UNSUPPORTED_SCAN`)으로 격리하고 Stage 2가 하드 에러로 배포를 차단함을 지속 검증합니다.

### 운영 회고: 데이터 기반 D+34 파일럿 아카이브 결정
- **실측 관찰**: 헤드리스 GA4/GSC 텔레메트리(`scripts/telemetry-report.mjs`, `scripts/telemetry-admin.mjs`)로 34일간 운영을 추적한 결과, 기술적 QA·크롤링 허용(`200 OK`, `robots: ALLOWED`, `canonical` 일치)은 100% 정상이었으나 공유 서브경로(`github.io/<repo>`) 호스팅과 대형 허브 페이지의 정적 RSC 페이로드 비대화(`/en/packages/` 2.4 MB, `/en/vs/` 1.2 MB)가 겹치며 구글 검색 색인이 정체됐습니다.
- **의사결정**: 사전에 정의한 [`docs/05-RISK-AND-KPI-AUDIT.md`](./05-RISK-AND-KPI-AUDIT.md)의 D+21/D+30 `FREEZE` 게이트를 기계적으로 적용해 추가 컴퓨트·자동화 증축을 즉시 중단하고, 검증 완료된 184 OPN 데이터셋과 라이브 워크벤치를 운영비 0원 포트폴리오 아카이브로 보존했습니다. 향후 재런칭 시에는 **① 독립 커스텀 도메인 분리, ② 허브 페이지 RSC 직렬화 경량화 및 페이지네이션**을 1순위로 적용합니다.
