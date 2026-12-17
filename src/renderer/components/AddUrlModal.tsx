import React, { useState } from 'react';
import { DownloadOptions } from '../../core/types';

interface AddUrlModalProps {
  defaultConnections: number;
  initialUrl?: string;
  onClose: () => void;
  onSubmit: (options: DownloadOptions, startNow: boolean) => Promise<void>;
}

export const AddUrlModal: React.FC<AddUrlModalProps> = ({
  defaultConnections,
  initialUrl = '',
  onClose,
  onSubmit,
}) => {
  const [url, setUrl] = useState(initialUrl);
  const [useAuth, setUseAuth] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fileName, setFileName] = useState('');
  const [description, setDescription] = useState('');
  const [connections, setConnections] = useState(defaultConnections);
  const [startNow, setStartNow] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) {
      setError('Informe uma URL valida.');
      return;
    }

    try {
      new URL(trimmed);
    } catch {
      setError('URL invalida. Inclua http:// ou https://');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await onSubmit(
        {
          url: trimmed,
          fileName: fileName.trim() || undefined,
          description: description.trim() || undefined,
          connections,
          auth: useAuth ? { username, password } : undefined,
        },
        startNow
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-window" onClick={(e) => e.stopPropagation()}>
        <div className="modal-titlebar">
          <span>Adicionar nova URL</span>
          <button type="button" className="modal-close-btn" onClick={onClose}>
            x
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <div className="form-row">
              <label htmlFor="mdm-url-input">URL</label>
              <input
                id="mdm-url-input"
                type="text"
                className="win-input"
                placeholder="https://exemplo.com/arquivo.zip"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                autoFocus
              />
            </div>

            <div className="fieldset-box">
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={useAuth}
                  onChange={(e) => setUseAuth(e.target.checked)}
                />
                <span>Usar autorizacao</span>
              </label>

              <div className="form-row">
                <label htmlFor="mdm-auth-user">Usuario</label>
                <input
                  id="mdm-auth-user"
                  type="text"
                  className="win-input"
                  disabled={!useAuth}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
                <label htmlFor="mdm-auth-pass" style={{ minWidth: 48 }}>
                  Senha
                </label>
                <input
                  id="mdm-auth-pass"
                  type="password"
                  className="win-input"
                  disabled={!useAuth}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>

            <div className="form-row">
              <label htmlFor="mdm-filename">Salvar como</label>
              <input
                id="mdm-filename"
                type="text"
                className="win-input"
                placeholder="Automatico (detectado do servidor)"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
              />
            </div>

            <div className="form-row">
              <label htmlFor="mdm-desc">Descricao</label>
              <input
                id="mdm-desc"
                type="text"
                className="win-input"
                placeholder="Opcional"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="form-row" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <label htmlFor="mdm-conn">Conexoes</label>
                <select
                  id="mdm-conn"
                  className="win-input"
                  style={{ width: 80 }}
                  value={connections}
                  onChange={(e) => setConnections(Number(e.target.value))}
                >
                  {[1, 2, 4, 8, 16].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={!startNow}
                  onChange={(e) => setStartNow(!e.target.checked)}
                />
                <span>Adicionar a fila (nao iniciar agora)</span>
              </label>
            </div>

            {error && <div style={{ color: '#b91c1c', fontSize: 11 }}>{error}</div>}
          </div>

          <div className="modal-footer">
            <button type="submit" className="win-btn primary" disabled={submitting}>
              {submitting ? 'Adicionando...' : 'OK'}
            </button>
            <button type="button" className="win-btn" onClick={onClose}>
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
