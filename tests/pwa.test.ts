import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = readFileSync(filePath);
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i++) {
    expect(buf[i]).toBe(sig[i]);
  }
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('PWA manifest, icons, and offline service worker', () => {
  it('provides a valid installable Web App Manifest with 192px and 512px PNG icons', () => {
    const manifestPath = resolve(ROOT, 'public/manifest.webmanifest');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(manifest.name).toBe('LightMap');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(Array.isArray(manifest.icons)).toBe(true);

    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
  });

  it('ships genuine 192x192 and 512x512 PNG icons on disk', () => {
    expect(readPngDimensions(resolve(ROOT, 'public/icon-192.png'))).toEqual({
      width: 192,
      height: 192,
    });
    expect(readPngDimensions(resolve(ROOT, 'public/icon-512.png'))).toEqual({
      width: 512,
      height: 512,
    });
  });

  it('configures offline service worker with navigation fallback for Window A and Window B', () => {
    const swPath = resolve(ROOT, 'public/sw.js');
    expect(existsSync(swPath)).toBe(true);
    const swSource = readFileSync(swPath, 'utf8');

    expect(swSource).toContain("addEventListener('install'");
    expect(swSource).toContain("addEventListener('activate'");
    expect(swSource).toContain("addEventListener('fetch'");
    expect(swSource).toContain("request.mode === 'navigate'");
    expect(swSource).toContain("caches.match('./index.html', { ignoreVary: true })");
    expect(swSource).toContain('ignoreVary: true');
  });

  it('links manifest and icons in index.html', () => {
    const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('manifest.webmanifest');
    expect(html).toContain('icon-192.png');
    expect(html).toContain('favicon.svg');
  });
});
