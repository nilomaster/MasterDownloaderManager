import React, { useState } from 'react';
import { DownloadProgress, DownloadRecord } from '../../core/types';
import { formatBytes, formatEta, formatSpeed, formatStatusLabel } from '../formatters';

interface DetailsModalProps {
  record: DownloadRecord;
  progress?: DownloadProgress;
  startInRefreshMode?: boolean;
  onClose: () => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onOpenFolder: (path: string) => void;
}

export const DetailsModal: React.FC<DetailsModalProps> = ({
  record,
  progress,
  startInRefreshMode = false,
  onClose,
  onPause,
  onResume,
  onOpenFolder,
}) => {
  const [refreshOpen, setRefreshOpen] = useState(startInRefreshMode);
  const [newUrl, setNewUrl] = useState(record.url);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [refreshError, setRefreshError] = useState('');

  const [checksumBusy, setChecksumBusy] = useState(false);
  const [checksumError, setChecksumError] = useState('');
  const [checksums, setChecksums] = useState<{ md5: string; sha256: string } | null>(null);
  const [expectedHash, setExpectedHash] = useState('');

  const downloaded = progress?.downloadedBytes ?? record.downloadedBytes;
  const total = progress?.totalSize ?? record.totalSize;
  const percent =
    progress?.percent ??
    (total && total > 0 ? Math.min(100, (downloaded / total) * 100) : record.status === 'completed' ? 100 : 0);
  const segments = progress?.segments ?? record.segments;
  const isDownloading = record.status === 'downloading' || record.status === 'probing';

  const handleRefreshUrl = async () => {
    const trimmed = newUrl.trim();
    if (!trimmed) {
      setRefreshError('Informe a nova URL.');
      return;
    }
    setRefreshBusy(true);
    setRefreshError('');
    try {
      await window.mdmApi.refreshDownloadUrl(record.id, trimmed, true);
      setRefreshOpen(false);
    } catch (err) {
      setRefreshError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshBusy(false);
    }
  };

  const handleComputeChecksums = async () => {
    if (!record.destinationPath) return;
    setChecksumBusy(true);
    setChecksumError('');
    try {
      const res = await window.mdmApi.computeChecksums(record.destinationPath);
      setChecksums({ md5: res.md5, sha256: res.sha256 });
    } catch (err) {
      setChecksumError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecksumBusy(false);
    }
  };

  const normalizedExpected = expectedHash.trim().toLowerCase();
  const hashMatches =
    checksums && normalizedExpected.length > 0
      ? checksums.md5.toLowerCase() === normalizedExpected ||
        checksums.sha256.toLowerCase() === normalizedExpected
      : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-window wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-titlebar">
          <span>{record.fileName || 'Detalhes do Download'}</span>
          <button type="button" className="modal-close-btn" onClick={onClose}>
            x
          </button>
        </div>

        <div className="modal-body">
          <div className="form-row">
            <label style={{ minWidth: 110 }}>URL</label>
            <input type="text" className="win-input" readOnly value={record.url} />
          </div>
          <div className="form-row">
            <label style={{ minWidth: 110 }}>Status</label>
            <strong>{formatStatusLabel(record.status, percent)}</strong>
          </div>
          <div className="form-row">
            <label style={{ minWidth: 110 }}>Tamanho</label>
            <span>
              {formatBytes(downloaded)} / {formatBytes(total)} ({percent.toFixed(2).replace('.', ',')}%)
            </span>
          </div>
          <div className="form-row">
            <label style={{ minWidth: 110 }}>Velocidade</label>
            <span>{formatSpeed(progress?.speedBytesPerSec) || '-'}</span>
          </div>
          <div className="form-row">
            <label style={{ minWidth: 110 }}>Tempo restante</label>
            <span>{formatEta(progress?.etaSeconds) || '-'}</span>
          </div>
          <div className="form-row">
            <label style={{ minWidth: 110 }}>Salvar em</label>
            <input
              type="text"
              className="win-input"
              readOnly
              value={record.destinationPath || record.destinationDir}
            />
          </div>

          {record.error && (
            <div style={{ color: '#b91c1c', fontSize: 11 }}>Erro: {record.error}</div>
          )}

          {segments.length > 0 && (
            <div className="fieldset-box">
              <span>Progresso por conexao ({segments.length} segmentos)</span>
              <div className="segments-grid">
                {segments.map((seg) => {
                  const segTotal = seg.end >= seg.start ? seg.end - seg.start + 1 : 0;
                  const segPct =
                    seg.status === 'completed'
                      ? 100
                      : segTotal > 0
                        ? Math.min(100, (seg.downloaded / segTotal) * 100)
                        : 0;
                  return (
                    <div
                      key={seg.index}
                      className="segment-bar"
                      title={`Segmento ${seg.index + 1}: ${segPct.toFixed(0)}%`}
                    >
                      <div className="segment-bar-fill" style={{ width: `${segPct}%` }} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {record.status !== 'completed' && refreshOpen && (
            <div className="fieldset-box">
              <strong>Atualizar endereço do download (link expirado)</strong>
              <span style={{ fontSize: 11, color: '#4b5563' }}>
                Cole o novo link do mesmo arquivo para continuar de onde parou sem perder os dados.
              </span>
              <div className="form-row">
                <input
                  type="text"
                  className="win-input"
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://..."
                />
                <button
                  type="button"
                  className="win-btn primary"
                  disabled={refreshBusy || isDownloading}
                  onClick={() => void handleRefreshUrl()}
                >
                  {refreshBusy ? 'Validando...' : 'Atualizar e Retomar'}
                </button>
              </div>
              {isDownloading && (
                <span style={{ fontSize: 11, color: '#b45309' }}>
                  Pause o download antes de atualizar a URL.
                </span>
              )}
              {refreshError && <span style={{ fontSize: 11, color: '#b91c1c' }}>{refreshError}</span>}
            </div>
          )}

          {record.status === 'completed' && (
            <div className="fieldset-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>Verificação de integridade (MD5 / SHA-256)</strong>
                <button
                  type="button"
                  className="win-btn"
                  disabled={checksumBusy}
                  onClick={() => void handleComputeChecksums()}
                >
                  {checksumBusy ? 'Calculando...' : checksums ? 'Recalcular' : 'Calcular MD5 / SHA-256'}
                </button>
              </div>

              {checksumError && <span style={{ fontSize: 11, color: '#b91c1c' }}>{checksumError}</span>}

              {checksums && (
                <>
                  <div className="form-row">
                    <label style={{ minWidth: 65 }}>MD5</label>
                    <input type="text" className="win-input" readOnly value={checksums.md5} />
                    <button
                      type="button"
                      className="win-btn"
                      onClick={() => void navigator.clipboard.writeText(checksums.md5)}
                    >
                      Copiar
                    </button>
                  </div>
                  <div className="form-row">
                    <label style={{ minWidth: 65 }}>SHA-256</label>
                    <input type="text" className="win-input" readOnly value={checksums.sha256} />
                    <button
                      type="button"
                      className="win-btn"
                      onClick={() => void navigator.clipboard.writeText(checksums.sha256)}
                    >
                      Copiar
                    </button>
                  </div>
                  <div className="form-row">
                    <label style={{ minWidth: 110 }}>Comparar hash</label>
                    <input
                      type="text"
                      className="win-input"
                      placeholder="Cole o MD5 ou SHA-256 oficial aqui..."
                      value={expectedHash}
                      onChange={(e) => setExpectedHash(e.target.value)}
                    />
                  </div>
                  {hashMatches !== null && (
                    <strong style={{ color: hashMatches ? '#15803d' : '#b91c1c', fontSize: 11 }}>
                      {hashMatches
                        ? 'Hash confere! Arquivo íntegro.'
                        : 'Hash divergente! O arquivo não bate com o valor informado.'}
                    </strong>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          {record.status !== 'completed' && !refreshOpen && (
            <button
              type="button"
              className="win-btn"
              onClick={() => setRefreshOpen(true)}
            >
              Atualizar URL...
            </button>
          )}
          {record.status === 'completed' ? (
            <button
              type="button"
              className="win-btn primary"
              onClick={() => onOpenFolder(record.destinationPath)}
            >
              Abrir pasta
            </button>
          ) : isDownloading ? (
            <button type="button" className="win-btn" onClick={() => onPause(record.id)}>
              Pausar
            </button>
          ) : (
            <button type="button" className="win-btn primary" onClick={() => onResume(record.id)}>
              Retomar
            </button>
          )}
          <button type="button" className="win-btn" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
