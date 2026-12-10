/**
 * 题面富文本：把一段纯文本拆成「文字 / 图片 / 公式」三种段。
 *
 * 约定（见 docs/image-embed-options.md、docs/math-authoring-guide.md）：
 *   - 图片：`[!image:https://…|alt|thumb]`，只接受 https，非法 token 原样留在文字里；
 *   - 行内公式：`$…$`，**不跨行**，结束 `$` 后不能紧跟数字（避让「$5 到 $10」这类货币）；
 *   - 块级公式：`$$…$$`，可跨行；
 *   - `\[` 与 `\$` 是转义，渲染成字面量 `[` 与 `$`。
 *
 * 前后端共用：前端渲染用 parseRich，列表 / 导入预览用 plainRich，两边同一套规则，不会漂。
 */

export type RichSegment =
  | { kind: 'text'; text: string }
  | { kind: 'image'; src: string; alt: string; thumb: string }
  | { kind: 'math'; tex: string; display: boolean };

export const RICH_LIMITS = {
  /** 单条文本（题干 / 选项 / 解析）最多几张图，超出按原文显示。 */
  images: 12,
  /** 单条文本最多几个公式。 */
  math: 30,
  /** 单条公式的最大字符数。 */
  tex: 2000,
  /** 图片 URL 的最大长度。 */
  url: 2048,
  /** 图注最大长度（超出截断，不算非法）。 */
  alt: 120,
} as const;

/** 列表 / 导入预览里的占位符：让人一眼看出「这题有图 / 有公式」。 */
export const IMAGE_PLACEHOLDER = '［图］';
export const MATH_PLACEHOLDER = '［式］';

const IMAGE_OPEN = '[!image:';

function isSpace(ch: string | undefined): boolean {
  return ch === undefined || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\u3000';
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9';
}

