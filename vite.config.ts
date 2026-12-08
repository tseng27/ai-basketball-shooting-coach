import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** 建置完成後掃描 dist/，產生帶有完整檔案清單（大小＋雜湊）的 sw.js */
function offlineServiceWorker(): Plugin {
  let outDir = 'dist';
  let root = '.';
  return {
    name: 'ai-coach-offline-sw',
    apply: 'build',
    configResolved(cfg) {
      root = cfg.root;
      outDir = join(cfg.root, cfg.build.outDir);
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(p);
        }
      };
      walk(outDir);
      const kindOf = (u: string) =>
        u.endsWith('.wasm') ? 'wasm'
        : u.endsWith('.task') ? 'model'
        : u.includes('mediapipe/') && u.endsWith('.js') ? 'wasm-loader'
        : u.endsWith('.js') ? 'js'
        : u.endsWith('.css') ? 'css'
        : u.endsWith('.html') ? 'html'
        : u.endsWith('.webmanifest') ? 'manifest'
        : /\.(mp3|m4a|wav|ogg|aac)$/.test(u) ? 'audio'
        : /\.(png|svg|ico|jpg|webp)$/.test(u) ? 'icon'
        : 'other';
      const entries = files
        .map((p) => relative(outDir, p).split(sep).join('/'))
        .filter((u) => u !== 'sw.js' && !u.endsWith('.map'))
        .sort()
        .map((url) => {
          const buf = readFileSync(join(outDir, url));
          return {
            url,
            size: buf.length,
            hash: createHash('sha256').update(buf).digest('hex').slice(0, 16),
            kind: kindOf(url),
          };
        });
      const version = createHash('sha256')
        .update(entries.map((e) => e.url + e.hash).join('|'))
        .digest('hex')
        .slice(0, 12);
      const tpl = readFileSync(join(root, 'sw/sw-template.js'), 'utf8');
      const sw = tpl
        .replace('__CACHE_VERSION__', JSON.stringify(version))
        .replace('__PRECACHE_MANIFEST__', JSON.stringify(entries));
      writeFileSync(join(outDir, 'sw.js'), sw);
      const total = entries.reduce((s, e) => s + e.size, 0);
      console.log(`[sw] 產生 sw.js：${entries.length} 個檔案，${(total / 1e6).toFixed(1)} MB，版本 ${version}`);
    },
  };
}

export default defineConfig({
  base: './',
  build: { target: 'es2020', sourcemap: false },
  plugins: [offlineServiceWorker()],
});
