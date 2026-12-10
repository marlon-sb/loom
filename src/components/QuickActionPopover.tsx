import { Check, Minus, Pause, Plus, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { habitColorVar } from '../domain/colors';
import { formatFullDatePt } from '../domain/dates';
import { formatCompactNumber, formatNumericGoal } from '../domain/format';
import type { EntryStatus, Habit, HabitEntry } from '../domain/types';

interface QuickActionPopoverProps {
  habit: Habit;
  date: string;
  entry: HabitEntry | undefined;
  prompt?: string;
  onSave: (payload: { status: EntryStatus; value?: number; note?: string }) => Promise<void>;
  onClose: () => void;
}

export function QuickActionPopover({
  habit,
  date,
  entry,
  prompt,
  onSave,
  onClose,
}: QuickActionPopoverProps) {
  const [mode, setMode] = useState<'active' | 'skipped' | 'none'>(() => {
    if (!entry) return 'active';
    if (entry.status === 'skipped') return 'skipped';
    if (entry.status === 'none') return 'none';
    return 'active';
  });
  const [numericText, setNumericText] = useState<string>(() => {
    if (entry?.value !== undefined) return String(entry.value).replace('.', ',');
    return '';
  });
  const [note, setNote] = useState<string>(entry?.note ?? '');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const step = habit.quickStep && habit.quickStep > 0 ? habit.quickStep : 1;
  const target = habit.targetValue ?? 1;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const parseNumeric = (raw: string): number | undefined => {
    const normalized = raw.trim().replace(',', '.');
    if (!normalized) return undefined;
    const n = Number(normalized);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : undefined;
  };

  const adjustValue = (delta: number) => {
    setMode('active');
    setValidationError(null);
    const current = parseNumeric(numericText) ?? 0;
    const next = Math.max(0, Math.round((current + delta) * 1000) / 1000);
    setNumericText(String(next).replace('.', ','));
  };

  const setQuickNumeric = (val: number) => {
    setMode('active');
    setValidationError(null);
    setNumericText(String(val).replace('.', ','));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    if (habit.type === 'numeric' && mode === 'active') {
      const trimmed = numericText.trim();
      const parsed = parseNumeric(trimmed);
      if (trimmed !== '' && parsed === undefined) {
        setValidationError('Digite um número válido (ex.: 2 ou 1,5).');
        return;
      }
      if (trimmed === '' && !note.trim()) {
        setValidationError('Informe um valor ou escolha Pulado / Limpar.');
        return;
      }
    }

    setValidationError(null);
    setSaving(true);
    try {
      if (mode === 'skipped') {
        await onSave({ status: 'skipped', note });
      } else if (mode === 'none') {
        await onSave({ status: 'none', note });
      } else if (habit.type === 'numeric') {
        const parsed = parseNumeric(numericText);
        if (parsed === undefined) {
          await onSave({ status: 'none', note });
        } else {
          await onSave({ status: 'done', value: parsed, note });
        }
      } else {
        await onSave({ status: 'done', note });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const pillStyle = { '--pill-color': habitColorVar(habit.color) } as CSSProperties;

  return (
    <div
      className="popover-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-popover-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="quick-popover" style={pillStyle} onSubmit={handleSubmit}>
        <div className="popover-head">
          <div className="popover-title-wrap">
            <span
              className="popover-color-dot"
              style={{ backgroundColor: habitColorVar(habit.color) }}
            />
            <div>
              <h3 id="quick-popover-title" className="popover-habit-name">
                {habit.name}
              </h3>
              <p className="popover-date">{formatFullDatePt(date)}</p>
            </div>
          </div>
          <button
            id="btn-close-popover"
            type="button"
            className="icon-btn"
            aria-label="Fechar"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        {prompt ? (
          <div className="popover-prompt-callout" role="note">
            {prompt}
          </div>
        ) : null}

        <div className="status-pills" role="group" aria-label="Status do dia">
            <button
              id="btn-status-done"
              type="button"
              className={`status-pill-btn${mode === 'active' ? ' is-done' : ''}`}
              onClick={() => {
                setMode('active');
                setValidationError(null);
              }}
            >
              <Check size={16} />
              <span>{habit.type === 'numeric' ? 'Registrar' : 'Feito'}</span>
            </button>

            <button
              id="btn-status-skip"
              type="button"
              className={`status-pill-btn${mode === 'skipped' ? ' is-skipped' : ''}`}
              onClick={() => {
                setMode('skipped');
                setValidationError(null);
              }}
            >
              <Pause size={15} />
              <span>Pulado</span>
            </button>

            <button
              id="btn-status-clear"
              type="button"
              className={`status-pill-btn${mode === 'none' ? ' is-none' : ''}`}
              onClick={() => {
                setMode('none');
                setNumericText('');
                setValidationError(null);
              }}
            >
              <RotateCcw size={15} />
              <span>Limpar</span>
            </button>
          </div>

          {habit.type === 'numeric' && mode === 'active' ? (
            <div className="numeric-editor">
              <div className="numeric-stepper-row">
                <button
                  id="btn-numeric-minus"
                  type="button"
                  className="step-btn"
                  aria-label={`Diminuir ${step}`}
                  onClick={() => adjustValue(-step)}
                >
                  <Minus size={17} />
                </button>
                <div className="numeric-input-box">
                  <input
                    id="input-numeric-value"
                    type="text"
                    inputMode="decimal"
                    className="numeric-input tabular"
                    placeholder="—"
                    value={numericText}
                    onChange={(e) => {
                      setNumericText(e.target.value);
                      setValidationError(null);
                    }}
                    autoFocus
                  />
                  {habit.unit ? (
                    <span className="numeric-unit-suffix">{habit.unit}</span>
                  ) : null}
                </div>
                <button
                  id="btn-numeric-plus"
                  type="button"
                  className="step-btn"
                  aria-label={`Aumentar ${step}`}
                  onClick={() => adjustValue(step)}
                >
                  <Plus size={17} />
                </button>
              </div>

              <div className="numeric-quick-chips">
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="quick-chip tabular"
                    onClick={() => adjustValue(step)}
                  >
                    +{formatCompactNumber(step)}
                  </button>
                  <button
                    type="button"
                    className="quick-chip is-goal tabular"
                    onClick={() => setQuickNumeric(target)}
                  >
                    Meta: {formatNumericGoal(habit)}
                  </button>
                  {habit.targetType === 'at_most' ? (
                    <button
                      type="button"
                      className="quick-chip tabular"
                      onClick={() => setQuickNumeric(0)}
                    >
                      0 {habit.unit ?? ''}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {mode === 'skipped' ? (
            <p className="popover-skip-hint">
              <strong>Dia de descanso:</strong> preserva sua sequência atual e congela a força do
              hábito sem penalizar.
            </p>
          ) : null}

          <div className="note-field-wrap">
            <label className="field-label" htmlFor="input-checkin-note">
              <span>Nota rápida</span>
              <span className="field-label-hint">Opcional</span>
            </label>
            <textarea
              id="input-checkin-note"
              className="text-area"
              placeholder={
                mode === 'skipped'
                  ? 'Ex.: Dia de viagem, recuperação muscular...'
                  : 'Ex.: Como foi? O que ajudou ou atrapalhou hoje?'
              }
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setValidationError(null);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
          </div>

          {validationError ? (
            <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.8rem', fontWeight: 500 }}>
              {validationError}
            </p>
          ) : null}

          <div className="popover-actions">
          <button type="button" className="secondary-btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            id="btn-save-popover"
            type="submit"
            className="primary-btn"
            disabled={saving}
          >
            Salvar
          </button>
        </div>
      </form>
    </div>
  );
}
