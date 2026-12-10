/** 判题 / 复习调度 / 过滤：与旧版 async_app.domain 同一套语义。 */

export type Option = { id: string; description: string; explanation: string };
export type Question = {
  id: number;
  stem: string;
  qtype: string;
  module: string;
  difficulty: string;
  explanation: string;
  options: Option[];
  answer: string[];
};

export const TYPES = ['单选题', '多选题', '填空题', '判断题'] as const;
export const LETTERS = 'ABCDEFGH';

export function unpack(row: Record<string, unknown>): Question {
  let data: { options?: unknown; answer?: unknown } = {};
  try {
    data = JSON.parse(String(row.payload ?? '{}')) as typeof data;
  } catch {
    data = {};
  }
  const options: Option[] = [];
  const raw = Array.isArray(data.options) ? data.options : [];
  for (const [index, item] of raw.entries()) {
    const option = item as Partial<Option>;
    const id = String(option.id ?? '').trim();
    options.push({
      // 缺 id 时按位置兜底：前端的 {#each (option.id)} 拿空串当 key，
      // 多个空 id 会让 Svelte 抛 each_key_duplicate，整块题面不渲染（旧 payload / 手工 SQL 都可能缺）。
      id: id || String(index + 1),
      description: String(option.description ?? ''),
      explanation: String(option.explanation ?? ''),
    });
  }
  const qtype = String(row.qtype ?? '单选题');
  let answer = (Array.isArray(data.answer) ? data.answer : []).map(String);
  if (qtype === '填空题') {
    // 旧编辑器将填空答案存成选项 ID。仅在存在匹配选项时按旧格式解读。
    const legacy = options.find((option) => option.id === answer[0]);
    const value = (legacy?.description ?? answer[0] ?? '').trim();
    answer = value ? [value] : [];
  }
  return {
    id: Number(row.id),
    stem: String(row.stem ?? ''),
    qtype,
    module: String(row.module ?? '未分组'),
    difficulty: String(row.difficulty ?? '无'),
    explanation: String(row.explanation ?? ''),
    options: qtype === '填空题' ? [] : options,
    answer,
  };
}

export function grade(question: Question, values: string[]): { userAnswer: string; correct: number } {
  if (question.qtype === '填空题') {
    const answer = values.map((value) => String(value)).join(' ').trim();
    const expected = String(question.answer[0] ?? '').trim();
    return { userAnswer: answer, correct: answer && answer === expected ? 1 : 0 };
  }
  const selected = [...new Set(values.map((value) => String(value).trim()).filter(Boolean))].sort();
  const expected = [...new Set(question.answer.map(String))].sort();
  const correct =
    selected.length > 0 &&
    selected.length === expected.length &&
    selected.every((value, index) => value === expected[index]);
  return { userAnswer: selected.join(','), correct: correct ? 1 : 0 };
}

/**
 * 选项着色状态，与前端 Practice.svelte 的 stateOf 保持同一规则：
 * 正确项一律 correct；多选里没选中的正确项是 missed；只有勾选过的错误项才是 incorrect。
 */
export function optionState(id: string, picked: Set<string>, keys: Set<string>, multiple: boolean): string {
  if (keys.has(id)) return !picked.has(id) && multiple ? 'missed' : 'correct';
  return picked.has(id) ? 'incorrect' : '';
}

export function gradedPayload(question: Question, userAnswer: string, correct: number) {
  const picked = new Set(String(userAnswer ?? '').split(',').filter(Boolean));
  const keys = new Set(question.answer.map(String));
  return {
    correct: Number(correct),
    user_answer: userAnswer,
    answer_ids: question.answer.map(String),
    answer_text: question.qtype === '填空题' ? String(question.answer[0] ?? '') : '',
    question_explanation: question.explanation,
    options: question.options.map((option) => ({
      id: option.id,
      state: optionState(option.id, picked, keys, question.qtype === '多选题'),
      explanation: option.explanation,
    })),
  };
}

/** 选项顺序：random 模式按用户固定顺序，首次随机后落库。 */
export function shuffle<T>(items: T[]): T[] {
  const copy = items.slice();
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    const current = copy[index] as T;
    copy[index] = copy[swap] as T;
    copy[swap] = current;
  }
  return copy;
}

