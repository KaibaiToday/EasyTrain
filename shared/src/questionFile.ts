/**
 * 题库文件解析：把「题库模板.json」的中文格式（也兼容旧的英文键格式与 CSV）
 * 归一成入库形态。
 *
 * 唯一的约定分界：**文件层用字母（A/B/C…）标识答案，存储层用选项位置 id（"1".."n"）**。
 * 字母 → id 的翻译只在这里发生，路由与前端都不再各自处理，避免两边口径漂移。
 */

import { lintRich } from './rich';

export const QTYPES = ['单选题', '多选题', '判断题', '填空题'] as const;
export type QType = (typeof QTYPES)[number];

/** 选项字母表，与 domain.LETTERS 保持一致（这里不 import 以避免解析脚本的扩展名依赖）。 */
const LETTERS = 'ABCDEFGH';

export type FileOption = { description: string; explanation: string };

export type ParsedQuestion = {
  stem: string;
  qtype: QType;
  module: string;
  difficulty: string;
  /** 题目级整体解析（模板里的「总解析」）。 */
  explanation: string;
  options: FileOption[];
  /** 选项位置 id（"1".."n"）；填空题存的是答案文本单元素数组。 */
  answer: string[];
  /** 模板里的「题号」，仅用于 update 模式；新增时忽略。 */
  refId: number;
};

export type ParseIssue = {
  /** 条目在文件里的序号（从 1 开始）；文件级错误为 0。 */
  index: number;
  field: string;
  message: string;
  /** true = 该条被丢弃；false = 已导入但需要留意。 */
  fatal: boolean;
};

export type ParseResult = {
  items: ParsedQuestion[];
  issues: ParseIssue[];
  /** 文件里实际读到的条目数（含被丢弃的）。 */
  received: number;
};

const JUDGE_TRUE = ['正确', '对', '是', '真', '√', '✓', 'T', 'TRUE', 'Y', 'YES', 'A', '1'];
const JUDGE_FALSE = ['错误', '错', '否', '假', '×', '✗', 'F', 'FALSE', 'N', 'NO', 'B', '2'];

const TYPE_ALIASES: Record<string, QType> = {
  单选: '单选题',
  单选题: '单选题',
  单项选择: '单选题',
  单项选择题: '单选题',
  single: '单选题',
  radio: '单选题',
  多选: '多选题',
  多选题: '多选题',
  多项选择: '多选题',
  多项选择题: '多选题',
  multiple: '多选题',
  checkbox: '多选题',
  判断: '判断题',
  判断题: '判断题',
  是非题: '判断题',
  judge: '判断题',
  boolean: '判断题',
  填空: '填空题',
  填空题: '填空题',
  blank: '填空题',
  fill: '填空题',
};

const STEM_KEYS = ['题干', '题目', 'stem', 'title', 'question'];
const TYPE_KEYS = ['题型', '类型', 'qtype', 'type'];
const MODULE_KEYS = ['模块', '类别', '分类', 'module', 'category'];
const DIFFICULTY_KEYS = ['难度', 'difficulty', 'level'];
const EXPLANATION_KEYS = ['总解析', '解析', 'explanation', 'analysis'];
const OPTION_KEYS = ['选项', 'options', 'choices'];
const ANSWER_KEYS = ['答案', 'answer', 'answers', 'key'];
const ID_KEYS = ['题号', 'id', 'no', 'number'];
const OPTION_TEXT_KEYS = ['内容', '选项内容', 'description', 'text', 'label', 'value'];
const OPTION_EXPLANATION_KEYS = ['解析', '说明', 'explanation', 'analysis'];

/** 顶层数组键：模板是「题目」，也接受常见的几种写法。 */
const LIST_KEYS = ['题目', '题目列表', 'questions', 'items', 'data', 'list'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 按别名取字段：先精确匹配，再忽略大小写。模板里的键都是中文，别名表足够覆盖。 */
function pick(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (key in row && row[key] !== undefined && row[key] !== null) return row[key];
  }
  const lowered = new Map(Object.keys(row).map((key) => [key.trim().toLowerCase(), key]));
  for (const key of keys) {
    const actual = lowered.get(key.toLowerCase());
    if (actual !== undefined) return row[actual];
  }
  return undefined;
}

