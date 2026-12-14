import { useLiveQuery } from 'dexie-react-hooks';
import { Moon, Plus, Settings, Sun } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HabitFormSheet } from './components/HabitFormSheet';
import { LoomMark } from './components/LoomMark';
import { QuickActionPopover } from './components/QuickActionPopover';
import { SettingsModal } from './components/SettingsModal';
import {
  clearAllData,
  clearDemoHabitsOnly,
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
import {
  addDays,
  getCurrentTimeOfDay,
  makeEntryId,
  todayKey,
} from './domain/dates';
import {
  showLocalNotification,
  syncPushSchedule,
  verifyAndHealPushConnection,
} from './domain/pushClient';
import {
  buildCheckinUrl,
  evaluateDueReminders,
  type DueReminderItem,
} from './domain/reminders';
import { computeHabitStats } from './domain/scoring';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type Habit,
  type HabitStats,
  type TimeOfDay,
} from './domain/types';
import { HabitDetailView } from './views/HabitDetailView';
import { HomeView } from './views/HomeView';

const FIRED_STORAGE_KEY = 'loom_fired_reminders_v1';

function readFiredKeysForToday(today: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(FIRED_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return new Set();
    return new Set(
      arr.filter((k): k is string => typeof k === 'string' && k.startsWith(`${today}::`)),
    );
  } catch {
    return new Set();
  }
}

