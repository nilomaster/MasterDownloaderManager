import React from 'react';
import { DownloadProgress, DownloadRecord } from '../../core/types';
import { formatBytes, formatEta, formatSpeed, formatStatusLabel } from '../formatters';

interface DetailsModalProps {
  record: DownloadRecord;
  progress?: DownloadProgress;
  onClose: () => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onOpenFolder: (path: string) => void;
}

export const DetailsModal: React.FC<DetailsModalProps> = ({
  record,
  progress,
  onClose,
  onPause,
  onResume,
  onOpenFolder,
}) => {
  const downloaded = progress?.downloadedBytes ?? record.downloadedBytes;
  const total = progress?.totalSize ?? record.totalSize;
  const percent =
    progress?.percent ??
    (total && total > 0 ? Math.min(100, (downloaded / total) * 100) : record.status === 'completed' ? 100 : 0);
  const segments = progress?.segments ?? record.segments;
  const isDownloading = record.status === 'downloading' || record.status === 'probing';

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
                    <div key={seg.index} className="segment-bar" title={`Segmento ${seg.index + 1}: ${segPct.toFixed(0)}%`}>
                      <div className="segment-bar-fill" style={{ width: `${segPct}%` }} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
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
