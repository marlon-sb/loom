import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, PointerEvent } from 'react';
import { habitColorVar, habitSoftVar } from '../domain/colors';
import { formatDayMonthShort } from '../domain/dates';
import { formatCompactNumber } from '../domain/format';
import type { DayEvaluation, Habit } from '../domain/types';

interface DayCellProps {
  habit: Habit;
  date: string;
  isToday: boolean;
  evaluation: DayEvaluation | undefined;
  requireLongPressForBoolean: boolean;
  onQuickToggle: (habit: Habit, date: string) => void;
  onOpenPopover: (habit: Habit, date: string) => void;
}

const LONG_PRESS_MS = 420;
const MOVE_CANCEL_PX = 8;

export function DayCell({
  habit,
  date,
  isToday,
  evaluation,
  requireLongPressForBoolean,
  onQuickToggle,
  onOpenPopover,
}: DayCellProps) {
  const [popped, setPopped] = useState(false);
  const timerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const pointerOriginRef = useRef<{ x: number; y: number } | null>(null);
  const popTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
    };
  }, []);

  const state = evaluation?.state ?? (date < habit.createdAt ? 'rest' : 'missed');
  const entry = evaluation?.entry;
  const hasNote = Boolean(entry?.note && entry.note.trim().length > 0);
  const ratio = evaluation?.ratio ?? 0;

  const triggerPop = () => {
    setPopped(false);
    window.requestAnimationFrame(() => {
      setPopped(true);
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
      popTimerRef.current = window.setTimeout(() => setPopped(false), 320);
    });
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(10);
      } catch {
        // Ignore vibrate restrictions
      }
    }
  };

  const clearLongPress = () => {
    pointerOriginRef.current = null;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    longPressFiredRef.current = false;
    clearLongPress();
    pointerOriginRef.current = { x: e.clientX, y: e.clientY };
    timerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      pointerOriginRef.current = null;
      if (habit.type === 'boolean' && requireLongPressForBoolean) {
        triggerPop();
        onQuickToggle(habit, date);
      } else {
        onOpenPopover(habit, date);
      }
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const origin = pointerOriginRef.current;
    if (!origin) return;
    if (
      Math.abs(e.clientX - origin.x) > MOVE_CANCEL_PX ||
      Math.abs(e.clientY - origin.y) > MOVE_CANCEL_PX
    ) {
      clearLongPress();
    }
  };

  const handlePointerUp = () => {
    clearLongPress();
  };

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      return;
    }
    if (e.shiftKey || e.altKey) {
      onOpenPopover(habit, date);
      return;
    }
    if (habit.type === 'numeric') {
      onOpenPopover(habit, date);
      return;
    }
    if (requireLongPressForBoolean) {
      onOpenPopover(habit, date);
      return;
    }
    triggerPop();
    onQuickToggle(habit, date);
  };

  const handleContextMenu = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    clearLongPress();
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      return;
    }
    onOpenPopover(habit, date);
  };

  const cellStyle = {
    '--cell-color': habitColorVar(habit.color),
    '--cell-color-soft': habitSoftVar(habit.color),
  } as CSSProperties;

  const statusText =
    state === 'done'
      ? habit.type === 'numeric' && entry?.value !== undefined
        ? `${formatCompactNumber(entry.value)}${habit.unit ? ` ${habit.unit}` : ''}`
        : 'Feito'
      : state === 'partial' && entry?.value !== undefined
        ? `${formatCompactNumber(entry.value)}${habit.unit ? ` ${habit.unit}` : ''} (parcial)`
        : state === 'skipped'
          ? 'Pulado (descanso)'
          : state === 'rest'
            ? 'Dia livre'
            : 'Não registrado';

  const tooltip = `${habit.name} · ${formatDayMonthShort(date)} · ${statusText}${
    hasNote ? `\nNota: ${entry?.note}` : ''
  }`;

  return (
    <div className={`day-cell-wrap${isToday ? ' is-today' : ''}`}>
      <button
        id={`cell-${habit.id}-${date}`}
        type="button"
        className={`day-cell state-${state}${popped ? ' just-popped' : ''}`}
        style={cellStyle}
        title={tooltip}
        aria-label={tooltip}
        aria-pressed={state === 'done'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
      >
        {state === 'done' ? (
          habit.type === 'numeric' && entry?.value !== undefined ? (
            <>
              <span className="day-cell-num tabular">
                {formatCompactNumber(entry.value)}
              </span>
              {habit.unit ? <span className="day-cell-unit">{habit.unit}</span> : null}
            </>
          ) : (
            <svg className="day-cell-check" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4.5 10.5L8.2 14.2L15.8 6.4" />
            </svg>
          )
        ) : state === 'partial' && entry?.value !== undefined ? (
          <>
            <span className="day-cell-num tabular">
              {formatCompactNumber(entry.value)}
            </span>
            {habit.unit ? <span className="day-cell-unit">{habit.unit}</span> : null}
            <span className="day-cell-partial-bar" aria-hidden="true">
              <span
                className="day-cell-partial-fill"
                style={{ width: `${Math.max(8, Math.round(ratio * 100))}%` }}
              />
            </span>
          </>
        ) : state === 'skipped' ? (
          <span className="day-cell-skip-dash" aria-hidden="true" />
        ) : (
          <span className="day-cell-dot" aria-hidden="true" />
        )}

        {hasNote ? <span className="day-cell-note-pip" aria-hidden="true" /> : null}
      </button>
    </div>
  );
}
