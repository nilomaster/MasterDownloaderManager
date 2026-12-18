import path from 'node:path';
import { CategoryRule, DownloadCategoryId } from './types';

// Default categories modeled after IDM's category tree
export const DEFAULT_CATEGORIES: CategoryRule[] = [
  {
    id: 'compressed',
    name: 'Compactados',
    extensions: ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.ace', '.arj', '.z'],
    subFolder: 'Compressed',
  },
  {
    id: 'documents',
    name: 'Documentos',
    extensions: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv', '.odt'],
    subFolder: 'Documents',
  },
  {
    id: 'music',
    name: 'Musica',
    extensions: ['.mp3', '.aac', '.wav', '.flac', '.ogg', '.wma', '.m4a', '.aif'],
    subFolder: 'Music',
  },
  {
    id: 'programs',
    name: 'Programas',
    extensions: ['.exe', '.msi', '.msu', '.apk', '.dmg', '.pkg', '.deb', '.rpm', '.iso', '.bin'],
    subFolder: 'Programs',
  },
  {
    id: 'video',
    name: 'Video',
    extensions: ['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm', '.mpeg', '.mpg', '.3gp', '.ts'],
    subFolder: 'Video',
  },
  {
    id: 'general',
    name: 'Geral',
    extensions: [],
    subFolder: '',
  },
];

export function resolveCategoryByFileName(
  fileName: string,
  categories: CategoryRule[] = DEFAULT_CATEGORIES
): CategoryRule {
  const ext = path.extname(fileName).toLowerCase();
  if (ext) {
    for (const category of categories) {
      if (category.extensions.includes(ext)) {
        return category;
      }
    }
  }
  const general = categories.find((c) => c.id === 'general');
  return general ?? { id: 'general', name: 'Geral', extensions: [], subFolder: '' };
}

export function resolveCategoryFolder(
  baseDownloadDir: string,
  categoryId: DownloadCategoryId,
  categories: CategoryRule[] = DEFAULT_CATEGORIES
): string {
  const found = categories.find((c) => c.id === categoryId);
  if (!found || !found.subFolder) {
    return baseDownloadDir;
  }
  return path.join(baseDownloadDir, found.subFolder);
}
