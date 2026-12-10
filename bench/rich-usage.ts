/**
 * 题面文本渲染守卫：防止 `<RichText>` / `plainRich()` 漏改（docs/rich-text-work-plan.md §5 风险表）。
 *
 * 背景：P1 替换 15 处时漏了练习页题干（`Practice.svelte`），线上表现为题干里出现
 * `[!image:https://…` 原文而不是图片。人工清单查不出这种遗漏，只能靠静态扫描。
 *
 * 规则：
 *   - 只看「文本节点里的插值」`{…}`，跳过标签属性（`text={item.stem}` 是合法的）、
 *     跳过块指令（`{#if …}` / `{:else}` / `{@const …}`）；
 *   - 表达式里出现题面字段（stem / description / explanation / option_explanations …）
 *     且没有 `plainRich(`，即视为裸渲染 —— 做题页该用 `<RichText>`，列表该用 `plainRich()`；
 *   - 脚本块（`<script>`）里的模板字符串不算。
 *
 * 运行：node bench/rich-usage.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const SRC = join(ROOT, 'web', 'src');

/** 需要富文本渲染的字段名（后缀匹配，`item.option_explanations[id]` 也算）。 */
const FIELDS = ['stem', 'description', 'explanation', 'option_explanations', 'question_explanation'];
const FIELD_RE = new RegExp(`\\b(${FIELDS.join('|')})\\b`);

type Hit = { file: string; line: number; snippet: string };

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.svelte')) out.push(full);
  }
  return out;
}

/** 去掉 <script> / <style> 与标签，只留模板里的文本内容，长度保持不变（方便回算行号）。 */
function maskMarkup(source: string): string {
  const blank = (text: string): string => text.replace(/[^\n]/g, ' ');
  return source
    .replace(/<script\b[\s\S]*?<\/script>/gi, blank)
    .replace(/<style\b[\s\S]*?<\/style>/gi, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<[^>]*>/g, blank);
}

function scan(file: string): Hit[] {
  const source = readFileSync(file, 'utf8');
  const text = maskMarkup(source);
  const hits: Hit[] = [];
  const re = /\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const expr = match[1] ?? '';
    // 块指令 / 注释 / 纯数字，不是输出表达式
    if (/^\s*[#:/@!]/.test(expr)) continue;
    if (!FIELD_RE.test(expr)) continue;
    if (/\bplainRich\s*\(/.test(expr)) continue;
    if (/\bhasRich\s*\(/.test(expr)) continue;
    const line = text.slice(0, match.index).split('\n').length;
    hits.push({
      file: relative(ROOT, file).replaceAll('\\', '/'),
      line,
      snippet: source.split('\n')[line - 1]?.trim() ?? '',
    });
  }
  return hits;
}

const hits = walk(SRC, []).flatMap(scan);

if (hits.length > 0) {
  console.error('✗ 发现未走富文本渲染的题面字段：');
  for (const hit of hits) {
    console.error(`  ${hit.file}:${hit.line}`);
    console.error(`    ${hit.snippet.slice(0, 160)}`);
  }
  console.error('\n做题页用 <RichText text={…} />，列表 / 预览用 {plainRich(…)}。');
  process.exit(1);
}

console.log('✓ 题面字段渲染检查通过（无裸插值）');
