// 确保本地存在未入库的 wrangler.jsonc（资源名 / D1 ID 等私有配置）。
//
//   node worker/scripts/ensure-config.mjs            开发：缺失时从模板生成，占位符只告警
//   node worker/scripts/ensure-config.mjs --strict   部署：占位符未填写直接失败
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// 以脚本所在目录的上一级（worker/）为准，从仓库根目录调用也能用
const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(workerDir, 'wrangler.jsonc');
const template = path.join(workerDir, 'wrangler.example.jsonc');
const strict = process.argv.includes('--strict');

if (!fs.existsSync(target)) {
  if (!fs.existsSync(template)) {
    console.error('找不到 worker/wrangler.example.jsonc，无法生成配置。');
    process.exit(1);
  }
  fs.copyFileSync(template, target);
  console.log('已从模板生成 worker/wrangler.jsonc —— 请填写 Worker 名与 D1 库名 / ID。');
}

const text = fs.readFileSync(target, 'utf8');
const placeholders = [...text.matchAll(/<your-[a-z0-9-]+>/g)].map((match) => match[0]);
if (placeholders.length === 0) process.exit(0);

const list = [...new Set(placeholders)].join(', ');
if (strict) {
  console.error('wrangler.jsonc 里还有未填写的占位符：' + list);
  console.error('部署需要真实的 Worker 名与 D1 ID，填好后再执行。');
  process.exit(1);
}
console.warn('注意：wrangler.jsonc 里还有占位符（' + list + '），本地开发可以跑，但部署前必须填。');
