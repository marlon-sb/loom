import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Layers,
  List,
  Moon,
  Plus,
  RotateCcw,
  Sparkles,
  Sun,
  Sunrise,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DayCell } from '../components/DayCell';
import { LoomMark } from '../components/LoomMark';
import { ScoreRing } from '../components/ScoreRing';
import { habitColorVar, TIME_OF_DAY_META, TIME_OF_DAY_ORDER } from '../domain/colors';
import {
  addDays,
  formatDayNumber,
  formatFullDatePt,
  formatMonthShortPt,
  formatMonthYearPt,
  formatWeekdayShort,
} from '../domain/dates';
import { formatNumericGoal } from '../domain/format';
import { formatReminderSummary, type DueReminderItem } from '../domain/reminders';
import type {
  AppSettings,
  Habit,
  HabitStats,
  TimeOfDay,
  ViewMode,
} from '../domain/types';

interface HomeViewProps {
  habits: Habit[];
  statsByHabitId: Record<string, HabitStats>;
  settings: AppSettings;
  today: string;
  currentPeriod: Exclude<TimeOfDay, 'anytime'>;
  shortcutsDisabled: boolean;
  showDemoBanner: boolean;
  hasPersonalHabits: boolean;
  activeReminders: DueReminderItem[];
  onChangeViewMode: (mode: ViewMode) => void;
  onQuickToggle: (habit: Habit, date: string) => void;
  onOpenPopover: (habit: Habit, date: string, prompt?: string) => void;
  onOpenDetail: (habitId: string) => void;
  onMoveHabit: (habitId: string, dir: 'up' | 'down', scopedIds: string[]) => void;
  onNewHabit: () => void;
  onLoadDemo: () => void;
  onClearAllDemo: () => void;
  onRemoveDemoOnly: () => void;
  onDismissDemoBanner: () => void;
  onAnswerReminder: (item: DueReminderItem) => void;
  onDismissReminder: (fireKey: string) => void;
}

