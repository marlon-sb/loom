import {
  Archive,
  ArchiveRestore,
  Bell,
  Check,
  Clock,
  Hash,
  Moon,
  Plus,
  Sparkles,
  Sun,
  Sunrise,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import type { HabitDraft } from '../db/actions';
import {
  HABIT_COLORS,
  habitColorVar,
  TIME_OF_DAY_META,
  TIME_OF_DAY_ORDER,
} from '../domain/colors';
import {
  createThreeSlotReminders,
  generateReminderId,
  isValidTimeHHMM,
  sortRemindersByTime,
} from '../domain/reminders';
import type {
  Habit,
  HabitColorKey,
  HabitFrequency,
  HabitReminder,
  HabitType,
  TargetType,
  TimeOfDay,
} from '../domain/types';

interface HabitFormSheetProps {
  initialHabit?: Habit;
  onSave: (draft: HabitDraft) => Promise<void>;
  onArchive?: (habit: Habit, archived: boolean) => Promise<void>;
  onDelete?: (habit: Habit) => Promise<void>;
  onClose: () => void;
}

const WEEKDAY_BUTTONS = [
  { day: 1, label: 'S', title: 'Segunda' },
  { day: 2, label: 'T', title: 'Terça' },
  { day: 3, label: 'Q', title: 'Quarta' },
  { day: 4, label: 'Q', title: 'Quinta' },
  { day: 5, label: 'S', title: 'Sexta' },
  { day: 6, label: 'S', title: 'Sábado' },
  { day: 0, label: 'D', title: 'Domingo' },
] as const;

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

export function HabitFormSheet({
  initialHabit,
  onSave,
  onArchive,
  onDelete,
  onClose,
}: HabitFormSheetProps) {
  const isEditing = Boolean(initialHabit);

  const [name, setName] = useState(initialHabit?.name ?? '');
  const [question, setQuestion] = useState(initialHabit?.question ?? '');
  const [type, setType] = useState<HabitType>(initialHabit?.type ?? 'boolean');
  const [color, setColor] = useState<HabitColorKey>(initialHabit?.color ?? 'terracotta');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(
    initialHabit?.timeOfDay ?? 'morning',
  );

  // Frequency state
  const [freqKind, setFreqKind] = useState<HabitFrequency['kind']>(
    initialHabit?.frequency.kind ?? 'daily',
  );
  const [weekdays, setWeekdays] = useState<number[]>(
    initialHabit?.frequency.kind === 'weekdays'
      ? initialHabit.frequency.days
      : [1, 3, 5],
  );
  const [timesPerWeek, setTimesPerWeek] = useState<string>(
    String(
      initialHabit?.frequency.kind === 'times_per_week' ? initialHabit.frequency.count : 3,
    ),
  );
  const [everyDays, setEveryDays] = useState<string>(
    String(
      initialHabit?.frequency.kind === 'interval' ? initialHabit.frequency.everyDays : 2,
    ),
  );
  const [timesPerMonth, setTimesPerMonth] = useState<string>(
    String(
      initialHabit?.frequency.kind === 'times_per_month'
        ? initialHabit.frequency.count
        : 12,
    ),
  );

  // Numeric fields
  const [targetValue, setTargetValue] = useState<string>(
    initialHabit?.targetValue !== undefined
      ? String(initialHabit.targetValue).replace('.', ',')
      : '20',
  );
  const [targetType, setTargetType] = useState<TargetType>(
    initialHabit?.targetType ?? 'at_least',
  );
  const [unit, setUnit] = useState(initialHabit?.unit ?? '');
  const [quickStep, setQuickStep] = useState<string>(
    initialHabit?.quickStep !== undefined
      ? String(initialHabit.quickStep).replace('.', ',')
      : '',
  );

  // Multi-time reminders
  const [reminders, setReminders] = useState<HabitReminder[]>(() =>
    initialHabit?.reminders ? sortRemindersByTime(initialHabit.reminders) : [],
  );

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const toggleWeekday = (day: number) => {
    setWeekdays((prev) => {
      if (prev.includes(day)) {
        if (prev.length <= 1) return prev; // Keep at least 1 day selected
        return prev.filter((d) => d !== day);
      }
      return [...prev, day];
    });
  };

  const buildFrequency = (): { freq?: HabitFrequency; error?: string } => {
    switch (freqKind) {
      case 'daily':
        return { freq: { kind: 'daily' } };
      case 'weekdays':
        return {
          freq: { kind: 'weekdays', days: weekdays.length > 0 ? weekdays : [1, 3, 5] },
        };
      case 'times_per_week': {
        const count = Number.parseInt(timesPerWeek.trim(), 10);
        if (!Number.isFinite(count) || count < 1 || count > 7) {
          return { error: 'Informe entre 1 e 7 vezes por semana.' };
        }
        return { freq: { kind: 'times_per_week', count } };
      }
      case 'interval': {
        const days = Number.parseInt(everyDays.trim(), 10);
        if (!Number.isFinite(days) || days < 2 || days > 60) {
          return { error: 'Informe um intervalo entre 2 e 60 dias.' };
        }
        return { freq: { kind: 'interval', everyDays: days } };
      }
      case 'times_per_month': {
        const count = Number.parseInt(timesPerMonth.trim(), 10);
        if (!Number.isFinite(count) || count < 1 || count > 31) {
          return { error: 'Informe entre 1 e 31 vezes por mês.' };
        }
        return { freq: { kind: 'times_per_month', count } };
      }
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Dê um nome ao hábito.');
      return;
    }

    const freqResult = buildFrequency();
    if (freqResult.error || !freqResult.freq) {
      setError(freqResult.error ?? 'Frequência inválida.');
      return;
    }

    let parsedTarget: number | undefined;
    let parsedStep: number | undefined;
    if (type === 'numeric') {
      const n = Number(targetValue.trim().replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || (targetType === 'at_least' && n <= 0)) {
        setError('Informe uma meta numérica válida.');
        return;
      }
      parsedTarget = n;
      if (quickStep.trim()) {
        const s = Number(quickStep.trim().replace(',', '.'));
        if (!Number.isFinite(s) || s <= 0) {
          setError('O passo (+/-) precisa ser maior que zero.');
          return;
        }
        parsedStep = s;
      }
    }

    for (const rem of reminders) {
      if (!isValidTimeHHMM(rem.time)) {
        setError('Informe horários válidos no formato HH:MM para todos os lembretes.');
        return;
      }
    }

    setError(null);
    setSaving(true);
    try {
      await onSave({
        name: trimmedName,
        question: question.trim() || undefined,
        type,
        color,
        timeOfDay,
        frequency: freqResult.freq,
        targetValue: parsedTarget,
        targetType: type === 'numeric' ? targetType : undefined,
        unit: type === 'numeric' ? unit.trim() || undefined : undefined,
        quickStep: parsedStep,
        reminders: reminders.length > 0 ? sortRemindersByTime(reminders) : undefined,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const addReminderSlot = () => {
    const defaultTimes =
      timeOfDay === 'morning'
        ? ['08:30', '13:30', '20:00']
        : timeOfDay === 'afternoon'
          ? ['14:00', '18:00', '21:00']
          : timeOfDay === 'evening'
            ? ['20:30', '21:30', '09:00']
            : ['09:30', '15:00', '20:30'];
    const used = new Set(reminders.map((r) => r.time));
    const nextTime = defaultTimes.find((t) => !used.has(t)) ?? '12:00';
    setReminders((prev) => [
      ...prev,
      {
        id: generateReminderId(),
        time: nextTime,
        message: '',
        enabled: true,
      },
    ]);
  };

  const updateReminderSlot = (id: string, patch: Partial<HabitReminder>) => {
    setReminders((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeReminderSlot = (id: string) => {
    setReminders((prev) => prev.filter((r) => r.id !== id));
  };

  return (
    <div
      className="modal-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="habit-form-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="modal-sheet" onSubmit={handleSubmit}>
        <div className="modal-header">
          <h2 id="habit-form-title" className="modal-title">
            {isEditing ? 'Editar hábito' : 'Novo hábito'}
          </h2>
          <button
            id="btn-close-habit-form"
            type="button"
            className="icon-btn"
            aria-label="Fechar"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="form-group">
            <label className="field-label" htmlFor="habit-name-input">
              Nome do hábito
            </label>
            <input
              id="habit-name-input"
              type="text"
              className="text-input"
              placeholder="Ex.: Meditar 10 min, Ler antes de dormir..."
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              autoFocus
            />
          </div>

          <div className="form-group">
            <label className="field-label" htmlFor="habit-question-input">
              <span>Pergunta de reflexão</span>
              <span className="field-label-hint">Opcional</span>
            </label>
            <input
              id="habit-question-input"
              type="text"
              className="text-input"
              placeholder="Ex.: Você dedicou 10 minutos para respirar hoje?"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={140}
            />
          </div>

          <div className="form-group">
            <span className="field-label">Tipo de acompanhamento</span>
            <div className="choice-grid">
              <button
                id="choice-type-boolean"
                type="button"
                className={`choice-card${type === 'boolean' ? ' is-selected' : ''}`}
                onClick={() => setType('boolean')}
              >
                <Check size={16} />
                <span>Sim / Não</span>
              </button>
              <button
                id="choice-type-numeric"
                type="button"
                className={`choice-card${type === 'numeric' ? ' is-selected' : ''}`}
                onClick={() => setType('numeric')}
              >
                <Hash size={16} />
                <span>Numérico</span>
              </button>
            </div>
          </div>

          {type === 'numeric' ? (
            <div className="form-group">
              <div className="form-row-2">
                <div className="form-group">
                  <label className="field-label" htmlFor="habit-target-type">
                    Regra
                  </label>
                  <select
                    id="habit-target-type"
                    className="select-input"
                    value={targetType}
                    onChange={(e) => setTargetType(e.target.value as TargetType)}
                  >
                    <option value="at_least">Pelo menos</option>
                    <option value="at_most">No máximo</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="field-label" htmlFor="habit-target-value">
                    Meta diária
                  </label>
                  <input
                    id="habit-target-value"
                    type="text"
                    inputMode="decimal"
                    className="text-input tabular"
                    value={targetValue}
                    onChange={(e) => setTargetValue(e.target.value)}
                    placeholder="20"
                  />
                </div>
              </div>

              <div className="form-row-2" style={{ marginTop: 6 }}>
                <div className="form-group">
                  <label className="field-label" htmlFor="habit-unit-input">
                    <span>Unidade</span>
                    <span className="field-label-hint">Ex.: L, min, pág</span>
                  </label>
                  <input
                    id="habit-unit-input"
                    type="text"
                    className="text-input"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="min"
                    maxLength={12}
                  />
                </div>
                <div className="form-group">
                  <label className="field-label" htmlFor="habit-step-input">
                    <span>Passo (+/-)</span>
                    <span className="field-label-hint">Opcional</span>
                  </label>
                  <input
                    id="habit-step-input"
                    type="text"
                    inputMode="decimal"
                    className="text-input tabular"
                    value={quickStep}
                    onChange={(e) => setQuickStep(e.target.value)}
                    placeholder="1"
                  />
                </div>
              </div>
            </div>
          ) : null}

          <div className="form-group">
            <label className="field-label" htmlFor="habit-freq-select">
              Frequência
            </label>
            <select
              id="habit-freq-select"
              className="select-input"
              value={freqKind}
              onChange={(e) => setFreqKind(e.target.value as HabitFrequency['kind'])}
            >
              <option value="daily">Todo dia</option>
              <option value="weekdays">Dias específicos da semana</option>
              <option value="times_per_week">X vezes por semana</option>
              <option value="interval">A cada X dias</option>
              <option value="times_per_month">X vezes por mês</option>
            </select>

            {freqKind === 'weekdays' ? (
              <div className="weekday-picker" style={{ marginTop: 6 }}>
                {WEEKDAY_BUTTONS.map((btn) => {
                  const selected = weekdays.includes(btn.day);
                  return (
                    <button
                      key={btn.day}
                      type="button"
                      className={`weekday-chip${selected ? ' is-selected' : ''}`}
                      title={btn.title}
                      aria-pressed={selected}
                      onClick={() => toggleWeekday(btn.day)}
                    >
                      {btn.label}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {freqKind === 'times_per_week' ? (
              <div className="setting-row" style={{ marginTop: 6 }}>
                <span className="setting-row-title">Quantas vezes por semana?</span>
                <input
                  id="habit-times-per-week"
                  type="text"
                  inputMode="numeric"
                  className="text-input tabular"
                  style={{ width: 78, textAlign: 'center' }}
                  value={timesPerWeek}
                  onChange={(e) => setTimesPerWeek(e.target.value.replace(/\D/g, '').slice(0, 2))}
                />
              </div>
            ) : null}

            {freqKind === 'interval' ? (
              <div className="setting-row" style={{ marginTop: 6 }}>
                <span className="setting-row-title">Repetir a cada quantos dias?</span>
                <input
                  id="habit-every-days"
                  type="text"
                  inputMode="numeric"
                  className="text-input tabular"
                  style={{ width: 78, textAlign: 'center' }}
                  value={everyDays}
                  onChange={(e) => setEveryDays(e.target.value.replace(/\D/g, '').slice(0, 2))}
                />
              </div>
            ) : null}

            {freqKind === 'times_per_month' ? (
              <div className="setting-row" style={{ marginTop: 6 }}>
                <span className="setting-row-title">Quantas vezes por mês?</span>
                <input
                  id="habit-times-per-month"
                  type="text"
                  inputMode="numeric"
                  className="text-input tabular"
                  style={{ width: 78, textAlign: 'center' }}
                  value={timesPerMonth}
                  onChange={(e) => setTimesPerMonth(e.target.value.replace(/\D/g, '').slice(0, 2))}
                />
              </div>
            ) : null}
          </div>

          <div className="form-group">
            <span className="field-label">Período do dia</span>
            <div className="choice-grid">
              {TIME_OF_DAY_ORDER.map((period) => (
                <button
                  key={period}
                  id={`choice-period-${period}`}
                  type="button"
                  className={`choice-card${timeOfDay === period ? ' is-selected' : ''}`}
                  onClick={() => setTimeOfDay(period)}
                >
                  <PeriodIcon period={period} />
                  <span>{TIME_OF_DAY_META[period].label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="form-group">
            <div className="field-label">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Bell size={13} />
                <span>Lembretes</span>
              </span>
              <span className="field-label-hint">1 ou mais horários por dia</span>
            </div>

            {reminders.length > 0 ? (
              <div className="reminders-list">
                {reminders.map((rem, idx) => (
                  <div key={rem.id} className="reminder-slot-card">
                    <div className="reminder-slot-top">
                      <input
                        id={`reminder-time-${idx}`}
                        type="time"
                        className="time-input tabular"
                        aria-label={`Horário do lembrete ${idx + 1}`}
                        value={rem.time}
                        onChange={(e) =>
                          updateReminderSlot(rem.id, { time: e.target.value })
                        }
                      />
                      <div className="reminder-slot-actions">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={rem.enabled}
                          aria-label={`Ativar lembrete ${rem.time}`}
                          className={`toggle-switch is-sm${rem.enabled ? ' is-on' : ''}`}
                          onClick={() =>
                            updateReminderSlot(rem.id, { enabled: !rem.enabled })
                          }
                        >
                          <span className="toggle-switch-knob" />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 28, height: 28 }}
                          aria-label={`Remover lembrete ${rem.time}`}
                          onClick={() => removeReminderSlot(rem.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    <input
                      id={`reminder-msg-${idx}`}
                      type="text"
                      className="text-input reminder-msg-input"
                      placeholder={
                        type === 'numeric'
                          ? 'Pergunta deste horário (ex.: Quanto bebeu pela manhã até agora?)'
                          : 'Pergunta deste horário (opcional)'
                      }
                      value={rem.message ?? ''}
                      onChange={(e) =>
                        updateReminderSlot(rem.id, { message: e.target.value })
                      }
                      maxLength={140}
                    />
                  </div>
                ))}
              </div>
            ) : null}

            <div className="reminder-add-row">
              <button
                id="btn-add-reminder-slot"
                type="button"
                className="secondary-btn"
                style={{ height: 32, padding: '0 11px', fontSize: '0.8rem' }}
                onClick={addReminderSlot}
              >
                <Plus size={14} />
                <span>Adicionar horário</span>
              </button>

              {reminders.length === 0 ? (
                <button
                  id="btn-preset-three-slots"
                  type="button"
                  className="secondary-btn"
                  style={{ height: 32, padding: '0 11px', fontSize: '0.8rem' }}
                  onClick={() => setReminders(createThreeSlotReminders(type))}
                >
                  <Sparkles size={13} />
                  <span>Manhã, Tarde e Noite</span>
                </button>
              ) : null}
            </div>
          </div>

          <div className="form-group">
            <span className="field-label">Cor editorial</span>
            <div className="color-swatches" role="radiogroup" aria-label="Cor do hábito">
              {HABIT_COLORS.map((c) => {
                const selected = color === c.key;
                const cssVar = habitColorVar(c.key);
                return (
                  <button
                    key={c.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={c.label}
                    title={c.label}
                    className={`color-swatch-btn${selected ? ' is-selected' : ''}`}
                    style={
                      {
                        backgroundColor: cssVar,
                        '--swatch-color': cssVar,
                      } as CSSProperties
                    }
                    onClick={() => setColor(c.key)}
                  >
                    {selected ? <Check size={16} strokeWidth={2.7} /> : null}
                  </button>
                );
              })}
            </div>
          </div>

          {error ? (
            <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.84rem', fontWeight: 500 }}>
              {error}
            </p>
          ) : null}

          {isEditing && initialHabit && (onArchive || onDelete) ? (
            <div className="settings-section" style={{ paddingTop: 6 }}>
              <span className="settings-section-title">Gerenciar hábito</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {onArchive ? (
                  <button
                    id="btn-archive-habit"
                    type="button"
                    className="secondary-btn"
                    onClick={async () => {
                      await onArchive(initialHabit, !initialHabit.archived);
                      onClose();
                    }}
                  >
                    {initialHabit.archived ? (
                      <>
                        <ArchiveRestore size={15} />
                        <span>Reativar</span>
                      </>
                    ) : (
                      <>
                        <Archive size={15} />
                        <span>Arquivar</span>
                      </>
                    )}
                  </button>
                ) : null}

                {onDelete ? (
                  !confirmDelete ? (
                    <button
                      id="btn-delete-habit-arm"
                      type="button"
                      className="danger-btn"
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Trash2 size={15} />
                      <span>Excluir</span>
                    </button>
                  ) : (
                    <>
                      <button
                        id="btn-delete-habit-confirm"
                        type="button"
                        className="danger-btn"
                        onClick={async () => {
                          await onDelete(initialHabit);
                          onClose();
                        }}
                      >
                        <Trash2 size={15} />
                        <span>Confirmar exclusão</span>
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => setConfirmDelete(false)}
                      >
                        Manter
                      </button>
                    </>
                  )
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <div className="modal-footer">
          <button type="button" className="secondary-btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            id="btn-submit-habit"
            type="submit"
            className="primary-btn"
            disabled={saving}
          >
            {isEditing ? 'Salvar alterações' : 'Criar hábito'}
          </button>
        </div>
      </form>
    </div>
  );
}
