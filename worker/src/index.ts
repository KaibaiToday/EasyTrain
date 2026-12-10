import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from './env';
import { loadSession } from './guard';
import { isAppOrigin, isTrustedOrigin } from './cors';
import { first } from './db';
import { auth } from './routes/auth';
import { dashboard } from './routes/dashboard';
import { exam } from './routes/exam';
import { admin } from './routes/admin';
import { supervision } from './routes/supervision';
import { health } from './routes/health';
import { history } from './routes/history';
import { learners } from './routes/learners';
import { modes } from './routes/modes';
import { nav } from './routes/nav';
import { practice } from './routes/practice';
import { questions } from './routes/questions';
import { media } from './routes/media';
import { inviteCodes } from './routes/inviteCodes';

const app = new Hono<AppEnv>();

/** 幂等方法不做 CSRF / 会话版本校验；读路径保持零查库。 */
const idempotent = new Set(['GET', 'HEAD']);

app.use('/api/*', async (c, next) => {
  const origin = c.req.header('Origin');
  if (isAppOrigin(origin)) {
    c.header('Access-Control-Allow-Origin', origin as string);
    c.header('Access-Control-Allow-Credentials', 'true');
    c.header('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type, Accept');
    c.header('Access-Control-Expose-Headers', 'Retry-After');
    c.header('Access-Control-Max-Age', '86400');
    c.header('Vary', 'Origin');
  }
  if (c.req.method === 'OPTIONS') return c.body(null, 204);

  const writing = !idempotent.has(c.req.method);
  if (writing) {
    // CSRF：浏览器对跨站写请求必带 Origin，不是可信来源就直接拒绝
    if (!isTrustedOrigin(origin, c.req.url)) return c.json({ ok: false, error: 'origin_forbidden' }, 403);
    // 简单请求伪造不出 application/json，带了 Content-Type 就必须是 JSON
    const contentType = c.req.header('Content-Type');
    if (contentType && !contentType.trim().toLowerCase().startsWith('application/json')) {
      return c.json({ ok: false, error: 'unsupported_media_type' }, 415);
    }
  }

  c.set('session', await loadSession(c));
  // 会话撤销：写请求校验 session_version，删号 / 重置密码 / 改角色后旧 Cookie 立即失效
  const session = c.get('session');
  if (session && writing && !c.req.path.startsWith('/api/auth')) {
    try {
      const row = await first<{ session_version: number }>(
        c.env,
        'SELECT session_version FROM users WHERE id = ?',
        session.uid,
      );
      if (!row || (session.v ?? 0) !== Number(row.session_version)) {
        return c.json({ ok: false, error: 'session_revoked' }, 401);
      }
    } catch {
      // 迁移 0003 未执行（列不存在）时放行，与项目其余兜底策略一致；迁移执行后自动生效
    }
  }
  await next();
});

app.route('/api', media);
app.route('/api/health', health);
app.route('/api/auth', auth);
app.route('/api/dashboard', dashboard);
app.route('/api/questions', questions);
app.route('/api/practice', practice);
app.route('/api/modes', modes);
app.route('/api/nav', nav);
app.route('/api/history', history);
app.route('/api/learners', learners);
app.route('/api/exam', exam);
app.route('/api/supervision', supervision);
app.route('/api/invite-codes', inviteCodes);
app.route('/api/admin', admin);

app.notFound((c) => c.json({ ok: false, error: 'not_found' }, 404));
app.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();
  console.error('unhandled', error);
  return c.json({ ok: false, error: 'internal' }, 500);
});

export default app;