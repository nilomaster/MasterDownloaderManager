import { socksDispatcher } from 'fetch-socks';
import { ProxyAgent } from 'undici';
import { ProxyConfig } from './types';

function shouldBypassHost(targetUrl: string, bypassList: string[]): boolean {
  if (!bypassList || bypassList.length === 0) {
    return false;
  }

  let hostname = '';
  try {
    hostname = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    return false;
  }

  for (const rawPattern of bypassList) {
    const pattern = rawPattern.trim().toLowerCase();
    if (!pattern) continue;
    if (pattern === hostname) {
      return true;
    }
    if (pattern.startsWith('*.') && hostname.endsWith(pattern.slice(1))) {
      return true;
    }
  }

  return false;
}

export function createProxyDispatcher(
  proxy: ProxyConfig | undefined,
  targetUrl: string
): unknown | undefined {
  if (!proxy || proxy.mode !== 'manual') {
    return undefined;
  }

  const host = proxy.host.trim();
  if (!host || !Number.isFinite(proxy.port) || proxy.port <= 0) {
    return undefined;
  }

  if (shouldBypassHost(targetUrl, proxy.bypassList)) {
    return undefined;
  }

  if (proxy.protocol === 'socks5') {
    return socksDispatcher({
      type: 5,
      host,
      port: proxy.port,
      userId: proxy.username || undefined,
      password: proxy.password || undefined,
    });
  }

  const uri = `${proxy.protocol}://${host}:${proxy.port}`;
  const token =
    proxy.username && proxy.username.length > 0
      ? `Basic ${Buffer.from(`${proxy.username}:${proxy.password ?? ''}`, 'utf8').toString('base64')}`
      : undefined;

  return new ProxyAgent({
    uri,
    token,
  });
}
