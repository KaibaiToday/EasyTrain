import { ApiError } from './api';
import { apiMessage } from './format';

export const INVITE_CODE_HINT = '邀请码须为 8 位英文字母或数字，区分大小写。';

export function validInviteCode(code: string): boolean {
  return code.length === 8 && /^[A-Za-z0-9]{8}$/.test(code);
}

export type Redemption = {
  id: number;
  redeemedAt: string;
  grantedModules: string[];
};

export type AdminRedemption = Redemption & {
  userId: number | null;
  username: string;
};

export type RedemptionResult =
  | { ok: true; status: 'redeemed' | 'already_redeemed'; redemption: Redemption }
  | { ok: true; status: 'already_has_access' };

export type CursorPage<T> = { ok: true; items: T[]; nextCursor: string | null };

export const INVITE_STATUSES = {
  active: '可用',
  disabled: '已停用',
  expired: '已过期',
  exhausted: '已用尽',
} as const;

export type InviteStatus = keyof typeof INVITE_STATUSES;

export type InviteCode = {
  id: number;
  label: string;
  maskedCode: string;
  modules: string[];
  maxRedemptions: number | null;
  redemptionCount: number;
  expiresAt: string | null;
  createdAt: string;
  disabledAt: string | null;
  status: InviteStatus;
};

const ERRORS: Record<string, string> = {
  unauthenticated: '登录已过期，请重新登录。',
  invalid_code: '找不到此邀请码，请检查输入。',
  expired: '此邀请码已过期。',
  disabled: '此邀请码已停用。',
  exhausted: '此邀请码的兑换次数已用尽。',
  rate_limited: '尝试过于频繁，请稍后再试。',
  invalid_modules: '部分模块已不可用，请刷新模块列表后重新选择。',
  code_taken: '此邀请码已被使用，请换一个，或留空自动生成。',
  code_generation_failed: '邀请码生成失败，请稍后再试。',
};

export function inviteError(error: unknown, fallback: string, invalidInput = fallback): string {
  if (error instanceof ApiError) {
    if (error.code === 'invalid_input') return invalidInput;
    return ERRORS[error.code] ?? apiMessage(error, fallback);
  }
  return apiMessage(error, fallback);
}
