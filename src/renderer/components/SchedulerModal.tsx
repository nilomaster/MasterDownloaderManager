import React, { useState } from 'react';
import { EngineConfig, QueueCompleteAction } from '../../core/types';

interface SchedulerModalProps {
  config: EngineConfig;
  onClose: () => void;
  onSave: (partial: Partial<EngineConfig>) => Promise<void>;
}

export const SchedulerModal: React.FC<SchedulerModalProps> = ({ config, onClose, onSave }) => {
  const [schedEnabled, setSchedEnabled] = useState(config.schedule.enabled);
  const [startTime, setStartTime] = useState(config.schedule.startTime);
  const [stopEnabled, setStopEnabled] = useState(config.schedule.stopEnabled);
  const [stopTime, setStopTime] = useState(config.schedule.stopTime);
  const [onQueueCompleteAction, setOnQueueCompleteAction] = useState<QueueCompleteAction>(
    config.schedule.onQueueCompleteAction
  );

  const initialLimitEnabled = config.maxSpeedBytesPerSec > 0;
  const initialIsMb = config.maxSpeedBytesPerSec >= 1024 * 1024;
  const [autoBandwidth, setAutoBandwidth] = useState(config.autoBandwidth);
  const [limitEnabled, setLimitEnabled] = useState(initialLimitEnabled);
  const [limitUnit, setLimitUnit] = useState<'KB' | 'MB'>(initialIsMb ? 'MB' : 'KB');
  const [limitValue, setLimitValue] = useState<number>(() => {
    if (!initialLimitEnabled) return 2;
    return initialIsMb
      ? Number((config.maxSpeedBytesPerSec / (1024 * 1024)).toFixed(2))
      : Math.round(config.maxSpeedBytesPerSec / 1024);
  });

  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const multiplier = limitUnit === 'MB' ? 1024 * 1024 : 1024;
      const maxSpeedBytesPerSec =
        limitEnabled && limitValue > 0 ? Math.round(limitValue * multiplier) : 0;

      await onSave({
        maxSpeedBytesPerSec,
        autoBandwidth: limitEnabled ? false : autoBandwidth,
        schedule: {
          enabled: schedEnabled,
          startTime,
          stopEnabled,
          stopTime,
          onQueueCompleteAction,
        },
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-window wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-titlebar">
          <span>Agendador e Limite de Velocidade</span>
          <button type="button" className="modal-close-btn" onClick={onClose}>
            x
          </button>
        </div>

        <div className="modal-body">
          <div className="fieldset-box">
            <strong>Agendamento da Fila de Downloads</strong>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={schedEnabled}
                onChange={(e) => setSchedEnabled(e.target.checked)}
              />
              <span>Iniciar fila automaticamente as:</span>
              <input
                type="time"
                className="win-input"
                style={{ width: 110 }}
                disabled={!schedEnabled}
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={stopEnabled}
                disabled={!schedEnabled}
                onChange={(e) => setStopEnabled(e.target.checked)}
              />
              <span>Parar fila automaticamente as:</span>
              <input
                type="time"
                className="win-input"
                style={{ width: 110 }}
                disabled={!schedEnabled || !stopEnabled}
                value={stopTime}
                onChange={(e) => setStopTime(e.target.value)}
              />
            </label>
          </div>

          <div className="fieldset-box">
            <strong>Ao concluir todos os downloads da fila</strong>
            <div className="form-row">
              <label style={{ minWidth: 140 }}>Acao automatica:</label>
              <select
                className="win-input"
                value={onQueueCompleteAction}
                onChange={(e) => setOnQueueCompleteAction(e.target.value as QueueCompleteAction)}
              >
                <option value="none">Nenhuma</option>
                <option value="notify">Apenas notificar no Windows</option>
                <option value="sleep">Suspender computador</option>
                <option value="shutdown">Desligar computador (aviso de 30s)</option>
              </select>
            </div>
            <div>
              <button
                type="button"
                className="win-btn"
                onClick={() => void window.mdmApi.cancelShutdown()}
              >
                Cancelar desligamento pendente
              </button>
            </div>
          </div>

          <div className="fieldset-box">
            <strong>Limite de Velocidade Global</strong>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoBandwidth && !limitEnabled}
                disabled={limitEnabled}
                onChange={(e) => setAutoBandwidth(e.target.checked)}
              />
              <span>Ajuste automatico de banda (evita travar a internet do PC)</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={limitEnabled}
                onChange={(e) => setLimitEnabled(e.target.checked)}
              />
              <span>Limitar taxa maxima manual em:</span>
            </label>
            <div className="form-row">
              <input
                type="number"
                min={1}
                step="any"
                className="win-input"
                style={{ width: 110 }}
                disabled={!limitEnabled}
                value={limitValue}
                onChange={(e) => setLimitValue(Math.max(1, Number(e.target.value)))}
              />
              <select
                className="win-input"
                style={{ width: 90 }}
                disabled={!limitEnabled}
                value={limitUnit}
                onChange={(e) => setLimitUnit(e.target.value as 'KB' | 'MB')}
              >
                <option value="KB">KB/s</option>
                <option value="MB">MB/s</option>
              </select>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="win-btn primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Salvando...' : 'Aplicar'}
          </button>
          <button type="button" className="win-btn" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
};
