import type { Session } from './session';

export interface Env {
  /** Static Assets（SPA 构建产物） */
  ASSETS: Fetcher;
  /** D1 数据库 */
  DB: D1Database;
  /** 题目图片；通过 Worker 绑定访问，无需 S3 密钥 */
  MEDIA_BUCKET?: R2Bucket;
  /** 会话签名密钥，生产用 wrangler secret 注入 */
  SECRET_KEY?: string;
  /** 可独立配置的长期邀请码 HMAC 密钥 */
  INVITE_CODE_SECRET?: string;
  APP_VERSION?: string;
}

export type AppEnv = { Bindings: Env; Variables: { session: Session | null } };