function writeFiredKeys(keys: Set<string>): void {
  try {
    window.localStorage.setItem(FIRED_STORAGE_KEY, JSON.stringify([...keys]));
  } catch {
    // Ignore storage quota / private mode issues
  }
}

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
  const [currentPeriod, setCurrentPeriod] = useState<Exclude<TimeOfDay, 'anytime'>>(
    () => getCurrentTimeOfDay(),
  );
  const [selectedHabitId, setSelectedHabitId] = useState<string | null>(null);
  const [formState, setFormState] = useState<
    { open: false } | { open: true; habit?: Habit }
  >({ open: false });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [popoverTarget, setPopoverTarget] = useState<{
    habit: Habit;
    date: string;
    prompt?: string;
  } | null>(null);
  const [activeReminders, setActiveReminders] = useState<DueReminderItem[]>([]);
  const [demoDismissedSession, setDemoDismissedSession] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const deepLinkHandledRef = useRef(false);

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

  // Keep today & time-of-day fresh across midnight and PWA background resume
  useEffect(() => {
    const syncClock = () => {
      const nextToday = todayKey();
      const nextPeriod = getCurrentTimeOfDay();
      setToday((prev) => (prev === nextToday ? prev : nextToday));
      setCurrentPeriod((prev) => (prev === nextPeriod ? prev : nextPeriod));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncClock();
    };
    const id = window.setInterval(syncClock, 60_000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', syncClock);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', syncClock);
    };
  }, []);

  // Scroll to top cleanly when switching between list and detail views
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [selectedHabitId]);

  const anyModalOpen = formState.open || settingsOpen || Boolean(popoverTarget);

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
      if (anyModalOpen) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setFormState({ open: true });
      } else if (e.key === 'Escape' && selectedHabitId) {
        setSelectedHabitId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [anyModalOpen, selectedHabitId]);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  // Detect demo mode (both explicit flag and existing demo-only datasets from earlier sessions)
  const demoInfo = useMemo(() => {
    if (!habits || habits.length === 0) {
      return { showBanner: false, hasPersonalHabits: false };
    }
    const demoCount = habits.filter((h) => h.id.startsWith('demo-')).length;
    const personalCount = habits.length - demoCount;
    const isDemoActive =
      demoCount > 0 &&
      (settings.demoMode || (personalCount === 0 && !demoDismissedSession));
    return {
      showBanner: isDemoActive,
      hasPersonalHabits: personalCount > 0,
    };
  }, [habits, settings.demoMode, demoDismissedSession]);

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

  // Open habit check-in from URL deep-link (?checkin=<habitId>&prompt=...) or notification click
  const openCheckinByHabitId = useCallback(
    (habitId: string, prompt?: string) => {
      if (!habits) return;
      const found = habits.find((h) => h.id === habitId);
      if (!found) return;
      setSelectedHabitId(null);
      setSettingsOpen(false);
      setFormState({ open: false });
      setPopoverTarget({ habit: found, date: todayKey(), prompt });
    },
    [habits],
  );

  useEffect(() => {
    if (!habits || !entries || deepLinkHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const checkinId = params.get('checkin');
    const promptParam = params.get('prompt') || undefined;
    if (!checkinId) {
      deepLinkHandledRef.current = true;
      return;
    }
    const found = habits.find((h) => h.id === checkinId);
    deepLinkHandledRef.current = true;
    const cleanUrl = `${window.location.pathname}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);
    if (found) {
      window.requestAnimationFrame(() => {
        setPopoverTarget({ habit: found, date: todayKey(), prompt: promptParam });
      });
    }
  }, [habits, entries]);

  useEffect(() => {
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; habitId?: string; prompt?: string } | null;
      if (msg?.type === 'OPEN_CHECKIN' && msg.habitId) {
        openCheckinByHabitId(msg.habitId, msg.prompt);
      }
    };
    const onCustomCheckin = (event: Event) => {
      const detail = (event as CustomEvent<{ habitId?: string; prompt?: string }>).detail;
      if (detail?.habitId) {
        openCheckinByHabitId(detail.habitId, detail.prompt);
      }
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);
    window.addEventListener('loom:open-checkin', onCustomCheckin);
    return () => {
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
      window.removeEventListener('loom:open-checkin', onCustomCheckin);
    };
  }, [openCheckinByHabitId]);

  // Local smart reminder scheduler (while app is open/resumed)
  useEffect(() => {
    if (!habits || habits.length === 0) return;

    const checkDue = () => {
      const now = new Date();
      const currentDateKey = todayKey(now);
      const fired = readFiredKeysForToday(currentDateKey);
      const due = evaluateDueReminders(habits, statsByHabitId, settings, now, fired);
      if (due.length === 0) return;

      const appBaseUrl = `${window.location.origin}${window.location.pathname}`;
      for (const item of due) {
        fired.add(item.fireKey);
        const body = item.progressNote
          ? `${item.prompt} (${item.progressNote})`
          : item.prompt;
        const targetUrl = item.habit
          ? buildCheckinUrl(appBaseUrl, item.habit.id, item.prompt)
          : appBaseUrl;
        void showLocalNotification({
          title: `Loom · ${item.title}`,
          body,
          tag: item.fireKey,
          habitId: item.habit?.id,
          prompt: item.prompt,
          url: targetUrl,
        });
      }
      writeFiredKeys(fired);
      setActiveReminders((prev) => {
        const existingKeys = new Set(prev.map((r) => r.fireKey));
        const fresh = due.filter((d) => !existingKeys.has(d.fireKey));
        return fresh.length > 0 ? [...fresh, ...prev].slice(0, 4) : prev;
      });
    };

    checkDue();
    const id = window.setInterval(checkDue, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkDue();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', checkDue);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', checkDue);
    };
  }, [habits, statsByHabitId, settings]);

  const pushSnapshotRef = useRef<{
    habits: Habit[] | undefined;
    statsByHabitId: Record<string, HabitStats>;
    settings: AppSettings;
  }>({ habits, statsByHabitId, settings });

  useEffect(() => {
    pushSnapshotRef.current = { habits, statsByHabitId, settings };
  }, [habits, statsByHabitId, settings]);

  // Automatically sync reminder schedule & today's completion state to optional Push Worker
  useEffect(() => {
    if (!habits || !settings.pushEnabled || !settings.pushServerUrl.trim()) return;
    const timer = window.setTimeout(() => {
      void syncPushSchedule(settings.pushServerUrl, habits, statsByHabitId, settings, {
        autoRecover: true,
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [habits, statsByHabitId, settings]);

  // Verify and silently heal Web Push subscription on startup, app resume, and network recovery
  const lastPushCheckRef = useRef<number>(0);
  const hasLoadedData = habits !== undefined && entries !== undefined;
  useEffect(() => {
    if (!hasLoadedData || !settings.pushEnabled || !settings.pushServerUrl.trim()) return;

    const runHealthCheck = () => {
      const nowMs = Date.now();
      if (nowMs - lastPushCheckRef.current < 30_000) return;
      lastPushCheckRef.current = nowMs;

      const snap = pushSnapshotRef.current;
      if (!snap.habits || !snap.settings.pushEnabled || !snap.settings.pushServerUrl.trim()) {
        return;
      }
      void verifyAndHealPushConnection(
        snap.settings.pushServerUrl,
        snap.habits,
        snap.statsByHabitId,
        snap.settings,
      );
    };

    runHealthCheck();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') runHealthCheck();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', runHealthCheck);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', runHealthCheck);
    };
  }, [hasLoadedData, settings.pushEnabled, settings.pushServerUrl]);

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
              title="Preferências, lembretes e backup"
              aria-label="Preferências, lembretes e backup"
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
            currentPeriod={currentPeriod}
            shortcutsDisabled={anyModalOpen}
            showDemoBanner={demoInfo.showBanner}
            hasPersonalHabits={demoInfo.hasPersonalHabits}
            activeReminders={activeReminders}
            onChangeViewMode={(mode) => void updateAppSettings({ viewMode: mode })}
            onQuickToggle={(habit, date) => {
              void toggleBooleanEntry(habit, date);
            }}
            onOpenPopover={(habit, date, prompt) =>
              setPopoverTarget({ habit, date, prompt })
            }
            onOpenDetail={(habitId) => setSelectedHabitId(habitId)}
            onMoveHabit={(habitId, dir, scopedIds) => {
              void moveHabitOrder(habitId, dir, scopedIds);
            }}
            onNewHabit={() => setFormState({ open: true })}
            onLoadDemo={() => {
              setDemoDismissedSession(false);
              void loadDemoData().then(() => notify('Hábitos de exemplo carregados.'));
            }}
            onClearAllDemo={() => {
              setDemoDismissedSession(false);
              setActiveReminders([]);
              void clearAllData().then(() => {
                setSelectedHabitId(null);
                notify('Tudo zerado — pronto para seus hábitos.');
              });
            }}
            onRemoveDemoOnly={() => {
              setDemoDismissedSession(false);
              setActiveReminders((prev) =>
                prev.filter((r) => !r.habit?.id.startsWith('demo-')),
              );
              void clearDemoHabitsOnly().then(() => {
                notify('Hábitos de exemplo removidos. Seus hábitos foram mantidos.');
              });
            }}
            onDismissDemoBanner={() => {
              setDemoDismissedSession(true);
              void updateAppSettings({ demoMode: false });
            }}
            onAnswerReminder={(item) => {
              setActiveReminders((prev) =>
                prev.filter((r) => r.fireKey !== item.fireKey),
              );
              if (item.habit) {
                setPopoverTarget({
                  habit: item.habit,
                  date: today,
                  prompt: item.prompt,
                });
              }
            }}
            onDismissReminder={(fireKey) => {
              setActiveReminders((prev) => prev.filter((r) => r.fireKey !== fireKey));
            }}
          />
        )}
      </main>

      {popoverTarget ? (
        <QuickActionPopover
          key={`${popoverTarget.habit.id}::${popoverTarget.date}::${popoverTarget.prompt ?? ''}`}
          habit={popoverTarget.habit}
          date={popoverTarget.date}
          entry={popoverEntry}
          prompt={popoverTarget.prompt}
          onSave={async (payload) => {
            await saveHabitEntry(popoverTarget.habit, popoverTarget.date, payload);
            setActiveReminders((prev) =>
              prev.filter((r) => r.habit?.id !== popoverTarget.habit.id),
            );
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
          statsByHabitId={statsByHabitId}
          onUpdateSettings={updateAppSettings}
          onImportBackup={importBackupData}
          onUnarchiveHabit={(habit) => setHabitArchived(habit.id, false)}
          onOpenHabit={(habitId) => setSelectedHabitId(habitId)}
          onLoadDemo={async () => {
            setDemoDismissedSession(false);
            await loadDemoData();
          }}
          onClearAll={async () => {
            setDemoDismissedSession(false);
            setActiveReminders([]);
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
