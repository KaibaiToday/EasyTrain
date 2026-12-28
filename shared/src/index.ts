import { z } from 'zod';
import { ROLES } from './roles';

/** 题面富文本（图片 / 公式）的解析规则，前后端共用同一份实现。 */
export * from './roles';
export * from './rich';
export * from './questionFile';

/** API 契约：类型由 zod schema 推导，运行时校验只在冷路径使用。 */

export const Role = z.enum(ROLES);
export type Role = z.infer<typeof Role>;

export const SessionUser = z.object({
  id: z.number().int().positive(),
  username: z.string().min(1).max(64),
  role: Role,
});
export type SessionUser = z.infer<typeof SessionUser>;

export const HealthResponse = z.object({
  ok: z.literal(true),
  version: z.string(),
  now: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

export const LoginInput = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(6).max(128),
});
export type LoginInput = z.infer<typeof LoginInput>;

export const MeResponse = z.object({
  ok: z.literal(true),
  user: SessionUser.nullable(),
});
export type MeResponse = z.infer<typeof MeResponse>;

/** 与现有 Python 版 /api/answer 同一套语义（client_id 幂等 + 15s 窗口）。 */
export const AnswerInput = z.object({
  qid: z.number().int().positive(),
  answer: z.array(z.string().trim().min(1)).min(1).max(8),
  mode: z.string().max(32).default('single'),
  client_id: z.string().min(8).max(64),
  elapsed_ms: z.number().int().min(0).max(1_800_000).default(0),
});
export type AnswerInput = z.infer<typeof AnswerInput>;

export const ApiError = z.object({
  ok: z.literal(false),
  error: z.string(),
});
export type ApiError = z.infer<typeof ApiError>;

// ---------------------------------------------------------------- 响应类型

export type QuestionListItem = {
  id: number;
  stem: string;
  qtype: string;
  module: string;
  difficulty: string;
  favorite: boolean;
};

export type QuestionsResponse = {
  ok: true;
  page: number;
  per_page: number;
  total: number;
  pages: number;
  scope: string;
  filters: { search: string; type: string; module: string; difficulty: string };
  items: QuestionListItem[];
};

export type PracticeOption = { id: string; letter: string; description: string };

export type PracticeItem = {
  qid: number;
  stem: string;
  qtype: string;
  module: string;
  difficulty: string;
  position: number;
  total: number;
  options: PracticeOption[];
  draft: string;
};

export type PracticeStartResponse = {
  ok: true;
  session: number;
  mode: string;
  answered: number;
  items: PracticeItem[];
};

export type PracticeQuestionResponse = {
  ok: true;
  mode: string;
  session: number;
  answered: number;
  item: PracticeItem;
};

export type PracticeBatchResponse = { ok: true; mode: string; items: PracticeItem[] };

export type AnswerResult = {
  ok: true;
  correct: number;
  user_answer: string;
  answer_ids: string[];
  answer_text?: string;
  question_explanation: string;
  options: { id: string; state: string; explanation: string }[];
  history_id: number;
  due_date?: string;
  session?: number;
  duplicate?: boolean;
};

export type DashboardResponse = {
  ok: true;
  stats: {
    total: number;
    answered: number;
    attempts: number;
    accuracy: number;
    wrong: number;
    due: number;
    progress: number;
  };
  type_counts: Record<string, number>;
  module_counts: { module: string; n: number }[];
  recent: { id: number; mode: string; start_time: string; duration: number; score: number | null }[];
};

export type ModesResponse = {
  ok: true;
  review_due: number;
  wrong: number;
  favorites: number;
  total: number;
  type_counts: Record<string, number>;
  modules: { module: string; n: number }[];
};

export type HistoryItem = {
  id: number;
  mode: string;
  started_at: string;
  ended_at: string | null;
  answered: number;
  correct: number;
  elapsed: number;
};

export type HistoryResponse = { ok: true; page: number; pages: number; total: number; items: HistoryItem[] };

export type ArchiveResponse = {
  ok: true;
  session: { id: number; mode: string; started_at: string; ended_at: string | null };
  items: {
    id: number;
    qid: number;
    stem: string;
    qtype: string;
    user_answer: string;
    correct: number;
    elapsed: number;
    timestamp: string;
    option_ids: string[];
  }[];
};