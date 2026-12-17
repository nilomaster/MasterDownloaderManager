import fs from 'node:fs/promises';
import path from 'node:path';
import { DownloadRecord } from './types';

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tempPath, filePath);
}

export class MetadataStore {
  private readonly stateDir: string;

  constructor(stateDir: string) {
    this.stateDir = stateDir;
  }

  getRecordPath(id: string): string {
    return path.join(this.stateDir, `${id}.mdm.json`);
  }

  getQueueIndexPath(): string {
    return path.join(this.stateDir, 'queue.json');
  }

  async saveRecord(record: DownloadRecord): Promise<void> {
    await writeJsonAtomic(this.getRecordPath(record.id), record);
  }

  async loadRecord(id: string): Promise<DownloadRecord | null> {
    try {
      const raw = await fs.readFile(this.getRecordPath(id), 'utf8');
      return JSON.parse(raw) as DownloadRecord;
    } catch {
      return null;
    }
  }

  async deleteRecord(id: string): Promise<void> {
    await fs.rm(this.getRecordPath(id), { force: true });
  }

  async saveQueueOrder(ids: string[]): Promise<void> {
    await writeJsonAtomic(this.getQueueIndexPath(), { ids });
  }

  async loadAllRecords(): Promise<DownloadRecord[]> {
    try {
      await fs.mkdir(this.stateDir, { recursive: true });
      const entries = await fs.readdir(this.stateDir);
      const records: DownloadRecord[] = [];

      let orderIds: string[] = [];
      try {
        const indexRaw = await fs.readFile(this.getQueueIndexPath(), 'utf8');
        const parsed = JSON.parse(indexRaw) as { ids?: string[] };
        if (Array.isArray(parsed.ids)) {
          orderIds = parsed.ids;
        }
      } catch {
        // Queue index is optional
      }

      const recordMap = new Map<string, DownloadRecord>();
      for (const entry of entries) {
        if (!entry.endsWith('.mdm.json')) {
          continue;
        }
        try {
          const raw = await fs.readFile(path.join(this.stateDir, entry), 'utf8');
          const rec = JSON.parse(raw) as DownloadRecord;
          if (rec && typeof rec.id === 'string') {
            recordMap.set(rec.id, rec);
          }
        } catch {
          // Skip corrupted metadata file
        }
      }

      for (const id of orderIds) {
        const rec = recordMap.get(id);
        if (rec) {
          records.push(rec);
          recordMap.delete(id);
        }
      }

      for (const remaining of recordMap.values()) {
        records.push(remaining);
      }

      return records;
    } catch {
      return [];
    }
  }
}
