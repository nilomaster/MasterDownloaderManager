import React, { useMemo, useState } from 'react';
import { DownloadOptions } from '../../core/types';

interface BatchUrlModalProps {
  defaultConnections: number;
  onClose: () => void;
  onSubmitBatch: (items: DownloadOptions[], startAsQueue: boolean) => Promise<void>;
}

function extractValidUrls(rawText: string): string[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line)) continue;
    try {
      const parsed = new URL(line);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        seen.add(line);
        unique.push(line);
      }
    } catch {
      // Ignore invalid line
    }
  }
  return unique;
}

export const BatchUrlModal: React.FC<BatchUrlModalProps> = ({
  defaultConnections,
  onClose,
  onSubmitBatch,
}) => {
  const [rawText, setRawText] = useState('');
  const [connections, setConnections] = useState(defaultConnections);
  const [startAsQueue, setStartAsQueue] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const validUrls = useMemo(() => extractValidUrls(rawText), [rawText]);

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${text}` : text));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validUrls.length === 0) {
      setError('Nenhuma URL http:// ou https:// válida encontrada.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const items: DownloadOptions[] = validUrls.map((url) => ({
        url,
        connections,
      }));
      await onSubmitBatch(items, startAsQueue);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-window wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-titlebar">
          <span>Adicionar downloads em lote</span>
          <button type="button" className="modal-close-btn" onClick={onClose}>
            x
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Cole uma URL por linha ou importe de um arquivo .txt:</span>
              <label className="win-btn" style={{ display: 'inline-block', textAlign: 'center' }}>
                Importar .txt
                <input
                  type="file"
                  accept=".txt,text/plain"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleFileImport(e)}
                />
              </label>
            </div>

            <textarea
              className="win-input"
              rows={8}
              placeholder={'https://exemplo.com/arquivo1.zip\nhttps://exemplo.com/arquivo2.iso'}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              autoFocus
            />

            <div className="form-row" style={{ justifyContent: 'space-between' }}>
              <span style={{ color: '#374151', fontSize: 11 }}>
                <strong>{validUrls.length}</strong> URL(s) válida(s) detectada(s)
              </span>

              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <label htmlFor="mdm-batch-conn">Conexões</label>
                  <select
                    id="mdm-batch-conn"
                    className="win-input"
                    style={{ width: 70 }}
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
                    checked={startAsQueue}
                    onChange={(e) => setStartAsQueue(e.target.checked)}
                  />
                  <span>Iniciar em fila</span>
                </label>
              </div>
            </div>

            {error && <div style={{ color: '#b91c1c', fontSize: 11 }}>{error}</div>}
          </div>

          <div className="modal-footer">
            <button
              type="submit"
              className="win-btn primary"
              disabled={submitting || validUrls.length === 0}
            >
              {submitting ? 'Adicionando...' : `Adicionar (${validUrls.length})`}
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
