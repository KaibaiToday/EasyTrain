<script lang="ts">
  import type { SessionUser } from '@easytrain/shared';
  import { onMount } from 'svelte';
  import { api, ApiError } from '../lib/api';
  import { navigate } from '../router.svelte';
  import { ensureSession, setUser, session } from '../lib/session.svelte';

  let username = $state('');
  let password = $state('');
  let message = $state('');
  let busy = $state(false);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    busy = true;
    message = '';
    try {
      const data = await api<{ ok: true; user: SessionUser }>(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ username, password }) },
      );
      setUser(data.user);
      await navigate('/');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) message = '用户名或密码不正确，请重新输入。';
      else if (cause instanceof ApiError && cause.status === 429) message = '尝试次数太多，请稍后再试。';
      else message = '登录失败，请检查网络后重试。';
    } finally {
      busy = false;
    }
  }

  onMount(async () => {
    await ensureSession();
    if (session.user) await navigate('/', true);
  });
</script>

<section class="login-page">
  <div class="login-story">
    <a href="/login" class="brand"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>EASY<span class="brand-second">TRAIN</span></span></a>
    <div>
      <span class="eyebrow">MAKE KNOWLEDGE YOURS</span>
      <h1>学过的，<br />都成为自己的。</h1>
      <p>整理题库，专注练习，回顾每一点进步。<br />你的学习，有一个安静的地方。</p>
    </div>
    <span class="small">一道题，一个更清晰的答案。</span>
  </div>
  <div class="login-form-wrap">
    <a href="/login" class="brand login-brand" aria-label="EasyTrain"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>EASY<span class="brand-second">TRAIN</span></span></a>
    <form onsubmit={submit}>
      <span class="pill">你的学习工作台</span>
      <h2>欢迎回来</h2>
      <p class="muted">登录，接着上一次的积累。</p>
      {#if message}<div class="notice error" role="alert">{message}</div>{/if}
      <label>用户名<input name="username" bind:value={username} required autocomplete="username" placeholder="输入用户名" /></label>
      <label>密码<input name="password" type="password" bind:value={password} required autocomplete="current-password" placeholder="输入密码" /></label>
      <button class="button primary full-width" type="submit" disabled={busy}>{busy ? '正在登录…' : '登录工作台'}</button>
      <p class="login-demo small">还没有账号？<a class="subtle-link" href="/register" onclick={(event) => { event.preventDefault(); void navigate('/register'); }}>创建账号</a></p>
    </form>
  </div>
</section>
