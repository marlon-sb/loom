import {
  ArrowLeft,
  Bell,
  Calendar,
  Clock,
  MessageSquarePlus,
  Pencil,
  Target,
} from 'lucide-react';
import {
  AnnualHeatmap,
  PeriodVolumeBars,
  ScoreAreaChart,
  WeekdayBars,
} from '../components/Charts';
import { ScoreRing } from '../components/ScoreRing';
import { habitColorVar, TIME_OF_DAY_META } from '../domain/colors';
import { formatFullDatePt } from '../domain/dates';
import {
  formatCompactNumber,
  formatFrequencyLabel,
  formatNumericGoal,
  formatStreakDays,
} from '../domain/format';
import { formatReminderSummary } from '../domain/reminders';
import { evaluateEntryValue } from '../domain/scoring';
import type { Habit, HabitEntry, HabitStats } from '../domain/types';

interface HabitDetailViewProps {
  habit: Habit;
  stats: HabitStats;
  today: string;
  weekStartsOn: 0 | 1;
  onBack: () => void;
  onEditHabit: (habit: Habit) => void;
  onSelectDate: (habit: Habit, date: string) => void;
}

function formatEntryBadge(habit: Habit, entry: HabitEntry): { label: string; isDone: boolean } {
  if (entry.status === 'skipped') {
    return { label: 'Pulado (descanso)', isDone: false };
  }
  if (entry.status === 'none') {
    return { label: 'Nota', isDone: false };
  }
  const ev = evaluateEntryValue(habit, entry);
  if (habit.type === 'numeric' && entry.value !== undefined) {
    const valText = `${formatCompactNumber(entry.value)}${habit.unit ? ` ${habit.unit}` : ''}`;
    return {
      label: ev.isDone ? `${valText} · Meta` : `${valText} · Parcial`,
      isDone: ev.isDone,
    };
  }
  return ev.isDone ? { label: 'Feito', isDone: true } : { label: 'Nota', isDone: false };
}

