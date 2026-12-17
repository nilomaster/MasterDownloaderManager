import React, { useState } from 'react';
import { DuplicatePolicy, EngineConfig } from '../../core/types';

interface OptionsModalProps {
  config: EngineConfig;
  onClose: () => void;
  onSave: (partial: Partial<EngineConfig>) => Promise<void>;
}

type TabKey = 'geral' | 'tipos' | 'salvar' | 'downloads' | 'conexao';

export const OptionsModal: React.FC<OptionsModalProps> = ({ config, onClose, onSave }) => {
  const [tab, setTab] = useState<TabKey>('geral');
  const [defaultDownloadDir, setDefaultDownloadDir] = useState(config.defaultDownloadDir);
  const [tempDir, setTempDir] = useState(config.tempDir);
  const [defaultConnections, setDefaultConnections] = useState(config.defaultConnections);
  const [maxConcurrentDownloads, setMaxConcurrentDownloads] = useState(config.maxConcurrentDownloads);
  const [userAgent, setUserAgent] = useState(config.userAgent);
  const [duplicatePolicy, setDuplicatePolicy] = useState<DuplicatePolicy>(config.duplicatePolicy);
  const [maxRetries, setMaxRetries] = useState(config.maxRetries);
  const [monitorClipboard, setMonitorClipboard] = useState(config.monitorClipboard);
  const [minimizeToTray, setMinimizeToTray] = useState(config.minimizeToTray);
  const [enableBrowserIntegration, setEnableBrowserIntegration] = useState(
    config.enableBrowserIntegration
  );
  const [saving, setSaving] = useState(false);

  const pickFolder = async (current: string, setter: (v: string) => void) => {
    const selected = await window.mdmApi.selectFolder(current);
    if (selected) {
      setter(selected);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        defaultDownloadDir,
        tempDir,
        defaultConnections,
        maxConcurrentDownloads,
        userAgent,
        duplicatePolicy,
        maxRetries,
        monitorClipboard,
        minimizeToTray,
        enableBrowserIntegration,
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
          <span>Configuracao do Master Download Manager</span>
          <button type="button" className="modal-close-btn" onClick={onClose}>
            x
          </button>
        </div>

        <div className="modal-body">
          <div className="tabs-bar">
            <button
              type="button"
              className={`tab-btn ${tab === 'geral' ? 'active' : ''}`}
              onClick={() => setTab('geral')}
            >
              Geral
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'tipos' ? 'active' : ''}`}
              onClick={() => setTab('tipos')}
            >
              Tipos de arquivos
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'salvar' ? 'active' : ''}`}
              onClick={() => setTab('salvar')}
            >
              Salvar
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'downloads' ? 'active' : ''}`}
              onClick={() => setTab('downloads')}
            >
              Downloads
            </button>
            <button
              type="button"
              className={`tab-btn ${tab === 'conexao' ? 'active' : ''}`}
              onClick={() => setTab('conexao')}
            >
              Conexao
            </button>
          </div>

          {tab === 'geral' && (
            <div className="fieldset-box">
              <strong>Comportamento do aplicativo</strong>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={monitorClipboard}
                  onChange={(e) => setMonitorClipboard(e.target.checked)}
                />
                <span>Capturar URLs de download da area de transferencia (Clipboard)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={minimizeToTray}
                  onChange={(e) => setMinimizeToTray(e.target.checked)}
                />
                <span>Minimizar para a bandeja do sistema ao fechar a janela</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={enableBrowserIntegration}
                  onChange={(e) => setEnableBrowserIntegration(e.target.checked)}
                />
                <span>
                  Integracao com navegador (porta {config.browserBridgePort})
                </span>
              </label>
              <div className="form-row">
                <label style={{ minWidth: 160 }}>Downloads simultaneos na fila</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  className="win-input"
                  style={{ width: 80 }}
                  value={maxConcurrentDownloads}
                  onChange={(e) => setMaxConcurrentDownloads(Math.max(1, Number(e.target.value)))}
                />
              </div>
            </div>
          )}

          {tab === 'tipos' && (
            <div className="fieldset-box">
              <strong>Extensoes organizadas por categoria</strong>
              {config.categories
                .filter((c) => c.id !== 'general')
                .map((cat) => (
                  <div key={cat.id} className="form-row" style={{ alignItems: 'flex-start' }}>
                    <label style={{ minWidth: 100, fontWeight: 600 }}>{cat.name}</label>
                    <input
                      type="text"
                      className="win-input"
                      readOnly
                      value={cat.extensions.join(' ').toUpperCase()}
                    />
                  </div>
                ))}
            </div>
          )}

          {tab === 'salvar' && (
            <div className="fieldset-box">
              <strong>Pastas padrao e temporaria</strong>
              <div className="form-row">
                <label style={{ minWidth: 120 }}>Pasta de downloads</label>
                <input
                  type="text"
                  className="win-input"
                  value={defaultDownloadDir}
                  onChange={(e) => setDefaultDownloadDir(e.target.value)}
                />
                <button
                  type="button"
                  className="win-btn"
                  onClick={() => pickFolder(defaultDownloadDir, setDefaultDownloadDir)}
                >
                  Procurar...
                </button>
              </div>
              <div className="form-row">
                <label style={{ minWidth: 120 }}>Pasta temporaria</label>
                <input
                  type="text"
                  className="win-input"
                  value={tempDir}
                  onChange={(e) => setTempDir(e.target.value)}
                />
                <button
                  type="button"
                  className="win-btn"
                  onClick={() => pickFolder(tempDir, setTempDir)}
                >
                  Procurar...
                </button>
              </div>
            </div>
          )}

          {tab === 'downloads' && (
            <div className="fieldset-box">
              <strong>Configuracao padrao para downloads</strong>
              <div className="form-row">
                <label style={{ minWidth: 160 }}>Se arquivo ja existir:</label>
                <select
                  className="win-input"
                  value={duplicatePolicy}
                  onChange={(e) => setDuplicatePolicy(e.target.value as DuplicatePolicy)}
                >
                  <option value="rename">Renomear automaticamente (nome (1).ext)</option>
                  <option value="overwrite">Sobrescrever arquivo existente</option>
                  <option value="skip">Nao sobrescrever (marcar erro)</option>
                </select>
              </div>
              <div className="form-row">
                <label style={{ minWidth: 160 }}>User-Agent:</label>
                <input
                  type="text"
                  className="win-input"
                  value={userAgent}
                  onChange={(e) => setUserAgent(e.target.value)}
                />
              </div>
            </div>
          )}

          {tab === 'conexao' && (
            <div className="fieldset-box">
              <strong>Conexao e segmentacao</strong>
              <div className="form-row">
                <label style={{ minWidth: 170 }}>Conexoes maximas por arquivo</label>
                <select
                  className="win-input"
                  style={{ width: 90 }}
                  value={defaultConnections}
                  onChange={(e) => setDefaultConnections(Number(e.target.value))}
                >
                  {[1, 2, 4, 8, 16].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-row">
                <label style={{ minWidth: 170 }}>Tentativas em erro de rede</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  className="win-input"
                  style={{ width: 90 }}
                  value={maxRetries}
                  onChange={(e) => setMaxRetries(Math.max(0, Number(e.target.value)))}
                />
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="win-btn primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Salvando...' : 'OK'}
          </button>
          <button type="button" className="win-btn" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
};
