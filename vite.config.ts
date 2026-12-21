import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Stamps dist/sw.js with the exact built asset list (hashed JS/CSS + static PWA icons/manifest)
 * and a content-derived cache version so the PWA works 100% offline from the very first load.
 */
function pwaPrecachePlugin(): Plugin {
  let outDir = 'dist';

  return {
    name: 'lightmap-pwa-precache',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle(_options, bundle) {
      const swPath = resolve(outDir, 'sw.js');
      if (!existsSync(swPath)) return;

      const precacheSet = new Set<string>([
        './',
        './index.html',
        './manifest.webmanifest',
        './favicon.svg',
        './icon-192.png',
        './icon-512.png',
      ]);

      for (const fileName of Object.keys(bundle)) {
        // Skip source maps and sw.js itself
        if (fileName.endsWith('.map') || fileName === 'sw.js') continue;
        precacheSet.add(`./${fileName}`);
      }

      const urls = Array.from(precacheSet).sort();
      const hash = createHash('sha256').update(urls.join('\n')).digest('hex').slice(0, 10);
      const cacheName = `lightmap-pwa-${hash}`;

      const raw = readFileSync(swPath, 'utf8');
      const stamped = raw
        .replace("'__LIGHTMAP_CACHE_NAME__'", JSON.stringify(cacheName))
        .replace(/\/\*__LIGHTMAP_PRECACHE_URLS__\*\/[\s\S]*?];/, `${JSON.stringify(urls, null, 2)};`);

      writeFileSync(swPath, stamped, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [pwaPrecachePlugin()],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
