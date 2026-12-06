import { TrendingUp } from "lucide-react";
import type { PowerSample } from "../types/arduino";

interface PowerChartProps {
  samples: PowerSample[];
}

export function PowerChart({ samples }: PowerChartProps) {
  const width = 640;
  const height = 180;
  const padLeft = 40;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 24;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxWatts = Math.max(26, ...samples.map((s) => s.watts));
  const toY = (w: number) =>
    padTop + plotH - (Math.min(w, maxWatts) / maxWatts) * plotH;
  const toX = (idx: number, total: number) =>
    total <= 1 ? padLeft : padLeft + (idx / (total - 1)) * plotW;

  const points = samples
    .map(
      (s, idx) =>
        `${toX(idx, samples.length).toFixed(1)},${toY(s.watts).toFixed(1)}`,
    )
    .join(" ");

  const areaPoints =
    samples.length > 0
      ? `${padLeft},${padTop + plotH} ${points} ${toX(samples.length - 1, samples.length).toFixed(1)},${padTop + plotH}`
      : "";

  const y18Min = toY(16.8);
  const y18Max = toY(19.0);
  const y5Min = toY(4.4);
  const y5Max = toY(6.5);

  return (
    <section className="panel">
      <div className="panel-header">
        <div className="panel-title-group">
          <TrendingUp size={16} className="icon-accent" />
          <h2>Power Waveform (W)</h2>
        </div>
        <div className="chart-legend">
          <span className="legend-item">
            <span className="legend-swatch swatch-18w" /> 18W Band (16.8–19.0W)
          </span>
          <span className="legend-item">
            <span className="legend-swatch swatch-5w" /> 5W Band (4.4–6.5W)
          </span>
        </div>
      </div>

      <div className="chart-container">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="power-svg"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="powerAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Reference bands */}
          <rect
            x={padLeft}
            y={y18Max}
            width={plotW}
            height={Math.max(1, y18Min - y18Max)}
            fill="rgba(34, 197, 94, 0.14)"
          />
          <rect
            x={padLeft}
            y={y5Max}
            width={plotW}
            height={Math.max(1, y5Min - y5Max)}
            fill="rgba(250, 204, 21, 0.14)"
          />

          {/* Horizontal grid lines */}
          {[0, 5, 10, 15, 20, 25].map((tick) => {
            if (tick > maxWatts) return null;
            const y = toY(tick);
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="rgba(148, 163, 184, 0.15)"
                  strokeDasharray="3 3"
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="chart-axis-text"
                >
                  {tick}W
                </text>
              </g>
            );
          })}

          {samples.length > 1 && (
            <>
              <polygon points={areaPoints} fill="url(#powerAreaGrad)" />
              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={points}
              />
            </>
          )}

          {samples.length === 0 && (
            <text
              x={padLeft + plotW / 2}
              y={padTop + plotH / 2}
              textAnchor="middle"
              className="chart-empty-text"
            >
              Waiting for serial telemetry or Demo Mode...
            </text>
          )}
        </svg>
      </div>
    </section>
  );
}
