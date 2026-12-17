import React, { useEffect, useState } from 'react';
import { BrowserId, DetectedBrowser, EngineConfig } from '../../core/types';

interface BrowsersModalProps {
  config: EngineConfig;
  onClose: () => void;
  onSave: (partial: Partial<EngineConfig>) => Promise<void>;
}

const BROWSER_NOTES: Record<BrowserId, string[]> = {
  chrome: [
    'Envia links de download do Chrome direto para o Master Download Manager.',
    'Compativel com navegadores baseados em Chromium.',
  ],
  edge: [
    'Envia links de download do Microsoft Edge para o aplicativo.',
    'Suporta menu de contexto com botao direito em qualquer link.',
  ],
  firefox: [
    'Envia links de download do Mozilla Firefox para o aplicativo.',
    'Use "Carregar extensao temporaria" em about:debugging e selecione manifest.json.',
  ],
  opera: [
    'Envia links de download do Opera para o aplicativo.',
    'Ative o Modo do desenvolvedor e carregue a pasta copiada.',
  ],
  'opera-gx': [
    'Envia links de download do Opera GX para o aplicativo.',
    'Ative o Modo do desenvolvedor e carregue a pasta copiada.',
  ],
  brave: [
    'Envia links de download do Brave para o aplicativo.',
    'Ative o Modo do desenvolvedor e carregue a pasta copiada.',
  ],
};

const BROWSER_BADGE_COLORS: Record<BrowserId, string> = {
  chrome: '#ea4335',
  edge: '#0078d7',
  firefox: '#ff7139',
  opera: '#ff1b2d',
  'opera-gx': '#fa1e4e',
  brave: '#fb542b',
};

export const BrowsersModal: React.FC<BrowsersModalProps> = ({ config, onClose, onSave }) => {
  const [browsers, setBrowsers] = useState<DetectedBrowser[]>([]);
  const [enabledBrowsers, setEnabledBrowsers] = useState<Record<BrowserId, boolean>>(
    config.enabledBrowsers
  );
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    void window.mdmApi
      .detectBrowsers()
      .then((list) => setBrowsers(list))
      .catch(() => undefined);
  }, []);

  const handleToggle = async (id: BrowserId) => {
    const updated = { ...enabledBrowsers, [id]: !enabledBrowsers[id] };
    setEnabledBrowsers(updated);
    await onSave({ enabledBrowsers: updated });
  };

  const handleActivate = async (browser: DetectedBrowser) => {
    const res = await window.mdmApi.openBrowserExtensionSetup(browser.id);
    if (res.launched) {
      const hint =
        browser.id === 'firefox'
          ? 'Clique em "Carregar extensao temporaria..." e selecione manifest.json na pasta copiada.'
          : 'Ative o "Modo do desenvolvedor", clique em "Carregar sem compactacao / Carregar expandida" e cole (Ctrl+V) o caminho copiado.';
      setFeedback(`${browser.name} aberto! Caminho copiado: ${res.extensionDir}. ${hint}`);
    } else {
      setFeedback(
        `Nao foi possivel abrir ${browser.name}. Caminho copiado: ${res.extensionDir}`
      );
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-window wide"
        style={{ width: 600, maxHeight: '86vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-titlebar">
          <span>Navegadores (Extensoes)</span>
          <button type="button" className="modal-close-btn" onClick={onClose}>
            x
          </button>
        </div>

        <div className="modal-body" style={{ overflowY: 'auto', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ color: '#4b5563', fontSize: 11 }}>
              Ative a extensao nos navegadores instalados para capturar downloads automaticamente.
            </span>
            <button
              type="button"
              className="win-btn"
              onClick={() => {
                void window.mdmApi.copyExtensionPath().then((dir) => {
                  setFeedback(`Pasta da extensao copiada: ${dir}`);
                });
              }}
            >
              Copiar pasta
            </button>
          </div>

          {browsers.map((browser) => (
            <div
              key={browser.id}
              style={{
                background: '#e9eaed',
                border: '1px solid #d1d5db',
                padding: '10px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: '50%',
                      background: BROWSER_BADGE_COLORS[browser.id],
                      display: 'inline-block',
                    }}
                  />
                  <strong>{browser.name}</strong>
                  <span
                    style={{
                      fontSize: 11,
                      color: browser.installed ? '#15803d' : '#6b7280',
                    }}
                  >
                    {browser.installed ? '(Instalado)' : '(Nao encontrado)'}
                  </span>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={enabledBrowsers[browser.id] !== false}
                    onChange={() => void handleToggle(browser.id)}
                  />
                  <span style={{ fontSize: 11 }}>Capturar downloads</span>
                </label>
              </div>

              <div style={{ fontSize: 11, color: '#374151', paddingLeft: 22 }}>
                {BROWSER_NOTES[browser.id].map((line) => (
                  <div key={line}>* {line}</div>
                ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 2 }}>
                <button
                  type="button"
                  className={`win-btn ${browser.installed ? 'primary' : ''}`}
                  style={{ minWidth: 190 }}
                  disabled={!browser.installed}
                  onClick={() => void handleActivate(browser)}
                >
                  Ativar extensao no {browser.name}
                </button>
              </div>
            </div>
          ))}

          {feedback && (
            <div style={{ fontSize: 11, color: '#1d4ed8', userSelect: 'text' }}>{feedback}</div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="win-btn" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
