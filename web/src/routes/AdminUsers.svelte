<script lang="ts">
  import { onMount } from 'svelte';
  import { isMaintainerOrAbove, roleLabel } from '@easytrain/shared';
  import { ApiError, api } from '../lib/api';
  import { apiMessage } from '../lib/format';
  import { session } from '../lib/session.svelte';
  import { navigate } from '../router.svelte';

  type User = {
    id: number;
    username: string;
    role: string;
    attempts: number;
    created_at: string;
    scope: string[];
  };

  const ASSIGNABLE: [string, string][] = [
    ['learner', '练习者'],
    ['maintainer', '维护者'],
  ];

  let items = $state<User[]>([]);
  let username = $state('');
  let password = $state('');
  let role = $state<'learner' | 'maintainer'>('learner');
  let message = $state('');
  let messageError = $state(false);
  let error = $state('');
  let loading = $state(true);
  let roleFilter = $state('');
  let busy = $state('');
  let modules = $state<string[]>([]);
  let scopeUser = $state<User | null>(null);
  let draft = $state<string[]>([]);
  let savingScope = $state(false);
  const isAdmin = $derived(session.user?.role === 'admin');
  const visible = $derived(roleFilter ? items.filter((user) => user.role === roleFilter) : items);
  const counts = $derived({
    admin: items.filter((user) => user.role === 'admin').length,
    maintainer: items.filter((user) => user.role === 'maintainer').length,
    learner: items.filter((user) => user.role === 'learner').length,
  });

  function notify(text: string, isError = false): void {
    message = text;
    messageError = isError;
  }

  async function load(): Promise<void> {
    loading = true;
    error = '';
    try {
      const data = await api<{ ok: true; items: User[]; modules: string[] }>('/api/admin/users');
      items = data.items;
      modules = data.modules ?? [];
      const current = scopeUser;
      if (current) {
        scopeUser = items.find((user) => user.id === current.id) ?? null;
      }
    } catch (cause) {
      error = apiMessage(cause, '用户列表加载失败，请稍后重试。');
    } finally {
      loading = false;
    }
  }

  async function create(): Promise<void> {
    if (!username.trim()) {
      notify('请先填写用户名。', true);
      return;
    }
    if (password.length < 6) {
      notify('初始密码至少 6 位。', true);
      return;
    }
    busy = 'create';
    try {
      await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ username: username.trim(), password, role }) });
      username = '';
      password = '';
      role = 'learner';
      notify('账号已创建，可以把用户名和初始密码交给对方。');
      await load();
    } catch (cause) {
      notify(apiMessage(cause, '创建账号失败，请稍后重试。'), true);
    } finally {
      busy = '';
    }
  }

  async function setRole(user: User, value: string): Promise<void> {
    if (value === user.role) return;
    busy = 'role-' + user.id;
    try {
      await api('/api/admin/users/' + user.id, { method: 'PATCH', body: JSON.stringify({ role: value }) });
      notify(user.username + ' 的角色已改为' + roleLabel(value) + '。');
      await load();
    } catch (cause) {
      notify(
        cause instanceof ApiError && cause.code === 'role_forbidden'
          ? '管理员角色由部署方在数据库中维护，无法在这里授予或摘除。'
          : apiMessage(cause, '修改角色失败，请稍后重试。'),
        true,
      );
      await load();
    } finally {
      busy = '';
    }
  }

  async function remove(user: User): Promise<void> {
    if (!confirm('删除用户「' + user.username + '」？该用户的答题记录、收藏、考试与反馈都会一并清除，且无法恢复。')) return;
    busy = 'remove-' + user.id;
    try {
      await api('/api/admin/users/' + user.id, { method: 'DELETE' });
      notify('已删除用户 ' + user.username + '。');
      await load();
    } catch (cause) {
      notify(apiMessage(cause, '删除用户失败，请稍后重试。'), true);
    } finally {
      busy = '';
    }
  }

  async function resetPassword(user: User): Promise<void> {
    const next = prompt('给「' + user.username + '」设置新密码（至少 6 位）');
    if (!next) return;
    if (next.length < 6) {
      notify('新密码至少 6 位，密码没有修改。', true);
      return;
    }
    busy = 'pwd-' + user.id;
    try {
      await api('/api/admin/users/' + user.id, { method: 'PATCH', body: JSON.stringify({ password: next }) });
      notify('已重置 ' + user.username + ' 的密码。');
    } catch (cause) {
      notify(apiMessage(cause, '重置密码失败，请稍后重试。'), true);
    } finally {
      busy = '';
    }
  }

  function openScope(user: User): void {
    scopeUser = user;
    draft = [...user.scope];
  }

  function closeScope(): void {
    scopeUser = null;
    draft = [];
  }

  function toggleDraft(name: string): void {
    draft = draft.includes(name) ? draft.filter((value) => value !== name) : [...draft, name];
  }

  const SCOPE_ALL = '*';
  const scopeAll = $derived(draft.includes(SCOPE_ALL));

  async function saveScope(): Promise<void> {
    if (!scopeUser) return;
    savingScope = true;
    try {
      await api('/api/admin/users/' + scopeUser.id + '/scope', {
        method: 'PUT',
        body: JSON.stringify({ modules: draft }),
      });
      notify(
        scopeAll
          ? scopeUser.username + ' 的题库范围已设为全部模块。'
          : draft.length
            ? scopeUser.username + ' 现在只能练习 ' + draft.length + ' 个模块。'
            : scopeUser.username + ' 现在看不到任何题目，记得授权后再交给对方使用。',
      );
      closeScope();
      await load();
    } catch (cause) {
      notify(apiMessage(cause, '保存题库范围失败，请稍后重试。'), true);
    } finally {
      savingScope = false;
    }
  }

  function scopeLabel(user: User): string {
    if (user.role === 'admin') return '全部（管理员）';
    if (user.role === 'maintainer') return '全部（维护者）';
    if (user.scope.includes(SCOPE_ALL)) return '全部（已授权）';
    return user.scope.length ? user.scope.length + ' 个模块' : '未授权';
  }

  onMount(() => {
    if (isAdmin) void load();
    else loading = false;
  });
