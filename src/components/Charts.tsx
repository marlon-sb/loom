import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { habitColorVar } from '../domain/colors';
import {
  addDays,
  formatDayMonthShort,
  formatMonthShortPt,
  getWeekdayShortPt,
  startOfWeek,
} from '../domain/dates';
import { formatCompactNumber } from '../domain/format';
import type {
  DayEvaluation,
  Habit,
  PeriodBar,
  ScorePoint,
  WeekdayStat,
} from '../domain/types';

type ScoreRange = '3m' | '6m' | '1y' | 'all';

interface ScoreAreaChartProps {
  history: ScorePoint[];
  color: Habit['color'];
}

export function ScoreAreaChart({ history, color }: ScoreAreaChartProps) {
  const [range, setRange] = useState<ScoreRange>('3m');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const filtered = useMemo(() => {
    if (history.length === 0) return [];
    if (range === 'all') return history;
    const days = range === '3m' ? 90 : range === '6m' ? 180 : 365;
    return history.slice(-days);
  }, [history, range]);

  const sampled = useMemo(() => {
    if (filtered.length <= 90) return filtered;
    const step = Math.ceil(filtered.length / 90);
    const out: ScorePoint[] = [];
    for (let i = 0; i < filtered.length; i += step) {
      out.push(filtered[i]);
    }
    const last = filtered[filtered.length - 1];
    if (out[out.length - 1] !== last) out.push(last);
    return out;
  }, [filtered]);

  const width = 640;
  const height = 165;
  const padLeft = 32;
  const padRight = 10;
  const padTop = 12;
  const padBottom = 24;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const strokeColor = habitColorVar(color);

  const coords = useMemo(() => {
    if (sampled.length === 0) return [];
    if (sampled.length === 1) {
      const y = padTop + plotH * (1 - sampled[0].score);
      return [
        { x: padLeft, y, point: sampled[0] },
        { x: padLeft + plotW, y, point: sampled[0] },
      ];
    }
    return sampled.map((pt, i) => ({
      x: padLeft + (i / (sampled.length - 1)) * plotW,
      y: padTop + plotH * (1 - pt.score),
      point: pt,
    }));
  }, [sampled, plotW, plotH]);

  const linePath = useMemo(() => {
    if (coords.length === 0) return '';
    return coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
  }, [coords]);

  const areaPath = useMemo(() => {
    if (coords.length === 0) return '';
    const baseY = padTop + plotH;
    return `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${baseY} L${coords[0].x.toFixed(1)},${baseY} Z`;
  }, [coords, linePath, plotH]);

  const activePoint =
    hoverIdx !== null && coords[hoverIdx]
      ? coords[hoverIdx]
      : coords.length > 0
        ? coords[coords.length - 1]
        : null;

  const gradientId = `score-grad-${color}`;

  return (
    <section className="detail-section">
      <div className="detail-section-head">
        <div>
          <h3 className="detail-section-title">Evolução da força</h3>
          <p className="detail-section-sub">
            Média exponencial calibrada pela frequência do hábito
          </p>
        </div>
        <div className="segmented-control">
          {(
            [
              ['3m', '3M'],
              ['6m', '6M'],
              ['1y', '1A'],
              ['all', 'Tudo'],
            ] as const
          ).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              className={`segmented-btn${range === val ? ' is-active' : ''}`}
              onClick={() => {
                setRange(val);
                setHoverIdx(null);
              }}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div className="chart-tooltip tabular">
        {activePoint ? (
          <>
            <span>{formatDayMonthShort(activePoint.point.date)}</span>
            <strong style={{ color: strokeColor }}>
              {Math.round(activePoint.point.score * 100)}%
            </strong>
          </>
        ) : (
          <span>Sem histórico suficiente ainda</span>
        )}
      </div>

      <div className="chart-svg-wrap">
        <svg
          className="chart-svg"
          style={{ touchAction: 'pan-y' }}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Gráfico de evolução da força do hábito"
          onMouseLeave={() => setHoverIdx(null)}
          onPointerDown={(e) => {
            if (coords.length === 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const svgX = ((e.clientX - rect.left) / rect.width) * width;
            const norm = Math.max(0, Math.min(1, (svgX - padLeft) / plotW));
            setHoverIdx(Math.round(norm * (coords.length - 1)));
          }}
          onPointerMove={(e) => {
            if (coords.length === 0) return;
            if (e.pointerType === 'touch' && e.buttons === 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const svgX = ((e.clientX - rect.left) / rect.width) * width;
            const norm = Math.max(0, Math.min(1, (svgX - padLeft) / plotW));
            setHoverIdx(Math.round(norm * (coords.length - 1)));
          }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.24" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {[0, 0.5, 1].map((tick) => {
            const y = padTop + plotH * (1 - tick);
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="var(--border-subtle)"
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                />
                <text
                  x={padLeft - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize="10"
                  fill="var(--ink-tertiary)"
                  className="tabular"
                >
                  {Math.round(tick * 100)}%
                </text>
              </g>
            );
          })}

          {areaPath ? <path d={areaPath} fill={`url(#${gradientId})`} /> : null}
          {linePath ? (
            <path
              d={linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {activePoint ? (
            <g>
              <line
                x1={activePoint.x}
                y1={padTop}
                x2={activePoint.x}
                y2={padTop + plotH}
                stroke="var(--border-strong)"
                strokeDasharray="2 2"
              />
              <circle
                cx={activePoint.x}
                cy={activePoint.y}
                r="4.5"
                fill="var(--bg-surface)"
                stroke={strokeColor}
                strokeWidth="2.5"
              />
            </g>
          ) : null}

          {/* Date labels at edges */}
          {coords.length >= 2 ? (
            <>
              <text
                x={padLeft}
                y={height - 4}
                fontSize="10"
                fill="var(--ink-tertiary)"
              >
                {formatDayMonthShort(coords[0].point.date)}
              </text>
              <text
                x={width - padRight}
                y={height - 4}
                textAnchor="end"
                fontSize="10"
                fill="var(--ink-tertiary)"
              >
                {formatDayMonthShort(coords[coords.length - 1].point.date)}
              </text>
            </>
          ) : null}

          {/* Invisible hover hit targets */}
          {coords.map((c, idx) => {
            const sliceW = plotW / Math.max(1, coords.length);
            return (
              <rect
                key={`${c.point.date}-${idx}`}
                x={Math.max(padLeft, c.x - sliceW / 2)}
                y={padTop}
                width={sliceW}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
                onClick={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>
      </div>
    </section>
  );
}

interface AnnualHeatmapProps {
  habit: Habit;
  evaluationsByDate: Record<string, DayEvaluation>;
  today: string;
  weekStartsOn: 0 | 1;
  onSelectDate: (date: string) => void;
}

export function AnnualHeatmap({
  habit,
  evaluationsByDate,
  today,
  weekStartsOn,
  onSelectDate,
}: AnnualHeatmapProps) {
  const weeksCount = 28; // Clean ~6.5 months fit comfortably without heavy scrolling
  const currentWeekStart = startOfWeek(today, weekStartsOn);
  const firstWeekStart = addDays(currentWeekStart, -(weeksCount - 1) * 7);

  const weeks = useMemo(() => {
    const cols: { weekStart: string; days: string[] }[] = [];
    for (let w = 0; w < weeksCount; w++) {
      const ws = addDays(firstWeekStart, w * 7);
      const days = Array.from({ length: 7 }, (_, d) => addDays(ws, d));
      cols.push({ weekStart: ws, days });
    }
    return cols;
  }, [firstWeekStart]);

  const monthHeaders = useMemo(() => {
    const labels: { colIndex: number; label: string }[] = [];
    let lastMonth = -1;
    weeks.forEach((col, idx) => {
      const month = Number(col.weekStart.slice(5, 7)) - 1;
      if (month !== lastMonth) {
        labels.push({ colIndex: idx, label: formatMonthShortPt(month) });
        lastMonth = month;
      }
    });
    return labels;
  }, [weeks]);

  const weekdayLabels = useMemo(() => {
    const order = weekStartsOn === 1 ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6];
    return order.map((wd, idx) =>
      idx % 2 === 0 ? getWeekdayShortPt(wd).slice(0, 3) : '',
    );
  }, [weekStartsOn]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollLeft = el.scrollWidth;
    }
  }, [today, weekStartsOn]);

  const hmStyle = { '--hm-color': habitColorVar(habit.color) } as CSSProperties;

  return (
    <section className="detail-section" style={hmStyle}>
      <div className="detail-section-head">
        <div>
          <h3 className="detail-section-title">Calendário de consistência</h3>
          <p className="detail-section-sub">
            Toque em qualquer dia para editar o registro ou adicionar uma nota
          </p>
        </div>
        <div className="legend-inline" style={{ fontSize: '0.72rem', color: 'var(--ink-tertiary)' }}>
          <span className="legend-item">
            <span className="legend-swatch" style={{ backgroundColor: 'var(--bg-subtle)' }} />
            <span>Vazio</span>
          </span>
          <span className="legend-item">
            <span className="legend-swatch is-skip" />
            <span>Pulado</span>
          </span>
          <span className="legend-item">
            <span
              className="legend-swatch"
              style={{ backgroundColor: habitColorVar(habit.color) }}
            />
            <span>Feito</span>
          </span>
        </div>
      </div>

      <div ref={scrollRef} className="heatmap-scroll">
        <div style={{ display: 'inline-block', minWidth: 'max-content' }}>
          <div className="heatmap-months-row">
            <span className="heatmap-months-corner" aria-hidden="true" />
            <div className="heatmap-months-track">
              {monthHeaders.map((m) => (
                <span
                  key={`${m.colIndex}-${m.label}`}
                  className="heatmap-month-label"
                  style={{ left: m.colIndex * 17 }}
                >
                  {m.label}
                </span>
              ))}
            </div>
          </div>

          <div className="heatmap-body">
            <div className="heatmap-wd-labels" aria-hidden="true">
              {weekdayLabels.map((lbl, idx) => (
                <span key={idx}>{lbl}</span>
              ))}
            </div>

            <div className="heatmap-grid" role="grid" aria-label="Mapa de calor dos últimos meses">
              {weeks.map((col) => (
                <div key={col.weekStart} className="heatmap-week-col">
                  {col.days.map((date) => {
                    const isFuture = date > today;
                    const ev = evaluationsByDate[date];
                    const state = isFuture ? 'future' : ev?.state ?? 'missed';
                    const hasNote = Boolean(ev?.entry?.note?.trim());

                    const statusLabel =
                      state === 'done'
                        ? 'Feito'
                        : state === 'partial'
                          ? 'Parcial'
                          : state === 'skipped'
                            ? 'Pulado'
                            : 'Não feito';

                    return (
                      <button
                        key={date}
                        type="button"
                        disabled={isFuture}
                        className={`heatmap-cell${
                          state === 'done'
                            ? ' is-done'
                            : state === 'partial'
                              ? ' is-partial'
                              : state === 'skipped'
                                ? ' is-skipped'
                                : state === 'future'
                                  ? ' is-future'
                                  : ''
                        }${hasNote ? ' has-note' : ''}`}
                        title={
                          isFuture
                            ? formatDayMonthShort(date)
                            : `${formatDayMonthShort(date)} · ${statusLabel}${
                                hasNote ? ` — "${ev?.entry?.note}"` : ''
                              }`
                        }
                        aria-label={`${formatDayMonthShort(date)}: ${statusLabel}`}
                        onClick={() => onSelectDate(date)}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

interface WeekdayBarsProps {
  stats: WeekdayStat[];
  color: Habit['color'];
}

export function WeekdayBars({ stats, color }: WeekdayBarsProps) {
  const fill = habitColorVar(color);
  return (
    <section className="detail-section">
      <div className="detail-section-head">
        <div>
          <h3 className="detail-section-title">Por dia da semana</h3>
          <p className="detail-section-sub">Taxa de conclusão nos dias esperados</p>
        </div>
      </div>
      <div className="weekday-bars">
        {stats.map((row) => {
          const pct = Math.round(row.rate * 100);
          return (
            <div key={row.weekday} className="weekday-bar-row">
              <span className="weekday-bar-label">{row.shortLabel}</span>
              <div className="weekday-bar-track" aria-hidden="true">
                <div
                  className="weekday-bar-fill"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: fill,
                    opacity: pct === 0 ? 0 : 0.9,
                  }}
                />
              </div>
              <span className="weekday-bar-pct tabular">{pct}%</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

interface PeriodVolumeBarsProps {
  habit: Habit;
  weeklyBars: PeriodBar[];
  monthlyBars: PeriodBar[];
}

export function PeriodVolumeBars({
  habit,
  weeklyBars,
  monthlyBars,
}: PeriodVolumeBarsProps) {
  const [granularity, setGranularity] = useState<'week' | 'month'>('week');
  const bars = granularity === 'week' ? weeklyBars : monthlyBars;
  const isNumeric = habit.type === 'numeric';
  const fill = habitColorVar(habit.color);

  const values = bars.map((b) => (isNumeric ? b.totalValue : b.count));
  const maxVal = Math.max(1, ...values);

  return (
    <section className="detail-section">
      <div className="detail-section-head">
        <div>
          <h3 className="detail-section-title">
            {isNumeric ? `Volume (${habit.unit || 'total'})` : 'Frequência'}
          </h3>
          <p className="detail-section-sub">
            Últimos 12 {granularity === 'week' ? 'períodos semanais' : 'meses'}
          </p>
        </div>
        <div className="segmented-control">
          <button
            type="button"
            className={`segmented-btn${granularity === 'week' ? ' is-active' : ''}`}
            onClick={() => setGranularity('week')}
          >
            Semanas
          </button>
          <button
            type="button"
            className={`segmented-btn${granularity === 'month' ? ' is-active' : ''}`}
            onClick={() => setGranularity('month')}
          >
            Meses
          </button>
        </div>
      </div>

      <div className="period-bars-grid">
        {bars.map((bar, idx) => {
          const val = values[idx];
          const heightPct = val > 0 ? Math.max(6, Math.round((val / maxVal) * 100)) : 0;
          return (
            <div
              key={bar.key}
              className="period-bar-col"
              title={`${bar.label}: ${formatCompactNumber(val)}${
                isNumeric && habit.unit ? ` ${habit.unit}` : 'x'
              }`}
            >
              <span className="period-bar-val tabular">
                {val > 0 ? formatCompactNumber(val) : ''}
              </span>
              <div className="period-bar-track">
                <div
                  className="period-bar-fill"
                  style={{ height: `${heightPct}%`, backgroundColor: fill }}
                />
              </div>
              <span className="period-bar-lbl">
                {granularity === 'week' ? (idx % 2 === 0 ? bar.label.split(' ')[0] : '') : bar.label.slice(0, 3)}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
