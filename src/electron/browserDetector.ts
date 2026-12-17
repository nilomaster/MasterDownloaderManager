import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BrowserId, DetectedBrowser } from '../core/types';

interface BrowserSpec {
  id: BrowserId;
  name: string;
  extensionsUrl: string;
  candidatePaths: string[];
}

function buildBrowserSpecs(): BrowserSpec[] {
  const programFiles = process.env['ProgramFiles'] ?? 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const localAppData = process.env['LOCALAPPDATA'] ?? '';

  return [
    {
      id: 'chrome',
      name: 'Google Chrome',
      extensionsUrl: 'chrome://extensions',
      candidatePaths: [
        path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      ].filter(Boolean),
    },
    {
      id: 'edge',
      name: 'Microsoft Edge',
      extensionsUrl: 'edge://extensions',
      candidatePaths: [
        path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        localAppData ? path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
      ].filter(Boolean),
    },
    {
      id: 'firefox',
      name: 'Mozilla Firefox',
      extensionsUrl: 'about:debugging#/runtime/this-firefox',
      candidatePaths: [
        path.join(programFiles, 'Mozilla Firefox', 'firefox.exe'),
        path.join(programFilesX86, 'Mozilla Firefox', 'firefox.exe'),
        localAppData ? path.join(localAppData, 'Mozilla Firefox', 'firefox.exe') : '',
      ].filter(Boolean),
    },
    {
      id: 'opera',
      name: 'Opera',
      extensionsUrl: 'opera://extensions',
      candidatePaths: [
        localAppData ? path.join(localAppData, 'Programs', 'Opera', 'opera.exe') : '',
        localAppData ? path.join(localAppData, 'Programs', 'Opera', 'launcher.exe') : '',
        path.join(programFiles, 'Opera', 'opera.exe'),
        path.join(programFilesX86, 'Opera', 'opera.exe'),
      ].filter(Boolean),
    },
    {
      id: 'opera-gx',
      name: 'Opera GX',
      extensionsUrl: 'opera://extensions',
      candidatePaths: [
        localAppData ? path.join(localAppData, 'Programs', 'Opera GX', 'opera.exe') : '',
        localAppData ? path.join(localAppData, 'Programs', 'Opera GX', 'launcher.exe') : '',
        path.join(programFiles, 'Opera GX', 'opera.exe'),
      ].filter(Boolean),
    },
    {
      id: 'brave',
      name: 'Brave',
      extensionsUrl: 'brave://extensions',
      candidatePaths: [
        path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        path.join(programFilesX86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        localAppData
          ? path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
          : '',
      ].filter(Boolean),
    },
  ];
}

async function findFirstExisting(paths: string[]): Promise<string | null> {
  for (const p of paths) {
    try {
      await fs.access(p);
      return p;
    } catch {
      // Not at this path
    }
  }
  return null;
}

export async function detectInstalledBrowsers(): Promise<DetectedBrowser[]> {
  const specs = buildBrowserSpecs();
  const results: DetectedBrowser[] = [];

  for (const spec of specs) {
    const executablePath = await findFirstExisting(spec.candidatePaths);
    results.push({
      id: spec.id,
      name: spec.name,
      installed: executablePath !== null,
      executablePath,
      extensionsUrl: spec.extensionsUrl,
    });
  }

  return results;
}

export function launchBrowserExtensionsPage(browser: DetectedBrowser): boolean {
  if (!browser.installed || !browser.executablePath) {
    return false;
  }

  const child = spawn(browser.executablePath, [browser.extensionsUrl], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return true;
}

export function resolveExtensionDirectory(appRootDir: string): string {
  if (process.resourcesPath) {
    const packagedPath = path.resolve(process.resourcesPath, 'browser-extension');
    if (existsSync(packagedPath)) {
      return packagedPath;
    }
  }
  return path.resolve(appRootDir, 'browser-extension');
}
