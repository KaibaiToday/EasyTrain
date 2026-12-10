import { ApiError } from './api';

/** 练习模式的中文名，与旧站 practice_mode_labels 保持一致。 */
export const MODE_LABELS: Record<string, string> = {
  random: '随机练习',
  sequential: '顺序练习',
  wrong: '错题练习',
  favorites: '收藏练习',
  review: '今日复习',
  single: '单题练习',
  exam: '考试',
};

export function modeLabel(mode: string): string {
  return MODE_LABELS[mode] ?? mode;
}

/** 秒数转 "1 分 20 秒"，与旧站 duration 过滤器一致。 */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return total + ' 秒';
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? minutes + ' 分 ' + rest + ' 秒' : minutes + ' 分';
}

/**
 * SQLite CURRENT_TIMESTAMP 存的是 UTC（"YYYY-MM-DD HH:MM:SS"），
 * 直接截字符串会显示成 8 小时前的"本地时间"。这里统一按 UTC 解析再转本地。
 */
export function parseDbTime(value: string | null | undefined): number {
  if (!value) return 0;
  const raw = String(value).trim();
  // 已带时区（Z / +08:00）：直接解析
  if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(raw)) return new Date(raw.replace(' ', 'T')).getTime() || 0;
  // 旧 Flask 写入：datetime.now().isoformat() → "2026-10-25T15:43:12"，本地时间、无时区
  if (raw.includes('T')) return new Date(raw).getTime() || 0;
  // SQLite CURRENT_TIMESTAMP：UTC、空格分隔，按 UTC 解析
  return new Date(raw.replace(' ', 'T') + 'Z').getTime() || 0;
}

/** ISO / SQLite UTC 时间 → 本地 "2026-10-24 16:21"。 */
export function formatTime(value: string | null | undefined): string {
  const ms = parseDbTime(value);
  if (!ms) return value ? String(value).slice(0, 16).replace('T', ' ') : '—';
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

/**
 * 历史记录里保存的是选项 id（1、2、3…），展示时换回选项字母。
 * 旧数据若不是数字 id，就原样显示，避免显示错误字母。
 */
export function letterFor(id: string): string {
  const value = Number(id);
  if (!Number.isInteger(value) || value < 1 || value > 26) return id;
  return String.fromCharCode(64 + value);
}

/** "1,3" → "AC"（作答记录只保存了选项 id）。 */
export function lettersFor(csv: string | null | undefined): string {
  const values = String(csv ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!values.length) return '未作答';
  return values.map(letterFor).sort().join('');
}

/** 把接口错误码翻译成用户看得懂的一句话。 */
export function apiMessage(error: unknown, fallback = '操作失败，请稍后重试。'): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return '登录已过期，请重新登录。';
    if (error.status === 403) return '没有权限执行这个操作。';
    if (error.status === 404) return '内容不存在或已被删除。';
    if (error.status === 409) return '这个操作已经完成过了。';
    if (error.status === 429) return '操作太频繁，请稍后再试。';
  }
  if (error instanceof Error && (error.name === 'AbortError' || error.message === 'Failed to fetch')) {
    return '网络连接不稳定，请稍后重试。';
  }
  return fallback;
}