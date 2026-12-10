import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [svelte()],
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8787' } },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        // 公式排版引擎固定成 math-*.js：只有题面出现 `$` 时才下载，
        // 也让 bench/size.ts 能按前缀给它单列预算（96 KB）。
        manualChunks: { math: ['temml'] },
      },
    },
  },
});
