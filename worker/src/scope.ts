/**
 * 题库范围：练习者（learner）可被授权到若干 module（user_scopes 表）。
 * 约定（默认最小可见）：
 *   - 没有任何行 = 什么都看不到（新用户默认不可见题库，由管理员逐个授权）；
 *   - 有行 = 只能看这些模块；
 *   - 行里出现 `*` = 不受限（含未来新增模块）；
 *   - admin / maintainer 不受限 —— 以数据库里的角色为准，不信任 Cookie 中的历史角色
 * 表可能还没建（迁移未执行），此时按「不受限」兜底，避免整站 500。
 */
import { isMaintainerOrAbove } from '@easytrain/shared';
import type { Env } from './env';
import { all } from './db';

/** null 表示不受限；空数组表示什么都看不到。 */
export type ModuleScope = string[] | null;

export const SCOPE_ALL = '*';

export async function moduleScope(env: Env, userId: number): Promise<ModuleScope> {
  // 跨 Worker 实例读取最新授权，兑换后可立即进入练习。
  try {
    const rows = await all<{ role: string; module: string | null }>(env,
      "SELECT u.role, s.module FROM users u LEFT JOIN user_scopes s ON s.user_id = u.id AND u.role NOT IN ('admin', 'maintainer') WHERE u.id = ?",
      userId);
    if (isMaintainerOrAbove(rows[0]?.role) || rows.some((row) => row.module === SCOPE_ALL)) return null;
    return rows.flatMap((row) => row.module === null ? [] : [row.module]);
  } catch {
    return null;
  }
}

/** 生成追加到 WHERE 之后的模块限制片段；不受限时返回空串，无权限时恒假。 */
export function scopeClause(modules: ModuleScope, alias = ''): { sql: string; params: string[] } {
  if (!modules) return { sql: '', params: [] };
  if (!modules.length) return { sql: ' AND 1 = 0', params: [] };
  const prefix = alias ? alias + '.' : '';
  return {
    sql: ` AND ${prefix}module IN (SELECT value FROM json_each(?))`,
    params: [JSON.stringify(modules)],
  };
}

/** 单题是否在范围内（详情/判题入口用）。 */
export function inScope(modules: ModuleScope, module: string): boolean {
  if (!modules) return true;
  return modules.includes(module);
}
