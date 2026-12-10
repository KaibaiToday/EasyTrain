<script lang="ts">
  import type { SessionUser } from '@easytrain/shared';
  import { api, ApiError } from '../lib/api';
  import { navigate } from '../router.svelte';
  import { setUser } from '../lib/session.svelte';

  let username = $state('');
  let password = $state('');
  let confirm = $state('');
  let message = $state('');
  let busy = $state(false);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    if (password !== confirm) {
      message = '两次输入的密码不一致';
      return;
    }
    busy = true;
    message = '';
    try {
      const data = await api<{ ok: true; user: SessionUser }>(
        '/api/auth/register',
        { method: 'POST', body: JSON.stringify({ username, password }) },
      );
      setUser(data.user);
      await navigate('/');
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'username_taken') message = '这个用户名已被占用，换一个试试。';
      else if (cause instanceof ApiError && cause.status === 400) message = '用户名或密码不符合要求：用户名至少 2 个字符，密码至少 6 位。';
      else message = '注册失败，请检查网络后重试。';
    } finally {
      busy = false;
    }
  }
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
    <form onsubmit={submit}>
      <span class="pill">你的学习工作台</span>
      <h2>从这里，开始积累</h2>
      <p class="muted">创建账号，保存属于你的学习记录。</p>
      {#if message}<div class="notice error" role="alert">{message}</div>{/if}
      <label>用户名<input name="username" bind:value={username} required autocomplete="username" placeholder="输入用户名" /></label>
      <label>密码<input name="password" type="password" bind:value={password} required minlength="6" autocomplete="new-password" placeholder="至少 6 位" /></label>
      <label>确认密码<input name="confirm" type="password" bind:value={confirm} required minlength="6" autocomplete="new-password" placeholder="再次输入密码" /></label>
      <button class="button primary full-width" type="submit" disabled={busy}>{busy ? '正在创建…' : '创建账号'}</button>
      <p class="login-demo small">已经有账号？<a class="subtle-link" href="/login" onclick={(event) => { event.preventDefault(); void navigate('/login'); }}>返回登录</a></p>
    </form>
  </div>
</section>
