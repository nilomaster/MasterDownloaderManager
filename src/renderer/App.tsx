import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Globe,
  Hand,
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
import { BatchUrlModal } from './components/BatchUrlModal';
import { BrowsersModal } from './components/BrowsersModal';
import { DetailsModal } from './components/DetailsModal';
import { OptionsModal } from './components/OptionsModal';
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
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [prefillUrl, setPrefillUrl] = useState('');
  const [showOptionsModal, setShowOptionsModal] = useState(false);
  const [showBrowsersModal, setShowBrowsersModal] = useState(false);
  const [autoLimitBytes, setAutoLimitBytes] = useState<number>(0);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [detailsRefreshMode, setDetailsRefreshMode] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    record: DownloadRecord;
  } | null>(null);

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
      window.mdmApi.onBandwidthLimit(({ limitBytesPerSec, auto }) => {
        setAutoLimitBytes(auto ? limitBytesPerSec : 0);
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
    const q = searchQuery.trim().toLowerCase();
    return downloads.filter((item) => {
      if (filter === 'incomplete' && item.status === 'completed') return false;
      if (filter === 'completed' && item.status !== 'completed') return false;
      if (
        filter !== 'all' &&
        filter !== 'incomplete' &&
        filter !== 'completed' &&
        item.category !== filter
      ) {
        return false;
      }
      if (q) {
        const hay = `${item.fileName} ${item.url} ${item.description ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [downloads, filter, searchQuery]);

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

  const handleBatchSubmit = async (items: DownloadOptions[], startAsQueue: boolean) => {
    for (const item of items) {
      await window.mdmApi.addDownload(item, !startAsQueue);
    }
    if (startAsQueue) {
      await window.mdmApi.startQueue();
    }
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
    <div
      className="app-shell"
      onClick={() => {
        setOpenMenu(null);
        setContextMenu(null);
      }}
    >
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
              <div
                className="menu-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  setShowBatchModal(true);
                }}
              >
                <span>Adicionar em lote...</span>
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

        <button
          type="button"
          className="toolbar-btn"
          style={{ marginLeft: 'auto' }}
          onClick={() => setShowOptionsModal(true)}
        >
          <Settings size={22} color="#6366f1" />
          <span>Opções</span>
        </button>

        <button
          type="button"
          className="toolbar-btn"
          onClick={() => setShowBrowsersModal(true)}
        >
          <Globe size={22} color="#16a34a" />
          <span>Navegadores</span>
        </button>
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
              <span>Música</span>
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
              <span>Vídeo</span>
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
          <div className="table-search-bar">
            <input
              type="text"
              className="table-search-input"
              placeholder="Buscar por nome ou URL..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="win-btn"
                style={{ minWidth: 'auto', padding: '2px 8px' }}
                onClick={() => setSearchQuery('')}
              >
                Limpar
              </button>
            )}
          </div>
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
                    <th style={{ width: '8%' }}>Descrição</th>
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
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setSelectedId(item.id);
                          setContextMenu({ x: e.clientX, y: e.clientY, record: item });
                        }}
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
          {config?.maxSpeedBytesPerSec
            ? ` | Limite: ${formatSpeed(config.maxSpeedBytesPerSec)}`
            : config?.autoBandwidth
              ? ` | Banda Auto: ${autoLimitBytes > 0 ? formatSpeed(autoLimitBytes) : 'Livre'}`
              : ''}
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

      {showBrowsersModal && config && (
        <BrowsersModal
          config={config}
          onClose={() => setShowBrowsersModal(false)}
          onSave={handleSaveConfig}
        />
      )}

      {detailsRecord && (
        <DetailsModal
          key={`${detailsRecord.id}-${detailsRefreshMode ? 'refresh' : 'view'}`}
          record={detailsRecord}
          progress={progressMap[detailsRecord.id]}
          startInRefreshMode={detailsRefreshMode}
          onClose={() => {
            setDetailsId(null);
            setDetailsRefreshMode(false);
          }}
          onPause={(id) => void window.mdmApi.pauseDownload(id)}
          onResume={(id) => void window.mdmApi.resumeDownload(id)}
          onOpenFolder={(p) => void window.mdmApi.openFolder(p)}
        />
      )}

      {showBatchModal && (
        <BatchUrlModal
          defaultConnections={config?.defaultConnections ?? 8}
          onClose={() => setShowBatchModal(false)}
          onSubmitBatch={handleBatchSubmit}
        />
      )}

      {contextMenu && (
        <div
          className="context-menu"
          style={{ top: contextMenu.y, left: contextMenu.x }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.record.status === 'completed' ? (
            <div
              className="context-menu-item"
              onClick={() => {
                const target = contextMenu.record.destinationPath;
                setContextMenu(null);
                if (target) void window.mdmApi.openFile(target);
              }}
            >
              Abrir arquivo
            </div>
          ) : contextMenu.record.status === 'downloading' ||
            contextMenu.record.status === 'probing' ? (
            <div
              className="context-menu-item"
              onClick={() => {
                const id = contextMenu.record.id;
                setContextMenu(null);
                void window.mdmApi.pauseDownload(id);
              }}
            >
              Parar download
            </div>
          ) : (
            <div
              className="context-menu-item"
              onClick={() => {
                const id = contextMenu.record.id;
                setContextMenu(null);
                void window.mdmApi.resumeDownload(id);
              }}
            >
              Iniciar / Retomar
            </div>
          )}

          <div
            className="context-menu-item"
            onClick={() => {
              const target =
                contextMenu.record.destinationPath || contextMenu.record.destinationDir;
              setContextMenu(null);
              void window.mdmApi.openFolder(target);
            }}
          >
            Abrir pasta de destino
          </div>

          <div
            className="context-menu-item"
            onClick={() => {
              void navigator.clipboard.writeText(contextMenu.record.url);
              setContextMenu(null);
            }}
          >
            Copiar URL
          </div>

          <div
            className="context-menu-item"
            onClick={() => {
              const id = contextMenu.record.id;
              setContextMenu(null);
              setDetailsRefreshMode(false);
              setDetailsId(id);
            }}
          >
            Detalhes
          </div>

          {contextMenu.record.status !== 'completed' && (
            <div
              className="context-menu-item"
              onClick={() => {
                const id = contextMenu.record.id;
                setContextMenu(null);
                setDetailsRefreshMode(true);
                setDetailsId(id);
              }}
            >
              Atualizar URL expirada...
            </div>
          )}

          <div className="context-menu-sep" />

          <div
            className="context-menu-item"
            onClick={() => {
              const id = contextMenu.record.id;
              setContextMenu(null);
              void window.mdmApi.removeDownload(id, false);
            }}
          >
            Remover da lista
          </div>

          <div
            className="context-menu-item danger"
            onClick={() => {
              const id = contextMenu.record.id;
              setContextMenu(null);
              void window.mdmApi.removeDownload(id, true);
            }}
          >
            Excluir arquivo do disco
          </div>
        </div>
      )}
    </div>
  );
};
