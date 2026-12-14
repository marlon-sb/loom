import {
  ArchiveRestore,
  Bell,
  BellRing,
  CalendarPlus,
  Cloud,
  Download,
  FileSpreadsheet,
  Monitor,
  Moon,
  Send,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  exportHistoryCsv,
  parseBackupJson,
  serializeBackupJson,
  triggerFileDownload,
  type ParsedBackupResult,
} from '../domain/backup';
import { habitColorVar } from '../domain/colors';
import { todayKey } from '../domain/dates';
import { exportRemindersIcs } from '../domain/ics';
import {
  checkPushHealth,
  getNotificationPermission,
  isPushSupported,
  normalizeWorkerUrl,
  requestNotificationPermission,
  sendTestPushWorker,
  showLocalNotification,
  subscribePushWorker,
  syncPushSchedule,
  unsubscribePushWorker,
  verifyAndHealPushConnection,
  type BrowserNotificationPermission,
  type PushHealthReport,
} from '../domain/pushClient';
import { isValidTimeHHMM } from '../domain/reminders';
import type {
  AppSettings,
  Habit,
  HabitEntry,
  HabitStats,
  ThemeMode,
} from '../domain/types';

function formatPushTimestamp(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return `hoje às ${hh}:${mm}`;
  const dd = String(date.getDate()).padStart(2, '0');
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mo} às ${hh}:${mm}`;
}

interface SettingsModalProps {
  settings: AppSettings;
  habits: Habit[];
  entries: HabitEntry[];
  statsByHabitId: Record<string, HabitStats>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onImportBackup: (parsed: ParsedBackupResult, mode: 'merge' | 'replace') => Promise<void>;
  onUnarchiveHabit: (habit: Habit) => Promise<void>;
  onOpenHabit: (habitId: string) => void;
  onLoadDemo: () => Promise<void>;
  onClearAll: () => Promise<void>;
  onNotify: (message: string) => void;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  habits,
  entries,
  statsByHabitId,
  onUpdateSettings,
  onImportBackup,
  onUnarchiveHabit,
  onOpenHabit,
  onLoadDemo,
  onClearAll,
  onNotify,
  onClose,
}: SettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingBackup, setPendingBackup] = useState<ParsedBackupResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  // Reminder / Push state
  const [notifPermission, setNotifPermission] = useState<BrowserNotificationPermission>(
    () => getNotificationPermission(),
  );
  const [dailyMessageDraft, setDailyMessageDraft] = useState(
    settings.dailyReminderMessage,
  );
  const [workerUrlDraft, setWorkerUrlDraft] = useState(settings.pushServerUrl);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [pushHealth, setPushHealth] = useState<PushHealthReport | null>(null);
  const [pushChecking, setPushChecking] = useState(false);
  const [showPushSetup, setShowPushSetup] = useState(
    Boolean(settings.pushEnabled || settings.pushServerUrl),
  );

  const archivedHabits = habits.filter((h) => h.archived);

  const totalConfiguredReminders = useMemo(() => {
    let count = 0;
    for (const h of habits) {
      if (h.archived || !h.reminders) continue;
      count += h.reminders.filter((r) => r.enabled && isValidTimeHHMM(r.time)).length;
    }
    if (settings.dailyReminderEnabled && isValidTimeHHMM(settings.dailyReminderTime)) {
      count += 1;
    }
    return count;
  }, [habits, settings.dailyReminderEnabled, settings.dailyReminderTime]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const pushCheckInputsRef = useRef({ habits, statsByHabitId, settings, onNotify });
  useEffect(() => {
    pushCheckInputsRef.current = { habits, statsByHabitId, settings, onNotify };
  }, [habits, statsByHabitId, settings, onNotify]);

  // Verify live browser subscription + Worker status whenever Push is enabled
  useEffect(() => {
    if (!settings.pushEnabled || !settings.pushServerUrl.trim()) return;
    let cancelled = false;

    const inspect = async () => {
      setPushChecking(true);
      try {
        const snap = pushCheckInputsRef.current;
        const result = await verifyAndHealPushConnection(
          settings.pushServerUrl,
          snap.habits,
          snap.statsByHabitId,
          snap.settings,
        );
        if (cancelled) return;
        setPushHealth(result.health);
        setNotifPermission(result.health.permission);
        if (result.healed) {
          snap.onNotify('Conexão Web Push restaurada automaticamente.');
        }
      } finally {
        if (!cancelled) setPushChecking(false);
      }
    };

    void inspect();
    return () => {
      cancelled = true;
    };
  }, [settings.pushEnabled, settings.pushServerUrl]);

  const pushStatusSummary = useMemo(() => {
    if (!settings.pushEnabled) return null;
    if (pushChecking && !pushHealth) {
      return {
        tone: 'warn' as const,
        label: 'Verificando conexão neste aparelho...',
      };
    }
    if (!pushHealth) return null;
    if (pushHealth.permission !== 'granted') {
      return {
        tone: 'error' as const,
        label: 'Permissão de notificação desativada neste navegador',
      };
    }
    if (!pushHealth.localSubscribed) {
      return {
        tone: 'error' as const,
        label: 'Inscrição push desconectada — toque em Reconectar',
      };
    }
    if (pushHealth.subscriptionGone) {
      return {
        tone: 'error' as const,
        label: 'Inscrição expirada no servidor — toque em Reconectar',
      };
    }
    if (pushHealth.workerVersion !== null && pushHealth.workerActive === false) {
      return {
        tone: 'warn' as const,
        label: 'Aguardando sincronização com o Worker',
      };
    }
    if (pushHealth.workerReachable && pushHealth.workerVersion === null) {
      return {
        tone: 'warn' as const,
        label: 'Conectado · Atualização disponível para o Worker',
      };
    }
    if (!pushHealth.workerReachable) {
      return {
        tone: 'warn' as const,
        label: 'Inscrito neste aparelho · Worker inacessível agora',
      };
    }
    return {
      tone: 'ok' as const,
      label: 'Conectado e protegido neste aparelho',
    };
  }, [settings.pushEnabled, pushChecking, pushHealth]);

  const handleRequestNotifications = async () => {
    const result = await requestNotificationPermission();
    setNotifPermission(result);
    if (result === 'granted') {
      onNotify('Notificações ativadas neste dispositivo.');
    } else if (result === 'denied') {
      onNotify('Notificações bloqueadas nas permissões do navegador.');
    }
  };

  const handleTestLocalNotification = async () => {
    let perm = notifPermission;
    if (perm === 'default') {
      perm = await requestNotificationPermission();
      setNotifPermission(perm);
    }
    if (perm !== 'granted') {
      onNotify('Conceda permissão de notificação no navegador para testar.');
      return;
    }
    const appUrl = `${window.location.origin}${window.location.pathname}`;
    const ok = await showLocalNotification({
      title: 'Loom · Teste de lembrete',
      body: 'É assim que seus lembretes de hábitos aparecerão no dispositivo.',
      tag: 'loom-local-test',
      url: appUrl,
    });
    onNotify(
      ok
        ? 'Notificação de teste enviada.'
        : 'Não foi possível exibir a notificação neste ambiente.',
    );
  };

  const handleExportIcs = () => {
    const appUrl = `${window.location.origin}${window.location.pathname}`;
    const { content, eventCount } = exportRemindersIcs(habits, settings, appUrl);
    if (eventCount === 0) {
      onNotify(
        'Nenhum lembrete ativo ainda. Adicione horários em um hábito ou ative o lembrete diário.',
      );
      return;
    }
    triggerFileDownload(
      content,
      `loom-lembretes-${todayKey()}.ics`,
      'text/calendar;charset=utf-8',
    );
    onNotify(
      `${eventCount} lembrete(s) exportado(s) (.ics) — importe no Google Agenda ou Calendário.`,
    );
  };

  const handleEnablePush = async () => {
    setPushError(null);
    setPushBusy(true);
    try {
      const cleanUrl = normalizeWorkerUrl(workerUrlDraft);
      const subResult = await subscribePushWorker(cleanUrl, {
        forceRefresh: settings.pushEnabled,
      });
      const nextSettings: AppSettings = {
        ...settings,
        pushEnabled: true,
        pushServerUrl: cleanUrl,
      };
      await onUpdateSettings({ pushEnabled: true, pushServerUrl: cleanUrl });
      const syncResult = await syncPushSchedule(
        cleanUrl,
        habits,
        statsByHabitId,
        nextSettings,
        { force: true, previousEndpoint: subResult.previousEndpoint },
      );
      setNotifPermission(getNotificationPermission());
      setPushHealth(await checkPushHealth(cleanUrl));
      onNotify(
        syncResult.ok
          ? settings.pushEnabled
            ? 'Web Push reconectado e horários sincronizados.'
            : 'Web Push ativado e horários sincronizados.'
          : 'Web Push inscrito, mas a sincronização inicial falhou.',
      );
    } catch (err) {
      setPushError(
        err instanceof Error ? err.message : 'Não foi possível ativar o Web Push.',
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushError(null);
    try {
      await unsubscribePushWorker(settings.pushServerUrl);
      await onUpdateSettings({ pushEnabled: false });
      setPushHealth(null);
      onNotify('Web Push em segundo plano desativado.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    setPushBusy(true);
    setPushError(null);
    try {
      const targetUrl = settings.pushServerUrl || workerUrlDraft;
      const result = await sendTestPushWorker(targetUrl, {
        habits,
        statsByHabitId,
        settings,
      });
      setPushHealth(await checkPushHealth(targetUrl));
      onNotify(
        result.recovered
          ? 'Inscrição renovada automaticamente e push de teste enviado!'
          : 'Push de teste disparado pelo Worker.',
      );
    } catch (err) {
      setPushError(
        err instanceof Error ? err.message : 'Falha ao enviar push de teste.',
      );
      const targetUrl = settings.pushServerUrl || workerUrlDraft;
      if (targetUrl.trim()) {
        setPushHealth(await checkPushHealth(targetUrl));
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleExportJson = () => {
    const content = serializeBackupJson(habits, entries, settings);
    triggerFileDownload(
      content,
      `loom-backup-${todayKey()}.json`,
      'application/json;charset=utf-8',
    );
    onNotify('Backup JSON exportado.');
  };

  const handleExportCsv = () => {
    if (entries.length === 0) {
      onNotify('Ainda não há registros para exportar.');
      return;
    }
    const content = exportHistoryCsv(habits, entries);
    triggerFileDownload(
      content,
      `loom-historico-${todayKey()}.csv`,
      'text/csv;charset=utf-8',
    );
    onNotify('Histórico CSV exportado.');
  };

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBackupJson(text);
      setImportError(null);
      setPendingBackup(parsed);
    } catch (err) {
      setPendingBackup(null);
      setImportError(
        err instanceof Error ? err.message : 'Não foi possível ler o arquivo de backup.',
      );
    }
  };

  const applyImport = async (mode: 'merge' | 'replace') => {
    if (!pendingBackup) return;
    await onImportBackup(pendingBackup, mode);
    setPendingBackup(null);
    onNotify(
      mode === 'replace'
        ? 'Backup restaurado com sucesso.'
        : 'Dados mesclados com sucesso.',
    );
  };

  const themes: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
    { value: 'system', label: 'Sistema', icon: Monitor },
    { value: 'light', label: 'Claro', icon: Sun },
    { value: 'dark', label: 'Escuro', icon: Moon },
  ];

  return (
    <div
      className="modal-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-sheet">
        <div className="modal-header">
          <h2 id="settings-modal-title" className="modal-title">
            Preferências e Dados
          </h2>
          <button
            id="btn-close-settings"
            type="button"
            className="icon-btn"
            aria-label="Fechar"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {/* Aparência */}
          <div className="settings-section">
            <span className="settings-section-title">Aparência</span>
            <div className="segmented-control" style={{ width: '100%' }}>
              {themes.map((t) => {
                const Icon = t.icon;
                const active = settings.theme === t.value;
                return (
                  <button
                    key={t.value}
                    id={`btn-theme-${t.value}`}
                    type="button"
                    className={`segmented-btn${active ? ' is-active' : ''}`}
                    style={{ flex: 1, justifyContent: 'center', height: 34 }}
                    onClick={() => onUpdateSettings({ theme: t.value })}
                  >
                    <Icon size={15} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lembretes e Notificações */}
          <div className="settings-section">
            <span className="settings-section-title">Lembretes e Notificações</span>

            <div className="setting-row">
              <div className="setting-row-copy">
                <span className="setting-row-title">Silenciamento inteligente</span>
                <span className="setting-row-desc">
                  Pula próximos lembretes do dia ao concluir a meta (água parcial continua
                  lembrando até atingir a meta)
                </span>
              </div>
              <button
                id="toggle-smart-silence"
                type="button"
                role="switch"
                aria-checked={settings.smartSilenceCompleted}
                className={`toggle-switch${settings.smartSilenceCompleted ? ' is-on' : ''}`}
                onClick={() =>
                  onUpdateSettings({
                    smartSilenceCompleted: !settings.smartSilenceCompleted,
                  })
                }
              >
                <span className="toggle-switch-knob" />
              </button>
            </div>

            <div className="setting-row-stacked">
              <div className="setting-row-inline">
                <div className="setting-row-copy">
                  <span className="setting-row-title">Lembrete diário (revisão geral)</span>
                  <span className="setting-row-desc">
                    Pergunta no fim do dia pelos hábitos que ainda faltam
                  </span>
                </div>
                <button
                  id="toggle-daily-reminder"
                  type="button"
                  role="switch"
                  aria-checked={settings.dailyReminderEnabled}
                  className={`toggle-switch${settings.dailyReminderEnabled ? ' is-on' : ''}`}
                  onClick={() =>
                    onUpdateSettings({
                      dailyReminderEnabled: !settings.dailyReminderEnabled,
                    })
                  }
                >
                  <span className="toggle-switch-knob" />
                </button>
              </div>

              {settings.dailyReminderEnabled ? (
                <div className="daily-reminder-fields">
                  <input
                    id="input-daily-reminder-time"
                    type="time"
                    className="time-input tabular"
                    aria-label="Horário do lembrete diário"
                    value={settings.dailyReminderTime}
                    onChange={(e) => {
                      if (isValidTimeHHMM(e.target.value)) {
                        void onUpdateSettings({ dailyReminderTime: e.target.value });
                      }
                    }}
                  />
                  <input
                    id="input-daily-reminder-msg"
                    type="text"
                    className="text-input"
                    style={{ flex: 1, fontSize: '0.84rem', padding: '7px 10px' }}
                    value={dailyMessageDraft}
                    onChange={(e) => setDailyMessageDraft(e.target.value)}
                    onBlur={() =>
                      void onUpdateSettings({
                        dailyReminderMessage:
                          dailyMessageDraft.trim() || 'Hora de revisar seus hábitos de hoje.',
                      })
                    }
                    placeholder="Mensagem do lembrete diário"
                  />
                </div>
              ) : null}
            </div>

            <div className="backup-actions-grid">
              {notifPermission !== 'granted' ? (
                <button
                  id="btn-enable-notifications"
                  type="button"
                  className="secondary-btn"
                  disabled={notifPermission === 'unsupported'}
                  onClick={handleRequestNotifications}
                >
                  <Bell size={15} />
                  <span>
                    {notifPermission === 'denied'
                      ? 'Bloqueadas no navegador'
                      : notifPermission === 'unsupported'
                        ? 'Sem suporte'
                        : 'Ativar notificações'}
                  </span>
                </button>
              ) : (
                <button
                  id="btn-test-local-notif"
                  type="button"
                  className="secondary-btn"
                  onClick={handleTestLocalNotification}
                >
                  <BellRing size={15} />
                  <span>Testar notificação</span>
                </button>
              )}

              <button
                id="btn-export-ics"
                type="button"
                className="secondary-btn"
                onClick={handleExportIcs}
              >
                <CalendarPlus size={15} />
                <span>
                  Calendário .ics{totalConfiguredReminders > 0 ? ` (${totalConfiguredReminders})` : ''}
                </span>
              </button>
            </div>

            <p className="setting-row-desc">
              Configure vários horários dentro de cada hábito (em <strong>Editar</strong>).
              O arquivo <strong>.ics</strong> cria alarmes recorrentes no Google Agenda /
              Calendário do celular com link direto para responder no Loom.
            </p>

            {/* Optional Cloudflare Worker Web Push */}
            <div className="push-worker-box">
              <button
                id="btn-toggle-push-setup"
                type="button"
                className="push-worker-toggle"
                onClick={() => setShowPushSetup((v) => !v)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Cloud size={15} />
                  <span>
                    Web Push em segundo plano{' '}
                    {settings.pushEnabled
                      ? pushStatusSummary?.tone === 'error'
                        ? '· Atenção'
                        : '· Ativo'
                      : '(Cloudflare Worker)'}
                  </span>
                </span>
                <span className="field-label-hint">
                  {showPushSetup ? 'Ocultar' : 'Configurar'}
                </span>
              </button>

              {showPushSetup ? (
                <div className="push-worker-body">
                  <p className="setting-row-desc">
                    Para receber notificações nativas mesmo com o app fechado e a tela
                    bloqueada, publique o mini Worker gratuito da pasta <code>worker/</code>{' '}
                    do repositório e cole a URL abaixo.
                  </p>

                  {pushStatusSummary ? (
                    <div
                      id="push-live-status"
                      className={`push-status-card is-${pushStatusSummary.tone}`}
                      role="status"
                    >
                      <div className="push-status-headline">
                        <span className="push-status-dot" aria-hidden="true" />
                        <span>{pushStatusSummary.label}</span>
                      </div>

                      {pushHealth ? (
                        <div className="push-status-meta">
                          {formatPushTimestamp(pushHealth.updatedAt) ? (
                            <span>
                              Sincronizado: {formatPushTimestamp(pushHealth.updatedAt)}
                            </span>
                          ) : null}
                          {formatPushTimestamp(pushHealth.lastSentAt) ? (
                            <span>
                              Último envio: {formatPushTimestamp(pushHealth.lastSentAt)}
                            </span>
                          ) : null}
                          {pushHealth.storagePersisted ? (
                            <span>Armazenamento protegido</span>
                          ) : null}
                        </div>
                      ) : null}

                      {pushHealth?.workerReachable && pushHealth.workerVersion === null ? (
                        <p className="push-status-note">
                          Atualize a pasta <code>worker/</code> no Cloudflare (
                          <code>git pull</code> e <code>npm run deploy</code>) para ativar a
                          reconexão automática em segundo plano e alertas com prioridade alta.
                        </p>
                      ) : null}

                      {pushHealth?.lastError &&
                      (!pushHealth.lastSentAt ||
                        (pushHealth.lastErrorAt &&
                          pushHealth.lastErrorAt >= pushHealth.lastSentAt)) ? (
                        <p className="push-status-error">
                          Último aviso do Worker: {pushHealth.lastError}
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  <input
                    id="input-push-worker-url"
                    type="url"
                    className="text-input"
                    placeholder="https://loom-push.seu-subdominio.workers.dev"
                    value={workerUrlDraft}
                    onChange={(e) => {
                      setWorkerUrlDraft(e.target.value);
                      setPushError(null);
                    }}
                  />
                  {pushError ? (
                    <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.8rem' }}>
                      {pushError}
                    </p>
                  ) : null}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      id="btn-activate-web-push"
                      type="button"
                      className="primary-btn"
                      style={{ height: 32, fontSize: '0.8rem' }}
                      disabled={pushBusy || !workerUrlDraft.trim() || !isPushSupported()}
                      onClick={handleEnablePush}
                    >
                      <BellRing size={14} />
                      <span>
                        {settings.pushEnabled ? 'Reconectar e sincronizar' : 'Ativar Web Push'}
                      </span>
                    </button>

                    {settings.pushEnabled ? (
                      <>
                        <button
                          id="btn-test-web-push"
                          type="button"
                          className="secondary-btn"
                          style={{ height: 32, fontSize: '0.8rem' }}
                          disabled={pushBusy}
                          onClick={handleTestPush}
                        >
                          <Send size={13} />
                          <span>Testar push</span>
                        </button>
                        <button
                          id="btn-disable-web-push"
                          type="button"
                          className="danger-btn"
                          style={{ height: 32, fontSize: '0.8rem' }}
                          disabled={pushBusy}
                          onClick={handleDisablePush}
                        >
                          <span>Desativar</span>
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {/* Comportamento */}
          <div className="settings-section">
            <span className="settings-section-title">Grade e Interação</span>

            <div className="setting-row">
              <div className="setting-row-copy">
                <span className="setting-row-title">Hoje na coluna da direita</span>
                <span className="setting-row-desc">
                  Ordem cronológica natural, mais próxima do polegar no celular
                </span>
              </div>
              <button
                id="toggle-today-right"
                type="button"
                role="switch"
                aria-checked={settings.todayOnRight}
                className={`toggle-switch${settings.todayOnRight ? ' is-on' : ''}`}
                onClick={() =>
                  onUpdateSettings({ todayOnRight: !settings.todayOnRight })
                }
              >
                <span className="toggle-switch-knob" />
              </button>
            </div>

            <div className="setting-row">
              <div className="setting-row-copy">
                <span className="setting-row-title">Proteger contra cliques acidentais</span>
                <span className="setting-row-desc">
                  Em hábitos Sim/Não, 1 toque abre opções e toque longo marca direto
                </span>
              </div>
              <button
                id="toggle-long-press"
                type="button"
                role="switch"
                aria-checked={settings.requireLongPressForBoolean}
                className={`toggle-switch${
                  settings.requireLongPressForBoolean ? ' is-on' : ''
                }`}
                onClick={() =>
                  onUpdateSettings({
                    requireLongPressForBoolean: !settings.requireLongPressForBoolean,
                  })
                }
              >
                <span className="toggle-switch-knob" />
              </button>
            </div>

            <div className="setting-row">
              <div className="setting-row-copy">
                <span className="setting-row-title">Início da semana</span>
                <span className="setting-row-desc">
                  Usado no calendário e em metas semanais
                </span>
              </div>
              <div className="segmented-control">
                <button
                  type="button"
                  className={`segmented-btn${settings.weekStartsOn === 1 ? ' is-active' : ''}`}
                  onClick={() => onUpdateSettings({ weekStartsOn: 1 })}
                >
                  Seg
                </button>
                <button
                  type="button"
                  className={`segmented-btn${settings.weekStartsOn === 0 ? ' is-active' : ''}`}
                  onClick={() => onUpdateSettings({ weekStartsOn: 0 })}
                >
                  Dom
                </button>
              </div>
            </div>
          </div>

          {/* Backup e Portabilidade */}
          <div className="settings-section">
            <span className="settings-section-title">Backup Local (100% Offline)</span>
            <p className="setting-row-desc">
              Seus dados ficam armazenados apenas neste dispositivo (IndexedDB). Exporte um
              backup JSON periodicamente para manter uma cópia segura.
            </p>

            <div className="backup-actions-grid">
              <button
                id="btn-export-json"
                type="button"
                className="secondary-btn"
                onClick={handleExportJson}
              >
                <Download size={15} />
                <span>Exportar JSON</span>
              </button>
              <button
                id="btn-export-csv"
                type="button"
                className="secondary-btn"
                onClick={handleExportCsv}
              >
                <FileSpreadsheet size={15} />
                <span>Exportar CSV</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={handleFileSelected}
            />
            <button
              id="btn-import-json"
              type="button"
              className="secondary-btn"
              style={{ width: '100%' }}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={15} />
              <span>Importar backup (.json)</span>
            </button>

            {importError ? (
              <p style={{ color: 'var(--danger)', fontSize: '0.82rem' }}>{importError}</p>
            ) : null}

            {pendingBackup ? (
              <div className="import-preview-box">
                <div>
                  <strong>Arquivo pronto para importar:</strong>{' '}
                  <span className="tabular">
                    {pendingBackup.habits.length} hábito(s) e {pendingBackup.entries.length}{' '}
                    registro(s).
                  </span>
                </div>
                <div className="import-preview-actions">
                  <button
                    id="btn-import-merge"
                    type="button"
                    className="primary-btn"
                    onClick={() => applyImport('merge')}
                  >
                    Mesclar dados
                  </button>
                  <button
                    id="btn-import-replace"
                    type="button"
                    className="danger-btn"
                    onClick={() => applyImport('replace')}
                  >
                    Substituir tudo
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => setPendingBackup(null)}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Arquivados */}
          {archivedHabits.length > 0 ? (
            <div className="settings-section">
              <span className="settings-section-title">
                Hábitos arquivados ({archivedHabits.length})
              </span>
              {archivedHabits.map((h) => (
                <div key={h.id} className="archived-item">
                  <button
                    type="button"
                    className="archived-item-left"
                    onClick={() => {
                      onClose();
                      onOpenHabit(h.id);
                    }}
                  >
                    <span
                      className="popover-color-dot"
                      style={{ backgroundColor: habitColorVar(h.color) }}
                    />
                    <span className="archived-item-name">{h.name}</span>
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    style={{ height: 30, padding: '0 10px', fontSize: '0.78rem' }}
                    onClick={async () => {
                      await onUnarchiveHabit(h);
                      onNotify(`"${h.name}" reativado.`);
                    }}
                  >
                    <ArchiveRestore size={14} />
                    <span>Reativar</span>
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {/* Dados de Exemplo / Zerar */}
          <div className="settings-section">
            <span className="settings-section-title">Manutenção</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                id="btn-load-demo-settings"
                type="button"
                className="secondary-btn"
                onClick={async () => {
                  await onLoadDemo();
                  onNotify('Hábitos de exemplo carregados.');
                  onClose();
                }}
              >
                <Sparkles size={15} />
                <span>Carregar dados de exemplo</span>
              </button>

              {!confirmClear ? (
                <button
                  id="btn-clear-all-arm"
                  type="button"
                  className="danger-btn"
                  onClick={() => setConfirmClear(true)}
                >
                  <Trash2 size={15} />
                  <span>Apagar tudo</span>
                </button>
              ) : (
                <>
                  <button
                    id="btn-clear-all-confirm"
                    type="button"
                    className="danger-btn"
                    onClick={async () => {
                      await onClearAll();
                      setConfirmClear(false);
                      onNotify('Todos os dados locais foram removidos.');
                      onClose();
                    }}
                  >
                    <Trash2 size={15} />
                    <span>Confirmar: apagar tudo</span>
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => setConfirmClear(false)}
                  >
                    Cancelar
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