</script>

<section class="page">
  <div class="page-heading">
    <div>
      <p class="eyebrow">ADMINISTRATION</p>
      <h1>用户管理</h1>
      <p class="lede">创建账号、分配维护者与练习者角色、管理题库权限和重置密码。</p>
    </div>
    <a class="button desktop-only" href="/" onclick={(event) => { event.preventDefault(); void navigate('/'); }}>返回概览</a>
  </div>

  {#if !isAdmin}
    <div class="notice error" role="alert">只有管理员可以管理用户。</div>
  {:else}
  <section class="panel padded">
    <div class="section-heading">
      <h2>新建账号</h2>
      <span class="quiet small">密码至少 6 位</span>
    </div>
    <form class="section-gap" onsubmit={(event) => { event.preventDefault(); void create(); }}>
      <div class="form-grid three">
        <label>用户名<input bind:value={username} autocomplete="off" placeholder="例如 学员小明" /></label>
        <label>初始密码<input bind:value={password} type="password" autocomplete="new-password" placeholder="至少 6 位" /></label>
        <label>角色
          <select bind:value={role}>
            {#each ASSIGNABLE as [key, label] (key)}<option value={key}>{label}</option>{/each}
          </select>
        </label>
      </div>
      <div class="form-bottom">
        <button class="button primary" type="submit" disabled={busy === 'create'}>{busy === 'create' ? '创建中…' : '创建账号'}</button>
        <span class="muted small">练习者新账号默认看不到任何题目，创建后请在下方「题库」列授权；维护者可管理题库、反馈与邀请码。如需管理员，请由部署方直接修改数据库。</span>
      </div>
    </form>
  </section>

  {#if message}
    <div class="notice {messageError ? 'error' : 'success'} section-gap" role="status">{message}</div>
  {/if}

  {#if error}
    <div class="notice error section-gap" role="alert">{error}</div>
    <div class="row"><button class="button" onclick={() => void load()}>重试</button></div>
  {:else}
    {#if scopeUser}
      <section class="panel padded section-gap scope-editor">
        <div class="section-heading">
          <h2>{scopeUser.username} 的题库范围</h2>
          <button class="text-btn" type="button" onclick={closeScope}>关闭</button>
        </div>
        <p class="muted small">
          新账号默认看不到任何题目。勾选该用户可练习的模块，刷题与组卷只会在这些模块里出题；
          需要「全部模块（含以后新增）」时点右侧的授权全部。
        </p>
        {#if scopeAll}
          <div class="notice success">已选择「全部模块」：不限制模块，题库以后新增的模块也会自动可见。</div>
        {/if}
        {#if modules.length && !scopeAll}
          <div class="scope-grid">
            {#each modules as name (name)}
              <label class="scope-item">
                <input type="checkbox" checked={draft.includes(name)} onchange={() => toggleDraft(name)} />
                <span>{name}</span>
              </label>
            {/each}
          </div>
        {:else if !modules.length}
          <p class="muted small">题库里还没有模块，先去添加或导入题目。</p>
        {/if}
        <div class="actions">
          <button class="button primary" type="button" disabled={savingScope} onclick={() => void saveScope()}>
            {savingScope ? '保存中…' : '保存范围'}
          </button>
          <button class="button" type="button" disabled={scopeAll} onclick={() => (draft = [...modules])}>全选模块</button>
          <button class="button" type="button" class:primary={scopeAll} onclick={() => (draft = [SCOPE_ALL])}>授权全部模块</button>
          <button class="button" type="button" onclick={() => (draft = [])}>清空（不可见）</button>
        </div>
      </section>
    {/if}
    <section class="panel library section-gap">
      <div class="library-top">
        <nav class="tabs" aria-label="角色筛选">
          <button type="button" class="tab" class:active={roleFilter === ''} onclick={() => (roleFilter = '')}>全部<span>{items.length}</span></button>
          <button class="tab" class:active={roleFilter === 'admin'} onclick={() => (roleFilter = 'admin')}>管理员<span>{counts.admin}</span></button>
          <button type="button" class="tab" class:active={roleFilter === 'maintainer'} onclick={() => (roleFilter = 'maintainer')}>维护者<span>{counts.maintainer}</span></button>
          <button class="tab" class:active={roleFilter === 'learner'} onclick={() => (roleFilter = 'learner')}>练习者<span>{counts.learner}</span></button>
        </nav>
        <span class="quiet small">共 {visible.length} 个账号</span>
      </div>
      {#if loading}
        <div class="skeleton-list" aria-busy="true"><div></div><div></div><div></div></div>
      {:else if !visible.length}
        <div class="empty-state compact">
          <h3>没有匹配的账号</h3>
          <p>换个角色筛选，或者在上方创建新账号。</p>
        </div>
      {:else}
        <div class="table-wrap is-stacked">
          <table class="question-table admin-table stack-table">
            <thead><tr><th>用户</th><th>角色</th><th>作答</th><th>题库</th><th class="right">操作</th></tr></thead>
            <tbody>
              {#each visible as user (user.id)}
                <tr>
                  <td class="stack-main">
                    {user.username}
                    <small class="muted"> #{user.id}</small>
                  </td>
                  <td data-label="角色">
                    {#if user.role === 'admin'}
                      <span class="pill">管理员</span>
                    {:else}
                      <select
                        value={user.role}
                        aria-label={'修改 ' + user.username + ' 的角色'}
                        disabled={busy === 'role-' + user.id}
                        onchange={(event) => void setRole(user, event.currentTarget.value)}
                      >
                        {#each ASSIGNABLE as [key, label] (key)}<option value={key}>{label}</option>{/each}
                      </select>
                    {/if}
                  </td>
                  <td class="quiet" data-label="作答">{user.attempts} 次</td>
                  <td data-label="题库">
                    {#if isMaintainerOrAbove(user.role)}
                      <span class="quiet small">{scopeLabel(user)}</span>
                    {:else}
                      <button class="text-btn" type="button" onclick={() => openScope(user)}>{scopeLabel(user)}</button>
                    {/if}
                  </td>
                  <td class="stack-actions" data-label="操作">
                    <div class="row-actions">
                      <button class="button small" disabled={busy === 'pwd-' + user.id} onclick={() => resetPassword(user)}>重置密码</button>
                      <button class="button small danger" disabled={busy === 'remove-' + user.id} onclick={() => remove(user)}>删除</button>
                    </div>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>
  {/if}
  {/if}
</section>