function text(value: unknown): string {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

/** 去掉空白与常见括号，用于「答案填选项原文」时的宽松匹配。 */
function loose(value: string): string {
  return value.replace(/\s+/g, '').replace(/[（）()【】[\]]/g, '').toLowerCase();
}

function normalizeType(value: unknown): QType {
  const raw = text(value);
  if (!raw) return '单选题';
  return TYPE_ALIASES[raw] ?? TYPE_ALIASES[raw.toLowerCase()] ?? (QTYPES.includes(raw as QType) ? (raw as QType) : '单选题');
}

function normalizeOptions(value: unknown): FileOption[] {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  const options: FileOption[] = [];
  for (const item of list) {
    if (item === undefined || item === null) continue;
    if (typeof item === 'string' || typeof item === 'number') {
      const description = text(item);
      if (description) options.push({ description, explanation: '' });
      continue;
    }
    if (!isRecord(item)) continue;
    const description = text(pick(item, OPTION_TEXT_KEYS));
    if (!description) continue;
    options.push({ description, explanation: text(pick(item, OPTION_EXPLANATION_KEYS)) });
  }
  return options;
}

/** 判断词转下标：0=正确，1=错误。 */
function judgeIndex(value: string): number | null {
  const upper = value.trim().toUpperCase();
  if (JUDGE_TRUE.includes(upper)) return 0;
  if (JUDGE_FALSE.includes(upper)) return 1;
  return null;
}

function matchContent(value: string, options: FileOption[]): number {
  const target = loose(value);
  if (!target) return -1;
  return options.findIndex((option) => loose(option.description) === target);
}

/**
 * 单个 token 转 0 起算下标：
 * -1 = 超出选项范围，null = 完全无法识别。
 */
function tokenIndex(token: string, options: FileOption[], qtype: QType): number | null {
  const value = token.trim();
  if (!value) return null;

  if (qtype === '判断题') {
    const judged = judgeIndex(value);
    if (judged !== null) return judged;
  }

  if (value.length === 1 && /[A-Ha-h]/.test(value)) {
    const index = value.toUpperCase().charCodeAt(0) - 65;
    return index < options.length ? index : -1;
  }

  if (/^\d+$/.test(value)) {
    const index = Number(value) - 1;
    return index >= 0 && index < options.length ? index : -1;
  }

  const matched = matchContent(value, options);
  return matched >= 0 ? matched : null;
}

/** 数组形态的答案：逐项展开（"AC" 也算两个字母），有内容原文时优先按原文匹配。 */
function tokensFromArray(values: unknown[]): string[] {
  const tokens: string[] = [];
  for (const value of values) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'number') {
      tokens.push(String(value));
      continue;
    }
    const item = text(value);
    if (!item) continue;
    if (/^[A-Ha-h]+$/.test(item)) {
      tokens.push(...item.split(''));
      continue;
    }
    tokens.push(item);
  }
  return tokens;
}

/** 字符串形态的答案：先整体判断（"ACD" / "1,3" / 原文），再按分隔符拆。 */
function tokensFromString(value: string, options: FileOption[]): string[] {
  const item = value.trim();
  if (!item) return [];
  // 允许 "A C D" 这种带空格的字母串
  if (/^[A-Ha-h\s]+$/.test(item)) return item.replace(/\s+/g, '').split('');
  if (/^\d+(\s*[,，、;；/]\s*\d+)*$/.test(item)) return item.split(/[,，、;；/\s]+/).filter(Boolean);
  // 整串就是某个选项的原文（原文里可能带逗号或空格），必须先于拆分尝试
  if (matchContent(item, options) >= 0) return [item];
  // 只按分隔符拆，不按空格拆：选项原文里的空格（"1 mol 任何物质……"）不能被切开
  return item.split(/[,，、;；/]+/).map((part) => part.trim()).filter(Boolean);
}

