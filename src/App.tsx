import { useLiveQuery } from 'dexie-react-hooks';
import { Moon, Plus, Settings, Sun } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { HabitFormSheet } from './components/HabitFormSheet';
import { LoomMark } from './components/LoomMark';
import { QuickActionPopover } from './components/QuickActionPopover';
import { SettingsModal } from './components/SettingsModal';
import {
  clearAllData,
  createHabit,
  deleteHabit,
  importBackupData,
  loadDemoData,
  moveHabitOrder,
  saveHabitEntry,
  setHabitArchived,
  toggleBooleanEntry,
  updateAppSettings,
  updateHabit,
  type HabitDraft,
} from './db/actions';
import { db, SETTINGS_DOC_KEY } from './db/database';
import { addDays, makeEntryId, todayKey } from './domain/dates';
import { computeHabitStats } from './domain/scoring';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type Habit,
  type HabitStats,
} from './domain/types';
import { HabitDetailView } from './views/HabitDetailView';
import { HomeView } from './views/HomeView';

function resolveEffectiveTheme(theme: AppSettings['theme']): 'light' | 'dark' {
  if (theme === 'light' || theme === 'dark') return theme;
  if (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

export function App() {
  const [today, setToday] = useState<string>(() => todayKey());
  const [selectedHabitId, setSelectedHabitId] = useState<string | null>(null);
  const [formState, setFormState] = useState<
    { open: false } | { open: true; habit?: Habit }
  >({ open: false });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [popoverTarget, setPopoverTarget] = useState<{
    habit: Habit;
    date: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const habits = useLiveQuery(() => db.habits.orderBy('sortOrder').toArray(), []);
  const entries = useLiveQuery(() => db.entries.toArray(), []);
  const settingsRow = useLiveQuery(() => db.settings.get(SETTINGS_DOC_KEY), []);

  const settings: AppSettings = useMemo(
    () => ({
      ...DEFAULT_SETTINGS,
      ...((settingsRow?.value as Partial<AppSettings> | undefined) ?? {}),
    }),
    [settingsRow],
  );

  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() =>
    resolveEffectiveTheme(settings.theme),
  );

  // Sync theme attribute and browser theme-color
  useEffect(() => {
    const apply = () => {
      const eff = resolveEffectiveTheme(settings.theme);
      setResolvedTheme(eff);
      document.documentElement.setAttribute('data-theme', eff);
      const metas = document.querySelectorAll('meta[name="theme-color"]');
      metas.forEach((m) =>
        m.setAttribute('content', eff === 'dark' ? '#161618' : '#F7F5F0'),
      );
    };
    apply();
    if (settings.theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings.theme]);

  // Rollover today automatically if app stays open across midnight
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = todayKey();
      setToday((prev) => (prev === current ? prev : current));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Keyboard shortcuts (N for new habit, Escape to leave detail view)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
      if (formState.open || settingsOpen || popoverTarget) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setFormState({ open: true });
      } else if (e.key === 'Escape' && selectedHabitId) {
        setSelectedHabitId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [formState.open, settingsOpen, popoverTarget, selectedHabitId]);

  const notify = (message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  };

  // Compute statistics per habit (memoized cleanly)
  const statsByHabitId = useMemo(() => {
    if (!habits || !entries) return {} as Record<string, HabitStats>;
    const byHabit = new Map<string, typeof entries>();
    for (const entry of entries) {
      const arr = byHabit.get(entry.habitId);
      if (arr) arr.push(entry);
      else byHabit.set(entry.habitId, [entry]);
    }
    const evaluateFrom = addDays(today, -210);
    const result: Record<string, HabitStats> = {};
    for (const habit of habits) {
      result[habit.id] = computeHabitStats(habit, byHabit.get(habit.id) ?? [], {
        today,
        weekStartsOn: settings.weekStartsOn,
        evaluateFrom,
      });
    }
    return result;
  }, [habits, entries, today, settings.weekStartsOn]);

  const selectedHabit = useMemo(
    () => (selectedHabitId && habits ? habits.find((h) => h.id === selectedHabitId) : undefined),
    [selectedHabitId, habits],
  );

  const popoverEntry = useMemo(() => {
    if (!popoverTarget || !entries) return undefined;
    const id = makeEntryId(popoverTarget.habit.id, popoverTarget.date);
    return entries.find((e) => e.id === id);
  }, [popoverTarget, entries]);

  const handleSaveHabitForm = async (draft: HabitDraft) => {
    if (formState.open && formState.habit) {
      await updateHabit(formState.habit.id, draft);
      notify(`"${draft.name}" atualizado.`);
    } else {
      await createHabit(draft);
      notify(`"${draft.name}" criado.`);
    }
  };

  const handleCycleTheme = () => {
    const next = resolvedTheme === 'dark' ? 'light' : 'dark';
    void updateAppSettings({ theme: next });
  };

  const isLoading = habits === undefined || entries === undefined;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <button
            id="btn-brand-home"
            type="button"
            className="brand"
            onClick={() => setSelectedHabitId(null)}
            aria-label="Loom — Voltar ao início"
          >
            <LoomMark />
            <span className="brand-title">Loom</span>
          </button>

          <div className="topbar-actions">
            <button
              id="btn-quick-theme"
              type="button"
              className="icon-btn"
              onClick={handleCycleTheme}
              title={
                resolvedTheme === 'dark'
                  ? 'Mudar para modo claro'
                  : 'Mudar para modo escuro'
              }
              aria-label="Alternar tema claro/escuro"
            >
              {resolvedTheme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>

            <button
              id="btn-open-settings"
              type="button"
              className="icon-btn"
              onClick={() => setSettingsOpen(true)}
              title="Preferências e backup"
              aria-label="Preferências e backup"
            >
              <Settings size={18} />
            </button>

            <button
              id="btn-new-habit"
              type="button"
              className="primary-btn"
              onClick={() => setFormState({ open: true })}
              title="Novo hábito (N)"
            >
              <Plus size={16} />
              <span>Novo</span>
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        {isLoading ? null : selectedHabit && statsByHabitId[selectedHabit.id] ? (
          <HabitDetailView
            habit={selectedHabit}
            stats={statsByHabitId[selectedHabit.id]}
            today={today}
            weekStartsOn={settings.weekStartsOn}
            onBack={() => setSelectedHabitId(null)}
            onEditHabit={(h) => setFormState({ open: true, habit: h })}
            onSelectDate={(h, date) => setPopoverTarget({ habit: h, date })}
          />
        ) : (
          <HomeView
            habits={habits}
            statsByHabitId={statsByHabitId}
            settings={settings}
            today={today}
            onChangeViewMode={(mode) => void updateAppSettings({ viewMode: mode })}
            onQuickToggle={(habit, date) => {
              void toggleBooleanEntry(habit, date);
            }}
            onOpenPopover={(habit, date) => setPopoverTarget({ habit, date })}
            onOpenDetail={(habitId) => setSelectedHabitId(habitId)}
            onMoveHabit={(habitId, dir, scopedIds) => {
              void moveHabitOrder(habitId, dir, scopedIds);
            }}
            onNewHabit={() => setFormState({ open: true })}
            onLoadDemo={() => {
              void loadDemoData().then(() => notify('Hábitos de exemplo carregados.'));
            }}
          />
        )}
      </main>

      {popoverTarget ? (
        <QuickActionPopover
          habit={popoverTarget.habit}
          date={popoverTarget.date}
          entry={popoverEntry}
          onSave={async (payload) => {
            await saveHabitEntry(popoverTarget.habit, popoverTarget.date, payload);
            if (payload.status === 'skipped') {
              notify('Dia marcado como descanso.');
            }
          }}
          onClose={() => setPopoverTarget(null)}
        />
      ) : null}

      {formState.open ? (
        <HabitFormSheet
          initialHabit={formState.habit}
          onSave={handleSaveHabitForm}
          onArchive={async (habit, archived) => {
            await setHabitArchived(habit.id, archived);
            notify(
              archived ? `"${habit.name}" arquivado.` : `"${habit.name}" reativado.`,
            );
            if (archived && selectedHabitId === habit.id) {
              setSelectedHabitId(null);
            }
          }}
          onDelete={async (habit) => {
            await deleteHabit(habit.id);
            notify(`"${habit.name}" excluído.`);
            if (selectedHabitId === habit.id) {
              setSelectedHabitId(null);
            }
          }}
          onClose={() => setFormState({ open: false })}
        />
      ) : null}

      {settingsOpen && habits && entries ? (
        <SettingsModal
          settings={settings}
          habits={habits}
          entries={entries}
          onUpdateSettings={updateAppSettings}
          onImportBackup={importBackupData}
          onUnarchiveHabit={(habit) => setHabitArchived(habit.id, false)}
          onOpenHabit={(habitId) => setSelectedHabitId(habitId)}
          onLoadDemo={loadDemoData}
          onClearAll={async () => {
            await clearAllData();
            setSelectedHabitId(null);
          }}
          onNotify={notify}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      {toast ? (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

export default App;
