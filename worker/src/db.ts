/** D1 访问层：只暴露 prepare/bind/first/all/batch，禁止 ORM（性能优先）。 */
import type { Env } from './env';

export function db(env: Env): D1Database {
  if (!env.DB) throw new Error('D1 binding missing (P1 阶段接入)');
  return env.DB;
}

export async function first<T>(env: Env, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await db(env).prepare(sql).bind(...params).first<T>()) ?? null;
}

export async function all<T>(env: Env, sql: string, ...params: unknown[]): Promise<T[]> {
  const result = await db(env).prepare(sql).bind(...params).all<T>();
  return result.results ?? [];
}

export async function run(env: Env, sql: string, ...params: unknown[]): Promise<D1Result> {
  return db(env).prepare(sql).bind(...params).run();
}