function resolveAnswer(
  qtype: QType,
  raw: unknown,
  options: FileOption[],
): { ids: string[] } | { error: string } {
  if (qtype === '填空题') {
    const value = Array.isArray(raw)
      ? raw.map((item) => text(item)).filter(Boolean).join(' ')
      : raw === undefined || raw === null
        ? ''
        : String(raw).trim();
    if (!value) return { error: '缺少答案' };
    return { ids: [value] };
  }

  const tokens =
    raw === undefined || raw === null
      ? []
      : Array.isArray(raw)
        ? tokensFromArray(raw)
        : typeof raw === 'number'
          ? [String(raw)]
          : tokensFromString(String(raw), options);

  if (!tokens.length) return { error: '缺少答案' };

  const indexes = new Set<number>();
  for (const token of tokens) {
    const index = tokenIndex(token, options, qtype);
    if (index === null) return { error: '无法识别的答案「' + token + '」，可填字母、1 起算序号或选项原文' };
    if (index < 0) return { error: '答案「' + token + '」超出选项范围（共 ' + options.length + ' 项）' };
    indexes.add(index);
  }

  // 多选题只答一个选项虽然少见，但不丢数据：按原样入库，交给人工复核。
  if (qtype === '单选题' && indexes.size > 1) return { error: '单选题只能有一个答案' };

  return { ids: [...indexes].sort((a, b) => a - b).map((index) => String(index + 1)) };
}

/** 从任意顶层形态里取出题目数组；忽略 `_说明` / `_字段` 等说明键。 */
export function questionsOf(raw: unknown): { list: unknown[]; error?: string } {
  if (Array.isArray(raw)) return { list: raw };
  if (isRecord(raw)) {
    for (const key of LIST_KEYS) {
      const value = pick(raw, [key]);
      if (Array.isArray(value)) return { list: value };
    }
    return { list: [], error: '没有找到题目数组：顶层应形如 { "题目": [ … ] } 或直接是数组' };
  }
  return { list: [], error: '内容不是 JSON 对象或数组' };
}

/** 解析一份题库文件。逐条归一，失败的条目进 issues 但不会中断整批。 */
export function parseQuestionFile(raw: unknown): ParseResult {
  const { list, error } = questionsOf(raw);
  const issues: ParseIssue[] = [];
  if (error) {
    return { items: [], issues: [{ index: 0, field: '文件', message: error, fatal: true }], received: 0 };
  }

  const items: ParsedQuestion[] = [];
  const seen = new Map<string, number>();

  list.forEach((entry, position) => {
    const index = position + 1;
    if (!isRecord(entry)) {
      issues.push({ index, field: '条目', message: '不是对象，已跳过', fatal: true });
      return;
    }

    const stem = text(pick(entry, STEM_KEYS));
    if (!stem) {
      issues.push({ index, field: '题干', message: '缺少题干，已跳过', fatal: true });
      return;
    }

    const qtype = normalizeType(pick(entry, TYPE_KEYS));
    let options = qtype === '填空题' ? [] : normalizeOptions(pick(entry, OPTION_KEYS));

    // 判断题允许不写选项：默认就是「正确 / 错误」两项，只有解析需要人工补。
    if (qtype === '判断题' && options.length === 0) {
      options = [
        { description: '正确', explanation: '' },
        { description: '错误', explanation: '' },
      ];
    }

    if ((qtype === '单选题' || qtype === '多选题') && options.length < 2) {
      issues.push({ index, field: '选项', message: qtype + '至少需要两个选项，已跳过', fatal: true });
      return;
    }
    if (qtype === '判断题' && options.length !== 2) {
      issues.push({ index, field: '选项', message: '判断题需要正好两个选项，已跳过', fatal: true });
      return;
    }

    const resolved = resolveAnswer(qtype, pick(entry, ANSWER_KEYS), options);
    if ('error' in resolved) {
      issues.push({ index, field: '答案', message: resolved.error + '，已跳过', fatal: true });
      return;
    }

    // 题干重复不丢数据：模板约定「导入只做新增」，重复是否跳过由 onDuplicate 决定。
    const duplicate = seen.get(stem);
    if (duplicate) {
      issues.push({
        index,
        field: '题干',
        message: '与第 ' + duplicate + ' 条题干相同（选择「跳过题干相同的题」可自动去重）',
        fatal: false,
      });
    } else {
      seen.set(stem, index);
    }

    const explanation = text(pick(entry, EXPLANATION_KEYS));

    // 题面富文本自检：图片 token / 公式写法有问题时给非致命提醒，照常导入。
    // 只做静态检查，不引 Temml（那会让 Worker 包体 +190 KB），渲染期错误靠编辑页预览兜底。
    const richFields: { field: string; value: string }[] = [
      { field: '题干', value: stem },
      { field: '解析', value: explanation },
    ];
    options.forEach((option, position) => {
      const letter = LETTERS[position] ?? String(position + 1);
      if (option.description) richFields.push({ field: '选项 ' + letter, value: option.description });
      if (option.explanation) richFields.push({ field: '选项 ' + letter + ' 解析', value: option.explanation });
    });
    for (const { field, value } of richFields) {
      for (const issue of lintRich(value, field)) {
        issues.push({ index, field: issue.field, message: issue.message, fatal: false });
      }
    }

    items.push({
      stem,
      qtype,
      module: text(pick(entry, MODULE_KEYS)) || '未分组',
      difficulty: text(pick(entry, DIFFICULTY_KEYS)) || '无',
      explanation,
      options,
      answer: resolved.ids,
      refId: Number(pick(entry, ID_KEYS)) || 0,
    });
  });

  return { items, issues, received: list.length };
}