/** 只接受绝对 https 地址；`javascript:` / `data:` / 协议相对地址一律拒绝。 */
export function isImageUrl(value: string): boolean {
  if (!value || value.length > RICH_LIMITS.url) return false;
  return /^https:\/\/[^\s<>"']+$/i.test(value);
}

type InlineMath = { tex: string; end: number };
type BlockMath = InlineMath;
type ImageToken = { src: string; alt: string; thumb: string; end: number };

function readInlineMath(text: string, start: number): InlineMath | null {
  const next = text[start + 1];
  if (isSpace(next)) return null; // `$ ` 不是公式开头（价格、口语）
  let index = start + 1;
  while (index < text.length) {
    const ch = text[index];
    if (ch === '\n') return null; // 行内公式必须写在同一行
    if (ch === '\\') {
      index += 2; // 跳过 \$ 之类的转义，反斜杠原样留给 TeX
      continue;
    }
    if (ch === '$') {
      if (isSpace(text[index - 1])) return null;
      if (isDigit(text[index + 1])) return null; // 结束符后接数字 → 更像货币
      const tex = text.slice(start + 1, index);
      if (!tex || tex.length > RICH_LIMITS.tex) return null;
      return { tex, end: index + 1 };
    }
    index += 1;
  }
  return null;
}

function readBlockMath(text: string, start: number): BlockMath | null {
  let index = start + 2;
  while (index < text.length) {
    if (text[index] === '$' && text[index + 1] === '$') {
      const tex = text.slice(start + 2, index).trim();
      if (!tex || tex.length > RICH_LIMITS.tex) return null;
      return { tex, end: index + 2 };
    }
    index += 1;
  }
  return null;
}

function readImage(text: string, start: number): ImageToken | null {
  const close = text.indexOf(']', start + IMAGE_OPEN.length);
  if (close === -1) return null;
  const raw = text.slice(start + IMAGE_OPEN.length, close);
  if (raw.includes('\n')) return null;
  const parts = raw.split('|');
  if (parts.length > 3) return null;
  const src = (parts[0] ?? '').trim();
  if (!isImageUrl(src)) return null;
  const alt = (parts[1] ?? '').trim().slice(0, RICH_LIMITS.alt);
  const thumbRaw = (parts[2] ?? '').trim();
  return { src, alt, thumb: isImageUrl(thumbRaw) ? thumbRaw : '', end: close + 1 };
}

/** 纯文本 → 分段。非法 token 不会丢内容，会原样回到 text 段。 */
export function parseRich(input: string): RichSegment[] {
  const segments: RichSegment[] = [];
  let buffer = '';
  let images = 0;
  let formulas = 0;

  const flush = () => {
    if (buffer) {
      segments.push({ kind: 'text', text: buffer });
      buffer = '';
    }
  };

  let index = 0;
  while (index < input.length) {
    const ch = input[index] as string;

    if (ch === '\\') {
      const next = input[index + 1];
      if (next === '[' || next === '$') {
        buffer += next;
        index += 2;
        continue;
      }
      buffer += ch;
      index += 1;
      continue;
    }

    if (ch === '$') {
      const block = input.startsWith('$$', index);
      const token = block ? readBlockMath(input, index) : readInlineMath(input, index);
      if (token && formulas < RICH_LIMITS.math) {
        flush();
        segments.push({ kind: 'math', tex: token.tex, display: block });
        formulas += 1;
        index = token.end;
        continue;
      }
      // 非法 / 超上限：把 `$` 当普通字符，后面的内容继续解析
      buffer += ch;
      index += 1;
      continue;
    }

    if (input.startsWith(IMAGE_OPEN, index)) {
      const token = readImage(input, index);
      if (token && images < RICH_LIMITS.images) {
        flush();
        segments.push({ kind: 'image', src: token.src, alt: token.alt, thumb: token.thumb });
        images += 1;
        index = token.end;
        continue;
      }
      buffer += IMAGE_OPEN;
      index += IMAGE_OPEN.length;
      continue;
    }

    buffer += ch;
    index += 1;
  }

  flush();
  return segments;
}

/** 列表 / 导入预览用：图片 → ［图］，行内公式保留源码（还能被搜索到），块级 → ［式］。 */
export function plainRich(input: string): string {
  return parseRich(input)
    .map((segment) => {
      if (segment.kind === 'text') return segment.text;
      if (segment.kind === 'image') return IMAGE_PLACEHOLDER;
      return segment.display ? MATH_PLACEHOLDER : '$' + segment.tex + '$';
    })
    .join('');
}

/** 这段文本里有没有公式：决定要不要懒加载排版引擎，别在登录页也下一遍。 */
export function hasMath(segments: RichSegment[]): boolean {
  return segments.some((segment) => segment.kind === 'math');
}

/** 这段文本里有没有图片或公式：编辑器据此决定要不要显示预览。 */
export function hasRich(input: string): boolean {
  return parseRich(input).some((segment) => segment.kind !== 'text');
}

/** 编辑器插入的三种 token。 */
export type RichKind = 'image' | 'inline' | 'block';

export type Insertion = {
  /** 替换后的完整文本 */
  value: string;
  /** 插入后应选中的起点 */
  start: number;
  /** 插入后应选中的终点 */
  end: number;
};

const INSERT_TOKENS: Record<RichKind, { prefix: string; selected: string; suffix: string }> = {
  image: { prefix: '[!image:', selected: 'https://', suffix: '|图注]' },
  inline: { prefix: '$', selected: 'x^2', suffix: '$' },
  block: { prefix: '$$\n', selected: '\\frac{a}{b}', suffix: '\n$$' },
};

/**
 * 在 `[start, end)` 处插入 token，返回新值与需要选中的区间。
 * 块级公式会补齐前后换行，避免粘在一句话中间导致解析不到。
 */
export function insertRich(value: string, start: number, end: number, kind: RichKind): Insertion {
  const from = Math.max(0, Math.min(start, value.length));
  const to = Math.max(from, Math.min(end, value.length));
  const before = value.slice(0, from);
  const after = value.slice(to);

  let { prefix, selected, suffix } = INSERT_TOKENS[kind];

  if (kind === 'block') {
    if (before && !before.endsWith('\n')) prefix = '\n' + prefix;
    if (after && !after.startsWith('\n')) suffix = suffix + '\n';
  }

  const caret = before.length + prefix.length;
  return {
    value: before + prefix + selected + suffix + after,
    start: caret,
    end: caret + selected.length,
  };
}

/**
 * 把 Overleaf / MathType 常见的 `\[…\]`、`\(…\)` 归一成本项目的 `$$…$$`、`$…$`。
 * 只做字符串替换，不判断语义；没有可替换内容时原样返回（调用方据此决定是否接管粘贴）。
 */
export function normalizeMathDelimiters(input: string): string {
  if (!input.includes('\\(') && !input.includes('\\[')) return input;
  return input
    .replace(/\\\[([\s\S]*?)\\\]/g, (_match, body: string) => '$$\n' + body.trim() + '\n$$')
    .replace(/\\\(([\s\S]*?)\\\)/g, (_match, body: string) => '$' + body + '$');
}

// ---------------------------------------------------------------- 导入自检

/** 导入时的一条「写法提醒」：不阻断导入，作为非致命 issue 显示在预览里。 */
export type RichIssue = { field: string; message: string };

/** 提示里回显的公式片段长度：长公式截断，避免一条通知占满屏幕。 */
const TEX_SNIPPET = 24;
/** 单条文本最多报几条，避免一题的十个公式刷屏。 */
const LINT_LIMIT = 8;

/** 数 needle 出现次数，且跳过被 `\` 转义的（`\[!image:…]` 是作者在讲语法，不是 token）。 */
function countUnescaped(haystack: string, needle: string): number {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    let backslashes = 0;
    for (let i = index - 1; i >= 0 && haystack[i] === '\\'; i -= 1) backslashes += 1;
    if (backslashes % 2 === 0) count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

function snippet(tex: string): string {
  const flat = tex.replace(/\s+/g, ' ').trim();
  return flat.length > TEX_SNIPPET ? flat.slice(0, TEX_SNIPPET) + '…' : flat;
}

/** 花括号 / `\left…\right` / `\begin…\end` 三项最常踩的坑，不需要排版引擎就能判断。 */
function lintTex(tex: string): string[] {
  const messages: string[] = [];

  let depth = 0;
  let broken = false;
  for (let index = 0; index < tex.length; index += 1) {
    const ch = tex[index];
    if (ch === '\\') {
      index += 1; // 跳过 \{ \} 之类的转义
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth < 0) broken = true;
    }
  }
  if (broken || depth !== 0) messages.push('公式里的花括号不成对：' + snippet(tex));

  // 用 `(?!`[a-zA-Z])` 排除 \leftarrow / \rightarrow 这类同前缀命令
  const left = [...tex.matchAll(/\\left(?![a-zA-Z])/g)].length;
  const right = [...tex.matchAll(/\\right(?![a-zA-Z])/g)].length;
  if (left !== right) messages.push('\\left 与 \\right 数量不一致（' + left + ' : ' + right + '）：' + snippet(tex));

  const begins = [...tex.matchAll(/\\begin\{([^{}]*)\}/g)].map((match) => match[1] ?? '');
  const ends = [...tex.matchAll(/\\end\{([^{}]*)\}/g)].map((match) => match[1] ?? '');
  const same = begins.length === ends.length && begins.every((name, index) => name === ends[index]);
  if (!same) {
    messages.push('\\begin 与 \\end 不成对（' + (begins.join(',') || '无') + ' / ' + (ends.join(',') || '无') + '）：' + snippet(tex));
  }

  return messages;
}

/**
 * 题面语法自检（导入时用）。
 *
 * 只查「不依赖排版引擎就能判定」的写法问题：图片 token 合法性、`\[…\]` 这类外来定界符、
 * 花括号与环境的配对。真正的 TeX 语义错误仍然只有渲染时才知道（Temml 会输出红字），
 * 所以这里的结果一律是**非致命提醒**，不拦导入。
 */
export function lintRich(input: string, field = '题面'): RichIssue[] {
  const issues: RichIssue[] = [];
  const seen = new Set<string>();
  const add = (message: string): void => {
    if (seen.has(message) || issues.length >= LINT_LIMIT) return;
    seen.add(message);
    issues.push({ field, message });
  };

  const segments = parseRich(input);

  // 大小写不敏感：`[!Image:` 同样解析不出来，应该提醒而不是静默留在正文里
  const rawImages = countUnescaped(input.toLowerCase(), IMAGE_OPEN);
  const images = segments.filter((segment) => segment.kind === 'image').length;
  if (rawImages > images) {
    add((rawImages - images) + ' 个图片 token 没被识别：地址必须以 https:// 开头、整段用 ] 收尾、不能换行');
  }

  if (/\\\[[\s\S]*?\\\]/.test(input)) add('用了 \\[…\\] 定界符，本仓库只认 $$…$$（编辑页粘贴会自动转换，导入不会）');
  if (/\\\([\s\S]*?\\\)/.test(input)) add('用了 \\(…\\) 定界符，本仓库只认 $…$（编辑页粘贴会自动转换，导入不会）');

  // 未闭合的块级公式会整段留在文本里，作者看到的是「$$」原文
  if (segments.some((segment) => segment.kind === 'text' && segment.text.includes('$$'))) {
    add('有未闭合的块级公式：$$ 必须成对，且中间不能是空的');
  }

  for (const segment of segments) {
    if (segment.kind !== 'math') continue;
    for (const message of lintTex(segment.tex)) add(message);
  }

  return issues;
}