export function HabitDetailView({
  habit,
  stats,
  today,
  weekStartsOn,
  onBack,
  onEditHabit,
  onSelectDate,
}: HabitDetailViewProps) {
  const accentColor = habitColorVar(habit.color);

  return (
    <div className="detail-view">
      <div className="detail-topbar">
        <button id="btn-detail-back" type="button" className="back-btn" onClick={onBack}>
          <ArrowLeft size={18} />
          <span>Hábitos</span>
        </button>

        <button
          id="btn-detail-edit"
          type="button"
          className="secondary-btn"
          onClick={() => onEditHabit(habit)}
        >
          <Pencil size={15} />
          <span>Editar</span>
        </button>
      </div>

      {/* Hero Summary */}
      <section className="detail-hero">
        <div className="detail-hero-top">
          <div className="detail-hero-copy">
            <h1 className="detail-habit-title">{habit.name}</h1>
            {habit.question ? (
              <p className="detail-habit-question">{habit.question}</p>
            ) : null}
            <div className="detail-tags">
              <span className="detail-tag">
                <Calendar size={13} />
                <span>{formatFrequencyLabel(habit.frequency)}</span>
              </span>
              <span className="detail-tag">
                <Clock size={13} />
                <span>{TIME_OF_DAY_META[habit.timeOfDay].label}</span>
              </span>
              {habit.type === 'numeric' ? (
                <span className="detail-tag tabular">
                  <Target size={13} />
                  <span>Meta: {formatNumericGoal(habit)}</span>
                </span>
              ) : null}
              {formatReminderSummary(habit.reminders) ? (
                <span className="detail-tag tabular">
                  <Bell size={13} />
                  <span>{formatReminderSummary(habit.reminders)}</span>
                </span>
              ) : null}
              {habit.archived ? <span className="detail-tag">Arquivado</span> : null}
            </div>
          </div>

          <ScoreRing
            percent={stats.scorePercent}
            color={habit.color}
            size={78}
            strokeWidth={6}
            showLabel
          />
        </div>

        <div className="metrics-strip">
          <div className="metric-tile">
            <span className="metric-label">Força atual</span>
            <span className="metric-value tabular" style={{ color: accentColor }}>
              {stats.scorePercent}%
            </span>
            <span className="metric-sub">Consistência acumulada</span>
          </div>

          <div className="metric-tile">
            <span className="metric-label">Sequência atual</span>
            <span className="metric-value tabular">
              {formatStreakDays(stats.currentStreak)}
            </span>
            <span className="metric-sub">
              {stats.totalSkipped > 0
                ? `${stats.totalSkipped} descanso(s) preservado(s)`
                : 'Sem quebras'}
            </span>
          </div>

          <div className="metric-tile">
            <span className="metric-label">Melhor sequência</span>
            <span className="metric-value tabular">
              {formatStreakDays(stats.bestStreak)}
            </span>
            <span className="metric-sub">Recorde pessoal</span>
          </div>

          <div className="metric-tile">
            <span className="metric-label">Total concluído</span>
            <span className="metric-value tabular">{stats.totalDone}x</span>
            <span className="metric-sub tabular">
              {habit.type === 'numeric'
                ? `${formatCompactNumber(stats.totalValue)}${habit.unit ? ` ${habit.unit}` : ''} acumulados`
                : stats.currentWeekTarget
                  ? `${stats.currentWeekDone}/${stats.currentWeekTarget} nesta semana`
                  : `${stats.currentMonthDone} neste mês`}
            </span>
          </div>
        </div>
      </section>

      {/* Score Trend */}
      <ScoreAreaChart history={stats.scoreHistory} color={habit.color} />

      {/* Clickable Annual Heatmap */}
      <AnnualHeatmap
        habit={habit}
        evaluationsByDate={stats.evaluationsByDate}
        today={today}
        weekStartsOn={weekStartsOn}
        onSelectDate={(date) => onSelectDate(habit, date)}
      />

      {/* Weekday + Period Volume */}
      <div className="charts-2col">
        <WeekdayBars stats={stats.weekdayStats} color={habit.color} />
        <PeriodVolumeBars
          habit={habit}
          weeklyBars={stats.weeklyBars}
          monthlyBars={stats.monthlyBars}
        />
      </div>

      {/* Notes Journal Timeline */}
      <section className="detail-section">
        <div className="detail-section-head">
          <div>
            <h3 className="detail-section-title">Diário de notas</h3>
            <p className="detail-section-sub">
              Contexto registrado nos seus check-ins e dias de descanso
            </p>
          </div>
          <button
            id="btn-add-note-today"
            type="button"
            className="secondary-btn"
            style={{ height: 32, padding: '0 11px', fontSize: '0.8rem' }}
            onClick={() => onSelectDate(habit, today)}
          >
            <MessageSquarePlus size={15} />
            <span>Nota de hoje</span>
          </button>
        </div>

        {stats.notesTimeline.length === 0 ? (
          <p className="notes-empty">
            Nenhuma nota ainda. Use toque longo ou clique direito em qualquer dia (ou clique
            no calendário acima) para registrar um breve contexto.
          </p>
        ) : (
          <div className="notes-list">
            {stats.notesTimeline.map((entry) => {
              const badge = formatEntryBadge(habit, entry);
              return (
                <button
                  key={entry.id}
                  type="button"
                  className="note-entry-card"
                  onClick={() => onSelectDate(habit, entry.date)}
                >
                  <div className="note-entry-head">
                    <span className="note-entry-date">{formatFullDatePt(entry.date)}</span>
                    <span
                      className={`note-status-badge${badge.isDone ? ' is-done' : ''}`}
                      style={badge.isDone ? { backgroundColor: accentColor } : undefined}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <p className="note-entry-text">{entry.note}</p>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
