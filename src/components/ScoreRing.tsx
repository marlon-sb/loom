import { habitColorVar } from '../domain/colors';
import type { HabitColorKey } from '../domain/types';

interface ScoreRingProps {
  percent: number;
  color: HabitColorKey;
  size?: number;
  strokeWidth?: number;
  showLabel?: boolean;
  decorative?: boolean;
}

export function ScoreRing({
  percent,
  color,
  size = 32,
  strokeWidth = 3.2,
  showLabel = false,
  decorative = false,
}: ScoreRingProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  const strokeColor = habitColorVar(color);

  return (
    <span
      className="score-ring"
      style={{ width: size, height: size }}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : `Força do hábito: ${clamped}%`}
      title={`Força do hábito: ${clamped}%`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          className="score-ring-track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
        />
        <circle
          className="score-ring-progress"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          opacity={clamped === 0 ? 0 : 1}
        />
      </svg>
      {showLabel ? (
        <span
          className="score-ring-value tabular"
          style={{ fontSize: size >= 64 ? '1.15rem' : '0.68rem' }}
        >
          {clamped}%
        </span>
      ) : null}
    </span>
  );
}
