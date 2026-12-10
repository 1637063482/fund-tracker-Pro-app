// PWA 启动与 Service Worker 网络边界回归测试
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { runInNewContext } from 'node:vm';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const root = process.cwd();

const readProjectFile = path => readFileSync(resolve(root, path), 'utf8');

const loadServiceWorker = ({ cachedResponse, networkResponse } = {}) => {
  const listeners = {};
  const cache = {
    addAll: vi.fn().mockResolvedValue(undefined),
    put: vi.fn().mockResolvedValue(undefined),
  };
  const context = {
    URL,
    Response,
    caches: {
      open: vi.fn().mockResolvedValue(cache),
      keys: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue(true),
      match: vi.fn().mockResolvedValue(cachedResponse),
    },
    fetch: vi.fn().mockResolvedValue(networkResponse || new Response('network')),
    self: {
      location: { origin: 'https://app.example' },
      clients: { claim: vi.fn() },
      skipWaiting: vi.fn(),
      addEventListener: (type, handler) => { listeners[type] = handler; },
    },
  };
  runInNewContext(readProjectFile('public/sw.js'), context);
  return { context, listeners };
};

describe('PWA browser runtime contract', () => {
  it('does not intercept cross-origin API requests', () => {
    const { listeners } = loadServiceWorker();
    const event = {
      request: { method: 'GET', mode: 'cors', url: 'https://api.example/data' },
      respondWith: vi.fn(),
    };

    listeners.fetch(event);

    expect(event.respondWith).not.toHaveBeenCalled();
  });

  it('uses the network response for the web manifest instead of stale cached HTML', async () => {
    const cachedResponse = new Response('<!doctype html><title>stale</title>');
    const networkResponse = new Response('{"name":"Fund Tracker Pro"}', {
      headers: { 'Content-Type': 'application/manifest+json' },
    });
    const { listeners } = loadServiceWorker({ cachedResponse, networkResponse });
    let responsePromise;
    const event = {
      request: { method: 'GET', mode: 'cors', url: 'https://app.example/manifest.json' },
      respondWith: vi.fn(value => { responsePromise = value; }),
    };

    listeners.fetch(event);
    const response = await responsePromise;

    expect(await response.text()).toBe('{"name":"Fund Tracker Pro"}');
  });

  it('cleans up an existing localhost worker instead of registering another one', async () => {
    const indexHtml = readProjectFile('index.html');
    const scripts = [...indexHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
      .map(match => match[1])
      .filter(script => script.includes('serviceWorker'));
    const unregister = vi.fn().mockResolvedValue(true);
    const register = vi.fn().mockResolvedValue({ scope: 'http://localhost:5173/' });
    const deleteCache = vi.fn().mockResolvedValue(true);
    const loadHandlers = [];
    const context = {
      Promise,
      caches: {
        keys: vi.fn().mockResolvedValue(['fund-tracker-v4', 'unrelated-cache']),
        delete: deleteCache,
      },
      navigator: {
        serviceWorker: {
          controller: null,
          getRegistrations: vi.fn().mockResolvedValue([{ unregister }]),
          register,
        },
      },
      sessionStorage: {
        getItem: vi.fn().mockReturnValue(null),
        removeItem: vi.fn(),
        setItem: vi.fn(),
      },
      window: {
        location: {
          hostname: 'localhost',
          protocol: 'http:',
          reload: vi.fn(),
        },
        addEventListener: (_type, handler) => loadHandlers.push(handler),
      },
      console: { error: vi.fn(), log: vi.fn() },
    };

    expect(scripts).toHaveLength(1);
    runInNewContext(scripts[0], context);
    await Promise.all(loadHandlers.map(handler => handler()));
    await new Promise(resolvePromise => setTimeout(resolvePromise, 0));

    expect(register).not.toHaveBeenCalled();
    expect(unregister).toHaveBeenCalledOnce();
    expect(deleteCache).toHaveBeenCalledWith('fund-tracker-v4');
    expect(deleteCache).not.toHaveBeenCalledWith('unrelated-cache');
  });

  it('declares an explicit favicon backed by an existing PWA icon', () => {
    const indexHtml = readProjectFile('index.html');

    expect(indexHtml).toContain('rel="icon"');
    expect(indexHtml).toContain('href="/icon-192.png"');
  });

  it('serves critical PWA assets with a byte-exact Content-Length in Vite', async () => {
    const viteConfig = await import('../../vite.config.js');

    expect(typeof viteConfig.createPwaAssetMiddleware).toBe('function');

    const headers = new Map();
    let body = null;
    const next = vi.fn();
    const response = {
      statusCode: 0,
      setHeader: (name, value) => headers.set(name.toLowerCase(), String(value)),
      end: value => { body = Buffer.from(value || ''); },
    };
    viteConfig.createPwaAssetMiddleware(root)(
      { method: 'GET', url: '/manifest.json?test=1' },
      response,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(200);
    expect(Number(headers.get('content-length'))).toBe(body.byteLength);
    expect(() => JSON.parse(body.toString('utf8'))).not.toThrow();
  });
});
