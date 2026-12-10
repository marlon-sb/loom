import {
  ArchiveRestore,
  Download,
  FileSpreadsheet,
  Monitor,
  Moon,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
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
import type { AppSettings, Habit, HabitEntry, ThemeMode } from '../domain/types';

interface SettingsModalProps {
  settings: AppSettings;
  habits: Habit[];
  entries: HabitEntry[];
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

  const archivedHabits = habits.filter((h) => h.archived);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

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
