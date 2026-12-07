'use client';

import React from 'react';
import { niceCeil } from '@/lib/calculators/calc-utils';
import { computeLdoJunctionTempC } from '@/lib/calculators/ldo-thermal';

export interface ThermalCurveProps {
  vin: number;
  vout: number;
  iqUa: number;
  ta: number;
  thetaJa: number;
  tjMax: number;
  ioutMa: number;
  tj: number;
  ratedMa: number;
  thermalLimitMa: number;
  status: 'SAFE' | 'CAUTION' | 'DANGER';
  opnLabel?: string;
  compareSeries?: {
    opn: string;
    iqUa: number;
    thetaJa: number;
    tjMax: number;
    tj: number;
    ratedMa: number;
    status: 'SAFE' | 'CAUTION' | 'DANGER';
  } | null;
}

export function ThermalDeratingCurve({
  vin,
  vout,
  iqUa,
  ta,
  thetaJa,
  tjMax,
  ioutMa,
  tj,
  ratedMa,
  thermalLimitMa,
  status,
  opnLabel,
  compareSeries,
}: ThermalCurveProps) {
  const W = 660;
  const H = 278;
  const PL = 52;
  const PR = 22;
  const PT = 22;
  const PB = 40;
  const pw = W - PL - PR;
  const ph = H - PT - PB;

  const vDiff = Math.max(0, vin - vout);
  const tjAt = (iMa: number) => computeLdoJunctionTempC(vin, vout, iMa, iqUa, ta, thetaJa);
  const tjAtB = compareSeries
    ? (iMa: number) =>
        computeLdoJunctionTempC(
          vin,
          vout,
          iMa,
          compareSeries.iqUa,
          ta,
          compareSeries.thetaJa,
        )
    : null;

  const baseMaxMa = Math.max(ratedMa, compareSeries?.ratedMa ?? 0, 10);
  const xMax = niceCeil(Math.max(baseMaxMa * 1.5, ioutMa * 1.2));
  const maxTjCeil = Math.max(tjMax, compareSeries?.tjMax ?? tjMax);
  const yMin = Math.floor(Math.min(ta - 5, 0) / 10) * 10;
  const curveEndMax = Math.max(
    tjAt(xMax),
    tjAtB ? tjAtB(xMax) : 0,
    tj + 15,
    (compareSeries?.tj ?? 0) + 15,
  );
  const yTop = Math.max(maxTjCeil + 20, Math.min(curveEndMax, maxTjCeil + 65));
  const yMax = Math.ceil(yTop / 10) * 10;

  const sx = (iMa: number) => PL + (Math.min(Math.max(iMa, 0), xMax) / xMax) * pw;
  const syRaw = (t: number) => PT + (1 - (t - yMin) / (yMax - yMin)) * ph;
  const sy = (t: number) => Math.min(PT + ph, Math.max(PT, syRaw(t)));

  const yStepRaw = (yMax - yMin) / 5;
  const yStep = yStepRaw <= 10 ? 10 : yStepRaw <= 20 ? 20 : yStepRaw <= 25 ? 25 : 50;
  const yTicks: number[] = [];
  for (let t = Math.ceil(yMin / yStep) * yStep; t <= yMax; t += yStep) yTicks.push(t);
  const xTicks = [0, 1, 2, 3, 4, 5].map((k) => (xMax * k) / 5);

  const tj0 = tjAt(0);
  const crossMa = vDiff > 0.0005 ? Math.max(0, thermalLimitMa) : Infinity;
  const headroomEnd = Math.min(crossMa, xMax);
  const showHeadroom = !compareSeries && tj0 < tjMax;
  const opColor = status === 'DANGER' ? '#dc2626' : status === 'CAUTION' ? '#d97706' : '#0f0f0f';
  const opDotFill = status === 'DANGER' ? '#dc2626' : status === 'CAUTION' ? '#f59e0b' : '#dafa9c';
  const opX = sx(ioutMa);
  const opY = sy(tj);
  const opClipped = syRaw(tj) < PT;
  const thermalMarginC = tjMax - tj;
  const labelAnchor = opX > PL + pw * 0.58 ? 'end' : 'start';
  const labelDx = labelAnchor === 'end' ? -10 : 10;

  return (
    <figure className="rounded-md border border-[#0f0f0f]/20 bg-[#f7f7f5] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0f0f0f] px-3 py-1.5 text-[11px] font-mono text-[#f7f7f5]">
        <span className="font-bold tracking-wide text-[#dafa9c]">
          THERMAL DERATING CURVE · Tj(Iout) [0 – {xMax.toFixed(0)} mA]
        </span>
        <span className="text-[#f7f7f5]/80">
          Margin:{' '}
          <strong className={thermalMarginC < 0 ? 'text-rose-400' : thermalMarginC < 15 ? 'text-amber-300' : 'text-[#dafa9c]'}>
            {thermalMarginC >= 0 ? `+${thermalMarginC.toFixed(1)}°C` : `${thermalMarginC.toFixed(1)}°C OVER`}
          </strong>
        </span>
      </div>
      <div className="p-2.5">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full"
          role="img"
          aria-label={`Thermal derating curve: junction temperature versus load current from 0 to ${xMax.toFixed(0)} mA. Operating point ${ioutMa.toFixed(0)} mA at ${tj.toFixed(1)} °C, Tj,max ${tjMax} °C, thermal margin ${thermalMarginC.toFixed(1)} °C.`}
        >
          <defs>
            <clipPath id="ldo-plot-clip">
              <rect x={PL} y={PT} width={pw} height={ph} />
            </clipPath>
          </defs>

          <rect x={PL} y={PT} width={pw} height={ph} fill="#ffffff" stroke="#0f0f0f" strokeOpacity={0.14} strokeWidth={1} />

          {yTicks.map((t) => (
            <g key={`y${t}`}>
              <line x1={PL} x2={PL + pw} y1={syRaw(t)} y2={syRaw(t)} stroke="#e5e7eb" strokeWidth={1} />
              <text x={PL - 7} y={syRaw(t) + 3.5} textAnchor="end" fontSize={10} fill="#0f0f0f" fillOpacity={0.75} fontFamily="monospace">
                {t}°
              </text>
            </g>
          ))}
          {xTicks.map((x) => (
            <g key={`x${x}`}>
              <line x1={sx(x)} x2={sx(x)} y1={PT} y2={PT + ph} stroke="#f1f5f9" strokeWidth={1} />
              <text x={sx(x)} y={PT + ph + 15} textAnchor="middle" fontSize={10} fill="#0f0f0f" fillOpacity={0.75} fontFamily="monospace">
                {Number(x.toFixed(0))}
              </text>
            </g>
          ))}

          <g clipPath="url(#ldo-plot-clip)">
            <rect x={PL} y={PT} width={pw} height={Math.max(0, syRaw(tjMax) - PT)} fill="#dc2626" opacity={0.1} />

            {showHeadroom && headroomEnd > 0 && (
              <polygon
                points={[
                  `${sx(0)},${syRaw(tj0)}`,
                  `${sx(headroomEnd)},${syRaw(tjAt(headroomEnd))}`,
                  `${sx(headroomEnd)},${syRaw(tjMax)}`,
                  `${sx(0)},${syRaw(tjMax)}`,
                ].join(' ')}
                fill="#dafa9c"
                opacity={0.45}
              />
            )}

            <line x1={PL} x2={PL + pw} y1={syRaw(ta)} y2={syRaw(ta)} stroke="#475569" strokeWidth={1} strokeDasharray="4 3" />

            <line
              x1={PL}
              x2={PL + pw}
              y1={syRaw(tjMax - 15)}
              y2={syRaw(tjMax - 15)}
              stroke="#d97706"
              strokeWidth={1.25}
              strokeDasharray="3 3"
            />

            <line x1={PL} x2={PL + pw} y1={syRaw(tjMax)} y2={syRaw(tjMax)} stroke="#dc2626" strokeWidth={2.25} />

            <line
              x1={sx(0)}
              y1={syRaw(tj0)}
              x2={sx(xMax)}
              y2={syRaw(tjAt(xMax))}
              stroke="#0f0f0f"
              strokeWidth={2.5}
            />

            {compareSeries && tjAtB && (
              <line
                x1={sx(0)}
                y1={syRaw(tjAtB(0))}
                x2={sx(xMax)}
                y2={syRaw(tjAtB(xMax))}
                stroke="#0284c7"
                strokeWidth={2.25}
                strokeDasharray="6 3"
              />
            )}
          </g>

          {!compareSeries && ratedMa > 0 && ratedMa <= xMax && (
            <g>
              <line x1={sx(ratedMa)} x2={sx(ratedMa)} y1={PT} y2={PT + ph} stroke="#0f0f0f" strokeOpacity={0.55} strokeWidth={1.25} strokeDasharray="5 3" />
              <text x={sx(ratedMa) - 4} y={PT + ph - 6} textAnchor="end" fontSize={10} fontWeight={600} fill="#0f0f0f" fontFamily="monospace">
                Iout,max {ratedMa.toFixed(0)} mA
              </text>
            </g>
          )}

          {!compareSeries && Number.isFinite(crossMa) && crossMa > 0 && crossMa < xMax && (
            <g>
              <line x1={sx(crossMa)} x2={sx(crossMa)} y1={syRaw(tjMax)} y2={PT + ph} stroke="#dc2626" strokeWidth={1.25} strokeDasharray="3 3" />
              <circle cx={sx(crossMa)} cy={syRaw(tjMax)} r={3.5} fill="#dc2626" />
              <text
                x={Math.min(PL + pw - 4, sx(crossMa) + 5)}
                y={Math.min(PT + ph - 18, syRaw(tjMax) + 18)}
                textAnchor={sx(crossMa) > PL + pw * 0.78 ? 'end' : 'start'}
                fontSize={10}
                fontWeight={700}
                fill="#b91c1c"
                fontFamily="monospace"
              >
                Tj,max @ {crossMa.toFixed(0)} mA
              </text>
            </g>
          )}

          <text x={PL + pw - 5} y={Math.max(PT + 10, syRaw(tjMax) - 5)} textAnchor="end" fontSize={10} fontWeight={700} fill="#dc2626" fontFamily="monospace">
            Tj,max LIMIT {tjMax.toFixed(0)}°C
          </text>
          <text x={PL + 5} y={syRaw(ta) - 4} fontSize={10} fill="#334155" fontFamily="monospace">
            Ta {ta.toFixed(0)}°C
          </text>

          {!compareSeries && !opClipped && Math.abs(syRaw(tjMax) - opY) > 10 && (
            <g>
              <line
                x1={opX}
                x2={opX}
                y1={sy(tjMax)}
                y2={opY}
                stroke={thermalMarginC >= 0 ? '#15803d' : '#dc2626'}
                strokeWidth={2}
                strokeDasharray="3 2"
              />
              <line x1={opX - 4} x2={opX + 4} y1={sy(tjMax)} y2={sy(tjMax)} stroke={thermalMarginC >= 0 ? '#15803d' : '#dc2626'} strokeWidth={1.5} />
              <text
                x={opX + labelDx}
                y={(sy(tjMax) + opY) / 2 + 3}
                textAnchor={labelAnchor}
                fontSize={9.5}
                fontWeight={700}
                fill={thermalMarginC >= 0 ? '#15803d' : '#dc2626'}
                fontFamily="monospace"
              >
                {thermalMarginC >= 0 ? `margin +${thermalMarginC.toFixed(1)}°C` : `over +${Math.abs(thermalMarginC).toFixed(1)}°C`}
              </text>
            </g>
          )}

          <g>
            <line x1={opX} x2={opX} y1={opY} y2={PT + ph} stroke={compareSeries ? '#0f0f0f' : opColor} strokeWidth={1.25} strokeDasharray="2 2" />
            <circle cx={opX} cy={opY} r={6} fill={compareSeries ? '#0f0f0f' : opDotFill} stroke="#0f0f0f" strokeWidth={2} />
            <text
              x={opX + labelDx}
              y={Math.min(PT + ph - 6, Math.max(PT + 13, opY + (thermalMarginC >= 0 && !compareSeries ? 15 : -9)))}
              textAnchor={labelAnchor}
              fontSize={10.5}
              fontWeight={700}
              fill={compareSeries ? '#0f0f0f' : opColor}
              fontFamily="monospace"
            >
              {compareSeries ? `${opnLabel ?? 'A'}: ${tj.toFixed(1)}°C` : `${ioutMa.toFixed(0)} mA → Tj ${tj.toFixed(1)}°C`}
              {opClipped ? ' ↑' : ''}
            </text>
          </g>

          {compareSeries && (
            <g>
              <circle cx={opX} cy={sy(compareSeries.tj)} r={5.5} fill="#0284c7" stroke="#ffffff" strokeWidth={2} />
              <text
                x={opX + labelDx}
                y={Math.min(PT + ph - 6, Math.max(PT + 26, sy(compareSeries.tj) + 14))}
                textAnchor={labelAnchor}
                fontSize={10.5}
                fontWeight={700}
                fill="#0369a1"
                fontFamily="monospace"
              >
                {compareSeries.opn}: {compareSeries.tj.toFixed(1)}°C{syRaw(compareSeries.tj) < PT ? ' ↑' : ''}
              </text>
            </g>
          )}

          <line x1={PL} x2={PL} y1={PT} y2={PT + ph} stroke="#0f0f0f" strokeWidth={1.25} />
          <line x1={PL} x2={PL + pw} y1={PT + ph} y2={PT + ph} stroke="#0f0f0f" strokeWidth={1.25} />
          <text x={PL + pw / 2} y={H - 5} textAnchor="middle" fontSize={10.5} fill="#0f0f0f" fontWeight={700} fontFamily="monospace">
            Load Current Iout (mA) · 0 to 1.5× Rated
          </text>
          <text
            x={13}
            y={PT + ph / 2}
            textAnchor="middle"
            fontSize={10.5}
            fill="#0f0f0f"
            fontWeight={700}
            fontFamily="monospace"
            transform={`rotate(-90 13 ${PT + ph / 2})`}
          >
            Junction Temp Tj (°C)
          </text>
        </svg>
        <figcaption className="px-1 pt-1.5 text-xs text-slate-600">
          Steady-state estimate Tj(Iout) = Ta + [(Vin − Vout)·Iout + Vin·Iq]·θJA at Vin = {vin.toFixed(2)} V. Linear model —
          real θJA depends on copper area, airflow and board stack-up; treat results as a review candidate, not a guarantee.
        </figcaption>
      </div>
    </figure>
  );
}
