/**
 * 产物体积预算（GOAL.md）：首包 JS ≤ 120 KB gzip，单路由 chunk ≤ 40 KB。
 * 第三方懒加载块（公式排版引擎）单列预算：它只有题目出现 `$` 时才下载，不该按路由包卡 40 KB。
 * 运行：node bench/size.ts（需先 npm run build -w web）
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = join(HERE, '..', 'web', 'dist');
const ASSETS = join(DIST, 'assets');

const INITIAL_BUDGET = 120 * 1024;
const CHUNK_BUDGET = 40 * 1024;
/** 按 chunk 名前缀放宽的预算：Temml 实测约 57 KB gzip，留 40% 余量。 */
const VENDOR_BUDGET: Record<string, number> = { 'math-': 96 * 1024 };

const budgetFor = (name: string, isInitial: boolean): number => {
  if (isInitial) return INITIAL_BUDGET;
  for (const [prefix, limit] of Object.entries(VENDOR_BUDGET)) {
    if (name.startsWith(prefix)) return limit;
  }
  return CHUNK_BUDGET;
};

const files = readdirSync(ASSETS).filter((name) => name.endsWith('.js'));
const rows = files.map((name) => {
  const raw = readFileSync(join(ASSETS, name));
  return { name, raw: raw.length, gzip: gzipSync(raw).length };
});
rows.sort((a, b) => b.gzip - a.gzip);

const initial = rows.find((row) => row.name.startsWith('index-'));
if (!initial) {
  console.error('FAIL: 找不到入口 chunk（index-*.js），先构建');
  process.exit(1);
}

for (const row of rows) {
  const kb = (row.gzip / 1024).toFixed(1);
  const isInitial = row === initial;
  const budget = budgetFor(row.name, isInitial);
  const status = row.gzip <= budget ? 'ok' : 'OVER';
  const label = isInitial ? '入口  ' : row.name.startsWith('math-') ? '引擎  ' : '分包  ';
  console.log(label + row.name.padEnd(34) + kb.padStart(7) + ' KB gzip  ' + status);
}

const html = statSync(join(DIST, 'index.html')).size;
console.log('HTML  index.html'.padEnd(42) + (html / 1024).toFixed(1).padStart(7) + ' KB');

let failed = false;
if (initial.gzip > INITIAL_BUDGET) {
  console.error('FAIL: 首包 ' + (initial.gzip / 1024).toFixed(1) + ' KB > 120 KB');
  failed = true;
}
const overChunks = rows.filter((row) => row !== initial && row.gzip > budgetFor(row.name, false));
if (overChunks.length) {
  console.error(
    'FAIL: ' +
      overChunks
        .map((row) => row.name + ' ' + (row.gzip / 1024).toFixed(1) + ' KB > ' + (budgetFor(row.name, false) / 1024).toFixed(0) + ' KB')
        .join(', '),
  );
  failed = true;
}
if (failed) process.exit(1);
console.log('PASS: 体积在预算内');