/** 极简 CSV 解析：支持双引号包裹与 "" 转义，足够覆盖题库导出格式。 */
export function parseCsv(text_: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text_.length; index += 1) {
    const char = text_[index];
    if (quoted) {
      if (char === '"') {
        if (text_[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') {
      cell += char;
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => value.trim()));
}

const CSV_OPTION_LETTERS = 'ABCDEFGH';

/**
 * CSV → 与 JSON 完全相同的条目结构，后续走同一个 parseQuestionFile。
 * 按表头名取列，所以新旧两种列顺序都能读。
 */
export function csvToEntries(text_: string): { entries: unknown[]; error?: string } {
  const rows = parseCsv(text_);
  if (rows.length < 2) return { entries: [], error: 'CSV 至少需要表头与一行数据' };
  const headers = (rows[0] as string[]).map((value) => value.replace(/^\uFEFF/, '').trim());

  const entries = rows.slice(1).map((row) => {
    const get = (name: string): string => {
      const index = headers.indexOf(name);
      return index >= 0 ? (row[index] ?? '').trim() : '';
    };
    const options = CSV_OPTION_LETTERS.split('')
      .map((letter) => ({ 内容: get(letter), 解析: get(letter + '解析') }))
      .filter((option) => option.内容);
    return {
      题号: get('题号'),
      题干: get('题干') || get('题目'),
      题型: get('题型'),
      模块: get('模块') || get('类别'),
      难度: get('难度'),
      总解析: get('总解析') || get('解析'),
      选项: options,
      答案: get('答案'),
    };
  });
  return { entries };
}

/** 存储形态 → 文件字母：导出与预览都走它，保证「导出 → 编辑 → 导入」闭环。 */
export function answerToLetters(qtype: string, options: { id: string; description: string }[], answer: string[]): string {
  if (qtype === '填空题') return answer[0] ?? '';
  const index = answer.length ? Number(answer[0]) - 1 : -1;
  if (qtype === '判断题') return index === 0 ? '正确' : index === 1 ? '错误' : '';
  return answer
    .map((id) => {
      const position = options.findIndex((option) => option.id === String(id));
      return position >= 0 ? LETTERS[position] ?? '' : '';
    })
    .filter(Boolean)
    .sort()
    .join('');
}
