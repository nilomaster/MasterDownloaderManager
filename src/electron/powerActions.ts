import { Notification } from 'electron';
import { spawn } from 'node:child_process';
import { QueueCompleteAction } from '../core/types';

export function executeQueueCompleteAction(action: QueueCompleteAction): void {
  if (action === 'none') {
    return;
  }

  if (Notification.isSupported()) {
    const body =
      action === 'shutdown'
        ? 'Fila concluida. O computador sera desligado em 30 segundos.'
        : action === 'sleep'
          ? 'Fila concluida. Suspendendo o computador...'
          : 'Todos os downloads da fila foram concluidos.';

    new Notification({
      title: 'Master Download Manager',
      body,
    }).show();
  }

  if (process.platform !== 'win32') {
    return;
  }

  if (action === 'shutdown') {
    const child = spawn(
      'shutdown',
      ['/s', '/t', '30', '/c', 'Master Download Manager concluiu todos os downloads.'],
      { detached: true, stdio: 'ignore' }
    );
    child.unref();
  } else if (action === 'sleep') {
    const child = spawn('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  }
}

export function cancelPendingShutdown(): void {
  if (process.platform !== 'win32') {
    return;
  }
  const child = spawn('shutdown', ['/a'], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}