function useVisibleDayCount(): number {
  const getCount = () => {
    if (typeof window === 'undefined') return 7;
    if (window.innerWidth < 440) return 4;
    if (window.innerWidth < 580) return 5;
    if (window.innerWidth < 760) return 6;
    if (window.innerWidth < 960) return 7;
    return 8;
  };
  const [count, setCount] = useState(getCount);

  useEffect(() => {
    const onResize = () => setCount(getCount());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return count;
}

function PeriodIcon({ period }: { period: TimeOfDay }) {
  switch (period) {
    case 'morning':
      return <Sunrise size={15} />;
    case 'afternoon':
      return <Sun size={15} />;
    case 'evening':
      return <Moon size={15} />;
    case 'anytime':
      return <Clock size={15} />;
  }
}

export function HomeView({
  habits,
  statsByHabitId,
  settings,
  today,
  currentPeriod,
  shortcutsDisabled,
  showDemoBanner,
  hasPersonalHabits,
  activeReminders,
  onChangeViewMode,
  onQuickToggle,
  onOpenPopover,
  onOpenDetail,
  onMoveHabit,
  onNewHabit,
  onLoadDemo,
  onClearAllDemo,
  onRemoveDemoOnly,
  onDismissDemoBanner,
  onAnswerReminder,
  onDismissReminder,
}: HomeViewProps) {
  const visibleCount = useVisibleDayCount();
  const [endOffsetDays, setEndOffsetDays] = useState(0); // 0 = ends at today; negative = past
  const [collapsedPeriods, setCollapsedPeriods] = useState<Record<string, boolean>>({});
  const [reorderMode, setReorderMode] = useState(false);

  // Keyboard navigation for shifting weeks cleanly (disabled while modals/popovers are open)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shortcutsDisabled) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        setEndOffsetDays((prev) => prev - visibleCount);
      } else if (e.key === 'ArrowRight') {
        setEndOffsetDays((prev) => Math.min(0, prev + visibleCount));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visibleCount, shortcutsDisabled]);

  const visibleDates = useMemo(() => {
    const endDate = addDays(today, endOffsetDays);
    const chronological = Array.from({ length: visibleCount }, (_, idx) =>
      addDays(endDate, idx - (visibleCount - 1)),
    );
    return settings.todayOnRight ? chronological : [...chronological].reverse();
  }, [today, endOffsetDays, visibleCount, settings.todayOnRight]);

  const activeHabits = useMemo(
    () => habits.filter((h) => !h.archived).sort((a, b) => a.sortOrder - b.sortOrder),
    [habits],
  );

  // Today progress summary (counts active habits due or done today)
  const todaySummary = useMemo(() => {
    let dueOrActive = 0;
    let done = 0;
    let skipped = 0;
    for (const h of activeHabits) {
      const ev = statsByHabitId[h.id]?.evaluationsByDate[today];
      if (!ev) {
        dueOrActive += 1;
        continue;
      }
      if (ev.state === 'done') {
        done += 1;
        dueOrActive += 1;
      } else if (ev.state === 'skipped') {
        skipped += 1;
      } else if (ev.state !== 'rest') {
        dueOrActive += 1;
      }
    }
    const pct =
      dueOrActive > 0
        ? Math.round((done / dueOrActive) * 100)
        : skipped > 0
          ? 100
          : 0;
    return { dueOrActive, done, skipped, pct };
  }, [activeHabits, statsByHabitId, today]);

  const groupedHabits = useMemo(() => {
    return TIME_OF_DAY_ORDER.map((period) => {
      const items = activeHabits.filter((h) => h.timeOfDay === period);
      let periodDone = 0;
      let periodTotal = 0;
      let periodSkipped = 0;
      for (const h of items) {
        const ev = statsByHabitId[h.id]?.evaluationsByDate[today];
        if (ev?.state === 'done') {
          periodDone += 1;
          periodTotal += 1;
        } else if (ev?.state === 'skipped') {
          periodSkipped += 1;
        } else if (ev?.state !== 'rest') {
          periodTotal += 1;
        }
      }
      return { period, items, periodDone, periodTotal, periodSkipped };
    }).filter((g) => g.items.length > 0);
  }, [activeHabits, statsByHabitId, today]);

  const shiftBackward = () => setEndOffsetDays((prev) => prev - visibleCount);
  const shiftForward = () =>
    setEndOffsetDays((prev) => Math.min(0, prev + visibleCount));

  const anchorMonthDate = settings.todayOnRight
    ? visibleDates[visibleDates.length - 1]
    : visibleDates[0];

  if (activeHabits.length === 0) {
    return (
      <section className="empty-state">
        <LoomMark className="empty-state-mark" />
        <h1>Construa constância no seu ritmo</h1>
        <p>
          O Loom acompanha a força real de cada hábito sem punições bruscas — com rotina por
          período do dia, dias de descanso e notas rápidas. Tudo salvo localmente no seu
          dispositivo.
        </p>
        <div className="empty-state-actions">
          <button
            id="btn-empty-new-habit"
            type="button"
            className="primary-btn"
            onClick={onNewHabit}
          >
            <Plus size={16} />
            <span>Criar meu primeiro hábito</span>
          </button>
          <button
            id="btn-empty-load-demo"
            type="button"
            className="secondary-btn"
            onClick={onLoadDemo}
          >
            <Sparkles size={15} />
            <span>Explorar com exemplo</span>
          </button>
        </div>
      </section>
    );
  }

  const renderHabitRow = (habit: Habit, scopedIds: string[], index: number) => {
    const stats = statsByHabitId[habit.id];
    const scorePercent = stats?.scorePercent ?? 0;
    const streak = stats?.currentStreak ?? 0;

    const metaParts: string[] = [];
    if (habit.type === 'numeric') {
      metaParts.push(formatNumericGoal(habit));
    }
    if (stats?.currentWeekTarget) {
      metaParts.push(`${stats.currentWeekDone}/${stats.currentWeekTarget} sem`);
    } else if (stats?.currentMonthTarget) {
      metaParts.push(`${stats.currentMonthDone}/${stats.currentMonthTarget} mês`);
    }
    if (streak >= 2) {
      metaParts.push(`${streak}d seguidos`);
    }
    const remSummary = formatReminderSummary(habit.reminders);
    if (remSummary && metaParts.length < 2) {
      metaParts.push(remSummary);
    }

    return (
      <div key={habit.id} className="habit-row">
        {reorderMode ? (
          <div className="reorder-controls">
            <button
              type="button"
              className="reorder-btn"
              aria-label={`Mover ${habit.name} para cima`}
              disabled={index === 0}
              onClick={() => onMoveHabit(habit.id, 'up', scopedIds)}
            >
              <ArrowUp size={13} />
            </button>
            <button
              type="button"
              className="reorder-btn"
              aria-label={`Mover ${habit.name} para baixo`}
              disabled={index === scopedIds.length - 1}
              onClick={() => onMoveHabit(habit.id, 'down', scopedIds)}
            >
              <ArrowDown size={13} />
            </button>
          </div>
        ) : null}

        <button
          id={`habit-open-${habit.id}`}
          type="button"
          className="habit-row-info"
          aria-label={`${habit.name} — força ${scorePercent}%${
            metaParts.length > 0 ? `, ${metaParts.join(', ')}` : ''
          }`}
          onClick={() => onOpenDetail(habit.id)}
        >
          <ScoreRing
            percent={scorePercent}
            color={habit.color}
            size={32}
            strokeWidth={3.2}
            decorative
          />
          <span className="habit-row-text">
            <span className="habit-row-name">{habit.name}</span>
            {metaParts.length > 0 ? (
              <span className="habit-row-meta tabular">
                {metaParts.join(' · ')}
              </span>
            ) : null}
          </span>
        </button>

        <div className="habit-row-cells">
          {visibleDates.map((date) => (
            <DayCell
              key={date}
              habit={habit}
              date={date}
              isToday={date === today}
              evaluation={stats?.evaluationsByDate[date]}
              requireLongPressForBoolean={settings.requireLongPressForBoolean}
              onQuickToggle={onQuickToggle}
              onOpenPopover={onOpenPopover}
            />
          ))}
        </div>
      </div>
    );
  };

  return (
    <div>
      {activeReminders.length > 0 ? (
        <section className="reminder-stack" aria-label="Lembretes do momento">
          {activeReminders.map((item) => (
            <div key={item.fireKey} className="reminder-prompt-card">
              <div className="reminder-prompt-main">
                <span
                  className="reminder-prompt-icon"
                  style={
                    item.habit
                      ? { backgroundColor: habitColorVar(item.habit.color) }
                      : undefined
                  }
                >
                  <Bell size={14} />
                </span>
                <div className="reminder-prompt-copy">
                  <div className="reminder-prompt-head">
                    <strong>{item.title}</strong>
                    <span className="reminder-prompt-time tabular">{item.time}</span>
                  </div>
                  <p className="reminder-prompt-text">{item.prompt}</p>
                  {item.progressNote ? (
                    <p className="reminder-prompt-progress tabular">{item.progressNote}</p>
                  ) : null}
                </div>
              </div>
              <div className="reminder-prompt-actions">
                {item.habit ? (
                  <button
                    type="button"
                    className="demo-banner-btn is-primary"
                    onClick={() => onAnswerReminder(item)}
                  >
                    Responder
                  </button>
                ) : null}
                <button
                  type="button"
                  className="demo-banner-dismiss"
                  aria-label="Dispensar lembrete"
                  onClick={() => onDismissReminder(item.fireKey)}
                >
                  <X size={15} />
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {showDemoBanner ? (
        <aside className="demo-banner" aria-label="Modo exemplo">
          <div className="demo-banner-copy">
            <Sparkles size={15} className="demo-banner-icon" aria-hidden="true" />
            <span>
              <strong>Modo exemplo</strong>
              {hasPersonalHabits
                ? ' — hábitos simulados ainda estão na lista.'
                : ' — explorando com dados simulados.'}
            </span>
          </div>
          <div className="demo-banner-actions">
            {hasPersonalHabits ? (
              <button
                id="btn-exit-demo-only"
                type="button"
                className="demo-banner-btn is-primary"
                onClick={onRemoveDemoOnly}
              >
                <RotateCcw size={13} />
                <span>Remover só exemplos</span>
              </button>
            ) : (
              <button
                id="btn-exit-demo-clean"
                type="button"
                className="demo-banner-btn is-primary"
                onClick={onClearAllDemo}
              >
                <RotateCcw size={13} />
                <span>Começar do zero</span>
              </button>
            )}
            <button
              id="btn-dismiss-demo"
              type="button"
              className="demo-banner-dismiss"
              title="Manter hábitos atuais e ocultar aviso"
              aria-label="Ocultar aviso de modo exemplo"
              onClick={onDismissDemoBanner}
            >
              <X size={15} />
            </button>
          </div>
        </aside>
      ) : null}

      {/* Daily editorial header */}
      <section className="day-overview">
        <div className="day-overview-top">
          <div>
            <h1 className="day-title">{formatFullDatePt(today)}</h1>
            <p className="day-subtitle tabular">
              {todaySummary.dueOrActive === 0
                ? todaySummary.skipped > 0
                  ? 'Dia de descanso — nenhum hábito pendente hoje.'
                  : 'Dia livre — nenhum hábito previsto para hoje.'
                : todaySummary.done === todaySummary.dueOrActive
                  ? 'Todos os hábitos previstos para hoje foram concluídos.'
                  : `${todaySummary.done} de ${todaySummary.dueOrActive} hábitos concluídos hoje${
                      todaySummary.skipped > 0
                        ? ` · ${todaySummary.skipped} em descanso`
                        : ''
                    }`}
            </p>
          </div>

          <div className="day-controls">
            <div className="segmented-control" role="group" aria-label="Modo de exibição">
              <button
                id="btn-view-grouped"
                type="button"
                className={`segmented-btn${settings.viewMode === 'grouped' ? ' is-active' : ''}`}
                onClick={() => onChangeViewMode('grouped')}
                title="Agrupar por período do dia"
              >
                <Layers size={14} />
                <span>Períodos</span>
              </button>
              <button
                id="btn-view-list"
                type="button"
                className={`segmented-btn${settings.viewMode === 'list' ? ' is-active' : ''}`}
                onClick={() => onChangeViewMode('list')}
                title="Lista única clássica"
              >
                <List size={14} />
                <span>Lista</span>
              </button>
            </div>

            <button
              id="btn-toggle-reorder"
              type="button"
              className={`icon-btn${reorderMode ? ' is-active' : ''}`}
              title={reorderMode ? 'Concluir ordenação' : 'Reordenar hábitos'}
              aria-label="Reordenar hábitos"
              aria-pressed={reorderMode}
              onClick={() => setReorderMode((v) => !v)}
            >
              <ArrowUpDown size={16} />
            </button>
          </div>
        </div>

        <div className="today-progress-wrap" aria-label={`Progresso de hoje: ${todaySummary.pct}%`}>
          <div className="today-progress-track">
            <div
              className="today-progress-fill"
              style={{ width: `${todaySummary.pct}%` }}
            />
          </div>
          <span className="today-progress-label tabular">{todaySummary.pct}%</span>
        </div>
      </section>

      {/* Main Habit Check-in Surface */}
      <section className="grid-surface" aria-label="Grade de hábitos">
        <div className="grid-date-bar">
          <div className="grid-nav-left">
            <button
              id="btn-dates-prev"
              type="button"
              className="date-nav-btn"
              aria-label="Dias anteriores"
              title="Dias anteriores (←)"
              onClick={shiftBackward}
            >
              <ChevronLeft size={17} />
            </button>
            <button
              id="btn-dates-next"
              type="button"
              className="date-nav-btn"
              aria-label="Dias mais recentes"
              title="Dias mais recentes (→)"
              disabled={endOffsetDays === 0}
              onClick={shiftForward}
            >
              <ChevronRight size={17} />
            </button>

            {endOffsetDays < 0 ? (
              <button
                id="btn-jump-today"
                type="button"
                className="jump-today-pill"
                onClick={() => setEndOffsetDays(0)}
              >
                Hoje
              </button>
            ) : (
              <span className="date-range-caption">
                {visibleCount <= 5
                  ? `${formatMonthShortPt(Number(anchorMonthDate.slice(5, 7)) - 1)} ${anchorMonthDate.slice(0, 4)}`
                  : formatMonthYearPt(anchorMonthDate)}
              </span>
            )}
          </div>

          <div className="date-columns-header">
            {visibleDates.map((date) => {
              const isToday = date === today;
              return (
                <div
                  key={date}
                  className={`date-col-head${isToday ? ' is-today' : ''}`}
                  title={formatFullDatePt(date)}
                >
                  <span className="date-col-wd">
                    {isToday ? 'Hoje' : formatWeekdayShort(date)}
                  </span>
                  <span className="date-col-num tabular">{formatDayNumber(date)}</span>
                </div>
              );
            })}
          </div>
        </div>

        {settings.viewMode === 'grouped' ? (
          <div>
            {groupedHabits.map(({ period, items, periodDone, periodTotal, periodSkipped }) => {
              const isCollapsed = Boolean(collapsedPeriods[period]);
              const isCurrent = period === currentPeriod;
              const scopedIds = items.map((h) => h.id);
              const periodCounter =
                periodTotal > 0
                  ? `${periodDone}/${periodTotal}`
                  : periodSkipped > 0
                    ? 'Descanso'
                    : 'Livre';
              return (
                <div key={period} className="period-group">
                  <button
                    id={`period-toggle-${period}`}
                    type="button"
                    className={`period-header${isCurrent ? ' is-current' : ''}`}
                    aria-expanded={!isCollapsed}
                    onClick={() =>
                      setCollapsedPeriods((prev) => ({
                        ...prev,
                        [period]: !prev[period],
                      }))
                    }
                  >
                    <span className="period-header-left">
                      <span className="period-icon">
                        <PeriodIcon period={period} />
                      </span>
                      <span className="period-label">{TIME_OF_DAY_META[period].label}</span>
                      {isCurrent ? <span className="period-now-tag">· Agora</span> : null}
                    </span>
                    <span className="period-header-right tabular">
                      <span>{periodCounter}</span>
                      <ChevronDown
                        size={15}
                        style={{
                          transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                          transition: 'transform 160ms ease',
                        }}
                      />
                    </span>
                  </button>

                  {!isCollapsed ? (
                    <div className="habit-list">
                      {items.map((habit, idx) => renderHabitRow(habit, scopedIds, idx))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="habit-list">
            {activeHabits.map((habit, idx) =>
              renderHabitRow(
                habit,
                activeHabits.map((h) => h.id),
                idx,
              ),
            )}
          </div>
        )}
      </section>

      <div className="grid-footer-hint">
        <span>
          {settings.requireLongPressForBoolean
            ? '1 toque abre opções · Toque longo marca direto'
            : '1 toque marca · Toque longo ou clique direito para Pulado e Notas'}
        </span>
        <div className="legend-inline">
          <span className="legend-item">
            <span className="legend-swatch is-skip" />
            <span>Pulado (descanso)</span>
          </span>
          <span className="legend-item">
            <span className="legend-swatch is-note" />
            <span>Com nota</span>
          </span>
        </div>
      </div>
    </div>
  );
}
