import { describe, expect, it } from 'vitest';
import { clearCookie, newSession, readSession, sessionCookie, signSession, COOKIE_NAME } from '../src/session';

const SECRET = 'test-secret';

describe('session cookie', () => {
  it('签名后能读回同一份会话', async () => {
    const token = await signSession(newSession({ id: 7, username: 'u', role: 'learner' }), SECRET);
    const session = await readSession(COOKIE_NAME + '=' + token, SECRET);
    expect(session?.uid).toBe(7);
    expect(session?.role).toBe('learner');

    const mToken = await signSession(newSession({ id: 8, username: 'm', role: 'maintainer' }), SECRET);
    const mSession = await readSession(COOKIE_NAME + '=' + mToken, SECRET);
    expect(mSession?.uid).toBe(8);
    expect(mSession?.role).toBe('maintainer');
  });

  it('换密钥或改载荷都会失效', async () => {
    const token = await signSession(newSession({ id: 7, username: 'u', role: 'learner' }), SECRET);
    expect(await readSession(COOKIE_NAME + '=' + token, 'other-secret')).toBeNull();
    const tampered = token.slice(0, 5) + (token[5] === 'a' ? 'b' : 'a') + token.slice(6);
    expect(await readSession(COOKIE_NAME + '=' + tampered, SECRET)).toBeNull();
  });

  it('过期会话读不出来', async () => {
    const token = await signSession({ uid: 1, role: 'learner', exp: 1 }, SECRET);
    expect(await readSession(COOKIE_NAME + '=' + token, SECRET)).toBeNull();
  });

  it('Cookie 属性包含 HttpOnly 与 SameSite', () => {
    expect(sessionCookie('x')).toContain('HttpOnly');
    expect(sessionCookie('x')).toContain('SameSite=Lax');
    expect(clearCookie()).toContain('Max-Age=0');
  });
});
