import { DownloadStatus } from '../core/types';

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return '-';
  }
  if (bytes === 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(idx === 0 ? 0 : 2).replace('.', ',')} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number | undefined): string {
  if (!bytesPerSec || bytesPerSec <= 0) {
    return '';
  }
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '';
  }
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hrs > 0) {
    return `${hrs} h ${mins} min.`;
  }
  if (mins > 0) {
    return `${mins} min. ${secs} seg.`;
  }
  return `${secs} seg.`;
}

export function formatDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatStatusLabel(status: DownloadStatus, percent?: number): string {
  switch (status) {
    case 'completed':
      return 'Completo';
    case 'downloading':
      return percent !== undefined ? `${percent.toFixed(2).replace('.', ',')}%` : 'Baixando...';
    case 'probing':
      return 'Conectando...';
    case 'merging':
      return 'Unindo partes...';
    case 'paused':
      return percent !== undefined && percent > 0
        ? `Pausado (${percent.toFixed(1).replace('.', ',')}%)`
        : 'Pausado';
    case 'queued':
      return 'Na fila';
    case 'error':
      return 'Erro';
    case 'canceled':
      return 'Cancelado';
    default:
      return status;
  }
}
