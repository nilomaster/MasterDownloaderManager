import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Clock,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Hand,
  ListEnd,
  ListX,
  Music,
  Package,
  Play,
  Plus,
  Settings,
  Square,
  Trash2,
} from 'lucide-react';
import {
  DownloadCategoryId,
  DownloadOptions,
  DownloadProgress,
  DownloadRecord,
  EngineConfig,
} from '../core/types';
import { AddUrlModal } from './components/AddUrlModal';
import { DetailsModal } from './components/DetailsModal';
import { OptionsModal } from './components/OptionsModal';
import { SchedulerModal } from './components/SchedulerModal';
import { formatBytes, formatDate, formatEta, formatSpeed, formatStatusLabel } from './formatters';

type SidebarFilter =
  | 'all'
  | 'incomplete'
  | 'completed'
  | DownloadCategoryId;

export const App: React.FC = () => {
  const [downloads, setDownloads] = useState<DownloadRecord[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, DownloadProgress>>({});
  const [config, setConfig] = useState<EngineConfig | null>(null);
  const [queueRunning, setQueueRunning] = useState(false);
  const [filter, setFilter] = useState<SidebarFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [prefillUrl, setPrefillUrl] = useState('');
  const [showOptionsModal, setShowOptionsModal] = useState(false);
  const [showSchedulerModal, setShowSchedulerModal] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    async function bootstrap() {
      const [list, prog, cfg, qRunning] = await Promise.all([
        window.mdmApi.listDownloads(),
        window.mdmApi.getAllProgress(),
        window.mdmApi.getConfig(),
        window.mdmApi.isQueueRunning(),
      ]);

      if (!mounted) {
        return;
      }
      setDownloads(list);
      setProgressMap(prog);
      setConfig(cfg);
      setQueueRunning(qRunning);
    }

    void bootstrap();

    const unsubs = [
      window.mdmApi.onTaskAdded((record) => {
        setDownloads((prev) => [...prev.filter((d) => d.id !== record.id), record]);
      }),
      window.mdmApi.onTaskProgress((progress) => {
        setProgressMap((prev) => ({ ...prev, [progress.id]: progress }));
      }),
      window.mdmApi.onTaskStatus(({ record }) => {
        setDownloads((prev) => {
          const exists = prev.some((d) => d.id === record.id);
          return exists ? prev.map((d) => (d.id === record.id ? record : d)) : [...prev, record];
        });
      }),
      window.mdmApi.onTaskCompleted((record) => {
        setDownloads((prev) => prev.map((d) => (d.id === record.id ? record : d)));
      }),
      window.mdmApi.onTaskError(({ record }) => {
        setDownloads((prev) => prev.map((d) => (d.id === record.id ? record : d)));
      }),
      window.mdmApi.onTaskRemoved((id) => {
        setDownloads((prev) => prev.filter((d) => d.id !== id));
        setProgressMap((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setSelectedId((prev) => (prev === id ? null : prev));
      }),
      window.mdmApi.onQueueState((running) => {
        setQueueRunning(running);
      }),
      window.mdmApi.onOpenAddUrl((url) => {
        setPrefillUrl(url);
        setShowAddModal(true);
      }),
    ];

    return () => {
      mounted = false;
      unsubs.forEach((fn) => fn());
    };
  }, []);

  const filteredDownloads = useMemo(() => {
    return downloads.filter((item) => {
      if (filter === 'all') return true;
      if (filter === 'incomplete') return item.status !== 'completed';
      if (filter === 'completed') return item.status === 'completed';
      return item.category === filter;
    });
  }, [downloads, filter]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {
      all: downloads.length,
      incomplete: 0,
      completed: 0,
      compressed: 0,
      documents: 0,
      music: 0,
      programs: 0,
      video: 0,
      general: 0,
    };
    for (const d of downloads) {
      if (d.status === 'completed') {
        map.completed += 1;
      } else {
        map.incomplete += 1;
      }
      map[d.category] = (map[d.category] ?? 0) + 1;
    }
    return map;
  }, [downloads]);

  const selectedRecord = useMemo(
    () => downloads.find((d) => d.id === selectedId) ?? null,
    [downloads, selectedId]
  );

  const detailsRecord = useMemo(
    () => downloads.find((d) => d.id === detailsId) ?? null,
    [downloads, detailsId]
  );

  const activeDownloads = useMemo(
    () => downloads.filter((d) => d.status === 'downloading' || d.status === 'probing'),
    [downloads]
  );

  const totalSpeed = useMemo(() => {
    let sum = 0;
    for (const d of activeDownloads) {
      sum += progressMap[d.id]?.speedBytesPerSec ?? 0;
    }
    return sum;
  }, [activeDownloads, progressMap]);

  const canStartSelected =
    selectedRecord !== null &&
    selectedRecord.status !== 'downloading' &&
    selectedRecord.status !== 'probing' &&
    selectedRecord.status !== 'merging' &&
    selectedRecord.status !== 'completed';

  const canPauseSelected =
    selectedRecord !== null &&
    (selectedRecord.status === 'downloading' ||
      selectedRecord.status === 'probing' ||
      selectedRecord.status === 'queued');

  const handleAddUrl = async (options: DownloadOptions, startNow: boolean) => {
    const created = await window.mdmApi.addDownload(options, startNow);
    setSelectedId(created.id);
  };

  const handleSaveConfig = async (partial: Partial<EngineConfig>) => {
    const updated = await window.mdmApi.saveConfig(partial);
    setConfig(updated);
  };

  const handleDeleteSelected = async (deleteFile = false) => {
    if (!selectedRecord) return;
    await window.mdmApi.removeDownload(selectedRecord.id, deleteFile);
  };

  return (
    <div className="app-shell" onClick={() => setOpenMenu(null)}>
      {/* Menu bar */}
      <div className="menu-bar" onClick={(e) => e.stopPropagation()}>
        <div className="menu-item" onClick={() => setOpenMenu(openMenu === 'tarefas' ? null : 'tarefas')}>
          Tarefas
          {openMenu === 'tarefas' && (
            <div className="menu-dropdown">
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  setShowAddModal(true);
                }}
              >
                <span>Adicionar nova URL...</span>
              </div>
              <div className="menu-dropdown-sep" />
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  void window.mdmApi.startQueue();
                }}
              >
                <span>Iniciar fila</span>
              </div>
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  void window.mdmApi.stopQueue();
                }}
              >
                <span>Parar fila</span>
              </div>
            </div>
          )}
        </div>

        <div className="menu-item" onClick={() => setOpenMenu(openMenu === 'arquivo' ? null : 'arquivo')}>
          Arquivo
          {openMenu === 'arquivo' && (
            <div className="menu-dropdown">
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  if (selectedRecord) {
                    void window.mdmApi.openFolder(
                      selectedRecord.destinationPath || selectedRecord.destinationDir
                    );
                  } else if (config) {
                    void window.mdmApi.openFolder(config.defaultDownloadDir);
                  }
                }}
              >
                <span>Abrir pasta de destino</span>
              </div>
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  if (selectedRecord) void handleDeleteSelected(false);
                }}
              >
                <span>Remover da lista</span>
              </div>
            </div>
          )}
        </div>

        <div className="menu-item" onClick={() => setOpenMenu(openMenu === 'downloads' ? null : 'downloads')}>
          Downloads
          {openMenu === 'downloads' && (
            <div className="menu-dropdown">
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  if (selectedRecord) void window.mdmApi.resumeDownload(selectedRecord.id);
                }}
              >
                <span>Retomar</span>
              </div>
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  if (selectedRecord) void window.mdmApi.pauseDownload(selectedRecord.id);
                }}
              >
                <span>Parar</span>
              </div>
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  void window.mdmApi.pauseAll();
                }}
              >
                <span>Parar todos</span>
              </div>
              <div className="menu-dropdown-sep" />
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  setShowOptionsModal(true);
                }}
              >
                <span>Opcoes...</span>
              </div>
            </div>
          )}
        </div>

        <div className="menu-item" onClick={() => setFilter('all')}>
          Visualizar
        </div>
        <div
          className="menu-item"
          onClick={() => {
            if (selectedRecord) setDetailsId(selectedRecord.id);
          }}
        >
          Detalhes
        </div>
      </div>

      {/* Main toolbar */}
      <div className="toolbar">
        <button type="button" className="toolbar-btn" onClick={() => setShowAddModal(true)}>
          <Plus size={22} color="#16a34a" />
          <span>Adicionar</span>
        </button>

        <button
          type="button"
          className="toolbar-btn"
          disabled={!canStartSelected}
          onClick={() => selectedRecord && void window.mdmApi.resumeDownload(selectedRecord.id)}
        >
          <Play size={22} color="#2563eb" />
          <span>Iniciar</span>
        </button>

        <button
          type="button"
          className="toolbar-btn"
          disabled={!canPauseSelected}
          onClick={() => selectedRecord && void window.mdmApi.pauseDownload(selectedRecord.id)}
        >
          <Square size={22} color="#dc2626" />
          <span>Parar</span>
        </button>

        <button
          type="button"
          className="toolbar-btn"
          disabled={activeDownloads.length === 0}
          onClick={() => void window.mdmApi.pauseAll()}
        >
          <Hand size={22} color="#d97706" />
          <span>Parar tudo</span>
        </button>

        <button
          type="button"
          className="toolbar-btn"
          disabled={!selectedRecord}
          onClick={() => void handleDeleteSelected(false)}
        >
          <Trash2 size={22} color="#b91c1c" />
          <span>Excluir</span>
        </button>

        <div className="toolbar-sep" />

        <button type="button" className="toolbar-btn" onClick={() => setShowOptionsModal(true)}>
          <Settings size={22} color="#6366f1" />
          <span>Opcoes</span>
        </button>

        <button type="button" className="toolbar-btn" onClick={() => setShowSchedulerModal(true)}>
          <Clock size={22} color="#a855f7" />
          <span>Agendar</span>
        </button>

        <div className="toolbar-sep" />

        <button
          type="button"
          className="toolbar-btn"
          disabled={queueRunning}
          onClick={() => void window.mdmApi.startQueue()}
        >
          <ListEnd size={22} color="#0284c7" />
          <span>Iniciar fila</span>
        </button>

        <button
          type="button"
          className="toolbar-btn"
          disabled={!queueRunning}
          onClick={() => void window.mdmApi.stopQueue()}
        >
          <ListX size={22} color="#7c3aed" />
          <span>Parar fila</span>
        </button>

        {selectedRecord?.destinationPath && (
          <>
            <div className="toolbar-sep" />
            <button
              type="button"
              className="toolbar-btn"
              onClick={() => void window.mdmApi.openFolder(selectedRecord.destinationPath)}
            >
              <FolderOpen size={22} color="#ca8a04" />
              <span>Abrir pasta</span>
            </button>
          </>
        )}
      </div>

      {/* Main split content */}
      <div className="workspace">
        {/* Categories sidebar */}
        <aside className="sidebar">
          <div className="sidebar-header">Categorias</div>
          <div className="tree-list">
            <div
              className={`tree-item ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              <Folder size={15} color="#eab308" />
              <span>Todos os downloads</span>
              <span className="tree-count">{counts.all}</span>
            </div>

            <div
              className={`tree-item nested ${filter === 'compressed' ? 'active' : ''}`}
              onClick={() => setFilter('compressed')}
            >
              <Archive size={14} color="#d97706" />
              <span>Compactados</span>
              <span className="tree-count">{counts.compressed}</span>
            </div>

            <div
              className={`tree-item nested ${filter === 'documents' ? 'active' : ''}`}
              onClick={() => setFilter('documents')}
            >
              <FileText size={14} color="#2563eb" />
              <span>Documentos</span>
              <span className="tree-count">{counts.documents}</span>
            </div>

            <div
              className={`tree-item nested ${filter === 'music' ? 'active' : ''}`}
              onClick={() => setFilter('music')}
            >
              <Music size={14} color="#7c3aed" />
              <span>Musica</span>
              <span className="tree-count">{counts.music}</span>
            </div>

            <div
              className={`tree-item nested ${filter === 'programs' ? 'active' : ''}`}
              onClick={() => setFilter('programs')}
            >
              <Package size={14} color="#0284c7" />
              <span>Programas</span>
              <span className="tree-count">{counts.programs}</span>
            </div>

            <div
              className={`tree-item nested ${filter === 'video' ? 'active' : ''}`}
              onClick={() => setFilter('video')}
            >
              <Film size={14} color="#ea580c" />
              <span>Video</span>
              <span className="tree-count">{counts.video}</span>
            </div>

            <div
              className={`tree-item ${filter === 'incomplete' ? 'active' : ''}`}
              onClick={() => setFilter('incomplete')}
            >
              <FolderOpen size={15} color="#f59e0b" />
              <span>Incompletos</span>
              <span className="tree-count">{counts.incomplete}</span>
            </div>

            <div
              className={`tree-item ${filter === 'completed' ? 'active' : ''}`}
              onClick={() => setFilter('completed')}
            >
              <CheckCircle2 size={15} color="#16a34a" />
              <span>Completos</span>
              <span className="tree-count">{counts.completed}</span>
            </div>
          </div>
        </aside>

        {/* Downloads table */}
        <main className="table-pane">
          <div className="table-scroll">
            {filteredDownloads.length === 0 ? (
              <div className="empty-state">
                <Plus size={32} color="#9ca3af" />
                <div>Nenhum download nesta categoria.</div>
                <button type="button" className="win-btn primary" onClick={() => setShowAddModal(true)}>
                  Adicionar nova URL
                </button>
              </div>
            ) : (
              <table className="downloads-table">
                <thead>
                  <tr>
                    <th style={{ width: '28%' }}>Nome de arquivo</th>
                    <th style={{ width: '11%' }}>Tamanho</th>
                    <th style={{ width: '19%' }}>Progresso</th>
                    <th style={{ width: '12%' }}>Tempo res...</th>
                    <th style={{ width: '12%' }}>Taxa de transf...</th>
                    <th style={{ width: '10%' }}>Data da ...</th>
                    <th style={{ width: '8%' }}>Descricao</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDownloads.map((item) => {
                    const prog = progressMap[item.id];
                    const totalSize = prog?.totalSize ?? item.totalSize;
                    const downloadedBytes = prog?.downloadedBytes ?? item.downloadedBytes;
                    const percent =
                      prog?.percent ??
                      (totalSize && totalSize > 0
                        ? Math.min(100, (downloadedBytes / totalSize) * 100)
                        : item.status === 'completed'
                          ? 100
                          : 0);

                    const speed =
                      item.status === 'downloading' ? formatSpeed(prog?.speedBytesPerSec) : '';
                    const eta = item.status === 'downloading' ? formatEta(prog?.etaSeconds) : '';

                    return (
                      <tr
                        key={item.id}
                        className={selectedId === item.id ? 'selected' : ''}
                        onClick={() => setSelectedId(item.id)}
                        onDoubleClick={() => setDetailsId(item.id)}
                      >
                        <td title={item.url}>
                          <div className="file-cell">
                            <span>{item.fileName || item.url}</span>
                          </div>
                        </td>
                        <td>{formatBytes(totalSize)}</td>
                        <td>
                          {item.status === 'completed' ? (
                            <span>Completo</span>
                          ) : (
                            <div className="progress-cell">
                              <div className="progress-track">
                                <div
                                  className={`progress-fill ${
                                    item.status === 'paused'
                                      ? 'paused'
                                      : item.status === 'error'
                                        ? 'error'
                                        : ''
                                  }`}
                                  style={{ width: `${percent}%` }}
                                />
                              </div>
                              <span>{formatStatusLabel(item.status, percent)}</span>
                            </div>
                          )}
                        </td>
                        <td>{eta}</td>
                        <td>{speed}</td>
                        <td>{formatDate(item.createdAt)}</td>
                        <td>{item.description ?? ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </main>
      </div>

      {/* Status bar */}
      <div className="status-bar">
        <span>
          Total: {downloads.length} | Ativos: {activeDownloads.length} | Fila:{' '}
          {queueRunning ? 'Em execucao' : 'Parada'}
          {config?.maxSpeedBytesPerSec ? ` | Limite: ${formatSpeed(config.maxSpeedBytesPerSec)}` : ''}
          {config?.schedule.enabled ? ` | Agendado: ${config.schedule.startTime}` : ''}
        </span>
        <span>
          {totalSpeed > 0 ? `Velocidade total: ${formatSpeed(totalSpeed)}` : 'Pronto'}
        </span>
      </div>

      {showAddModal && (
        <AddUrlModal
          key={prefillUrl || 'manual'}
          defaultConnections={config?.defaultConnections ?? 8}
          initialUrl={prefillUrl}
          onClose={() => {
            setShowAddModal(false);
            setPrefillUrl('');
          }}
          onSubmit={handleAddUrl}
        />
      )}

      {showOptionsModal && config && (
        <OptionsModal
          config={config}
          onClose={() => setShowOptionsModal(false)}
          onSave={handleSaveConfig}
        />
      )}

      {showSchedulerModal && config && (
        <SchedulerModal
          config={config}
          onClose={() => setShowSchedulerModal(false)}
          onSave={handleSaveConfig}
        />
      )}

      {detailsRecord && (
        <DetailsModal
          record={detailsRecord}
          progress={progressMap[detailsRecord.id]}
          onClose={() => setDetailsId(null)}
          onPause={(id) => void window.mdmApi.pauseDownload(id)}
          onResume={(id) => void window.mdmApi.resumeDownload(id)}
          onOpenFolder={(p) => void window.mdmApi.openFolder(p)}
        />
      )}
    </div>
  );
};