const DEFAULT_EASE = 2.5;
const MIN_EASE = 1.3;

export type ReviewPrevious = {
  interval_days: number;
  ease: number;
  reps: number;
  lapses: number;
} | null;

export function reviewPlan(previous: ReviewPrevious, correct: boolean, day: string) {
  let ease = previous ? Number(previous.ease) : DEFAULT_EASE;
  let interval = previous ? Number(previous.interval_days) : 0;
  let reps = previous ? Number(previous.reps) : 0;
  let lapses = previous ? Number(previous.lapses) : 0;
  if (correct) {
    interval = Math.max(1, Math.round(interval * ease));
    reps += 1;
  } else {
    interval = 1;
    reps = 0;
    lapses += 1;
    ease = Math.max(MIN_EASE, ease - 0.2);
  }
  const due = new Date(day + 'T00:00:00Z');
  due.setUTCDate(due.getUTCDate() + interval);
  return {
    due_date: due.toISOString().slice(0, 10),
    interval_days: interval,
    ease,
    reps,
    lapses,
    last_result: correct ? '1' : '0',
  };
}

export function localDay(now = new Date()): string {
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

export type FilterValues = { search: string; type: string; module: string; difficulty: string };

export function filtersFromQuery(params: URLSearchParams): FilterValues {
  return {
    search: (params.get('search') ?? params.get('query') ?? '').trim(),
    type: (params.get('type') ?? '').trim(),
    module: (params.get('module') ?? '').trim(),
    difficulty: (params.get('difficulty') ?? '').trim(),
  };
}

/** 返回 WHERE 片段与参数；scope=favorites/wrong 走 EXISTS 子查询。 */
export function buildFilters(values: FilterValues, scope: string, owner: number): { where: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (values.search) {
    const like = '%' + values.search + '%';
    // 答案也参与检索：填空题匹配答案文本，选择题匹配正确选项的内容（干扰项不算）。
    // 旧编辑器把填空答案存成选项 id，经选项 join 一并兼容；json_valid 兜底，
    // 避免个别坏 payload 让整页搜索报错。
    clauses.push(
      '(q.stem LIKE ? OR CAST(q.id AS TEXT) LIKE ? OR (json_valid(q.payload) AND EXISTS (' +
        "SELECT 1 FROM json_each(q.payload, '$.answer') AS ans WHERE " +
        "(q.qtype = '填空题' AND ans.value LIKE ?) OR EXISTS (" +
        "SELECT 1 FROM json_each(q.payload, '$.options') AS opt WHERE " +
        "CAST(json_extract(opt.value, '$.id') AS TEXT) = CAST(ans.value AS TEXT) AND " +
        "json_extract(opt.value, '$.description') LIKE ?))))",
    );
    params.push(like, like, like, like);
  }
  if (values.type) {
    clauses.push('q.qtype = ?');
    params.push(values.type);
  }
  if (values.module) {
    clauses.push('q.module = ?');
    params.push(values.module);
  }
  if (values.difficulty) {
    clauses.push('q.difficulty = ?');
    params.push(values.difficulty);
  }
  if (scope === 'favorites') {
    clauses.push('EXISTS (SELECT 1 FROM favorites f WHERE f.question_id = q.id AND f.user_id = ?)');
    params.push(owner);
  } else if (scope === 'wrong') {
    clauses.push('EXISTS (SELECT 1 FROM history h WHERE h.question_id = q.id AND h.user_id = ? AND h.correct = 0)');
    params.push(owner);
  }
  return { where: clauses.length ? ' WHERE ' + clauses.join(' AND ') : '', params };
}

export function answerText(value: string | null | undefined, labels: Record<string, string>): string {
  if (!value) return '未作答';
  const parts = String(value).split(',').filter(Boolean);
  if (!parts.length) return '未作答';
  const rendered = parts.map((part) => labels[part] ?? part);
  if (rendered.length > 1 && rendered.every((item) => item.length === 1 && item >= 'A' && item <= 'E')) {
    return rendered.sort().join('');
  }
  return rendered.join('');
}

export function durationText(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds || 0));
  if (total < 60) return total + ' 秒';
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) return rest ? minutes + ' 分 ' + rest + ' 秒' : minutes + ' 分';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins ? hours + ' 小时 ' + mins + ' 分' : hours + ' 小时';
}