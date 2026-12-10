<script lang="ts">
  import { onMount } from 'svelte';
  import type { Role } from '@easytrain/shared';
  import { ApiError, api } from '../lib/api';
  import { apiMessage, formatTime } from '../lib/format';
  import { session } from '../lib/session.svelte';
  import Icon from '../components/Icon.svelte';
  import { navigate } from '../router.svelte';

  type Direction = 'outgoing' | 'incoming';
  type Link = { id: number; username: string };
  type Request = {
    id: number;
    kind: string;
    supervisor: string;
    learner: string;
    supervisor_id: number;
    learner_id: number;
    requester_id: number;
    can_decide: boolean;
    can_cancel: boolean;
  };
  type HistoryItem = {
    id: number;
    kind: string;
    status: string;
    created_at: string;
    supervisor: string;
    learner: string;
  };
  type Data = {
    ok: true;
    role: Role;
    code: string;
    supervising: Link[];
    supervisors: Link[];
    requests: Request[];
    history: HistoryItem[];
  };

  let data = $state<Data | null>(null);
  let code = $state('');
  let direction = $state<Direction>('outgoing');
  let message = $state('');
  let messageError = $state(false);
  let error = $state('');
  let loading = $state(true);
  let busy = $state(false);
  let unbindConfirmation = $state<{ id: number; side: Direction } | null>(null);

  const userId = $derived(session.user?.id);
  const isLearner = $derived(data?.role === 'learner');
  const requests = $derived(data?.requests ?? []);
  const pendingUnbinds = $derived(new Map(requests.filter((item) => item.kind === 'unbind').map((item) => [
    item.supervisor_id + ':' + item.learner_id, item,
  ])));

  const historyStatuses: Record<string, string> = {
    done: '已完成',
    rejected: '已拒绝',
    cancelled: '已撤回',
    expired: '旧流程已关闭',
  };
  const requestErrors: Record<string, string> = {
    code_required: '请先填写对方的监督码。',
    code_not_found: '找不到这个监督码，请向对方确认。',
    self_request: '不能使用自己的监督码。',
    already_pending: '这条请求正在等待确认。',
    already_bound: '你们已经建立了这个方向的监督关系。',
    not_bound: '这条监督关系已不存在。',
    closed: '这条请求已处理。',
    not_pending: '这条请求已处理，无法撤回。',
  };

  function notify(text: string, isError = false): void {
    message = text;
    messageError = isError;
  }

  async function load(): Promise<void> {
    loading = true;
    error = '';
    try {
      data = await api<Data>('/api/supervision');
    } catch (cause) {
      error = apiMessage(cause, '监督关系加载失败，请稍后重试。');
    } finally {
      loading = false;
    }
  }

  async function refreshRelationships(): Promise<void> {
    window.dispatchEvent(new Event('supervision:changed'));
    await load();
  }

  async function notifyRequestError(cause: unknown, fallback: string): Promise<void> {
    const code = cause instanceof ApiError ? cause.code : '';
    notify(requestErrors[code] ?? apiMessage(cause, fallback), true);
    if (cause instanceof ApiError && cause.status === 409) await load();
  }

  async function copyCode(): Promise<void> {
    if (!data?.code) return;
    try {
      await navigator.clipboard.writeText(data.code);
      notify('监督码已复制，可以发给想建立监督关系的练习者。');
    } catch {
      notify('浏览器不允许自动复制，请手动选中监督码。', true);
    }
  }

  async function rotate(): Promise<void> {
    if (busy || (data?.code && !confirm('更换监督码？已经交给别人的旧监督码会立即失效。'))) return;
    busy = true;
    try {
      const result = await api<{ ok: true; code: string }>('/api/supervision/code', { method: 'POST' });
      if (data) data.code = result.code;
      notify('监督码已生成。');
    } catch (cause) {
      notify(apiMessage(cause, '更换监督码失败，请稍后重试。'), true);
    } finally {
      busy = false;
    }
  }

  async function requestBind(): Promise<void> {
    if (busy) return;
    const targetCode = code.trim();
    if (!targetCode) {
      notify('请先填写对方的监督码。', true);
      return;
    }
    busy = true;
    try {
      await api('/api/supervision/request', {
        method: 'POST',
        body: JSON.stringify({ kind: 'bind', code: targetCode, direction }),
      });
      notify('已发送绑定请求，等待对方确认。');
      code = '';
      await refreshRelationships();
    } catch (cause) {
      await notifyRequestError(cause, '发送绑定请求失败，请稍后重试。');
    } finally {
      busy = false;
    }
  }

  async function requestUnbind(link: Link, side: Direction): Promise<void> {
    if (busy || userId == null) return;
    const outgoing = side === 'outgoing';
    busy = true;
    unbindConfirmation = null;
    try {
      const result = await api<{ ok: true; status: 'done' | 'pending' }>('/api/supervision/request', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'unbind',
          supervisor_id: outgoing ? userId : link.id,
          learner_id: outgoing ? link.id : userId,
        }),
      });
      notify(result.status === 'done' ? '已解除监督关系。' : '已发送解绑请求，等待对方确认。');
      await refreshRelationships();
    } catch (cause) {
      await notifyRequestError(cause, '解绑失败，请稍后重试。');
    } finally {
      busy = false;
    }
  }

  async function decide(item: Request, accept: boolean): Promise<void> {
    if (busy || !item.can_decide) return;
    busy = true;
    try {
      await api('/api/supervision/' + item.id + '/decide', { method: 'POST', body: JSON.stringify({ accept }) });
      notify(accept ? '已同意这条请求。' : '已拒绝这条请求。');
      await refreshRelationships();
    } catch (cause) {
      await notifyRequestError(cause, '处理请求失败，请稍后重试。');
    } finally {
      busy = false;
    }
  }

  async function cancel(item: Request): Promise<void> {
    if (busy || !item.can_cancel || !confirm('撤回这条请求？撤回后需要重新发起。')) return;
    busy = true;
    try {
      await api('/api/supervision/' + item.id + '/cancel', { method: 'POST' });
      notify('已撤回请求。');
      await refreshRelationships();
    } catch (cause) {
      await notifyRequestError(cause, '撤回失败，请稍后重试。');
    } finally {
      busy = false;
    }
  }

  function refreshOnFocus(): void {
    if (!busy && !loading) void refreshRelationships();
  }

  onMount(() => {
    void load();
    window.addEventListener('focus', refreshOnFocus);
    return () => window.removeEventListener('focus', refreshOnFocus);
  });

  function kindLabel(kind: string): string {
    return kind === 'unbind' ? '解绑' : '绑定';
  }
</script>

{#snippet relationships(links: Link[], side: Direction)}
  {@const outgoing = side === 'outgoing'}
  <section class="panel supervision-list" aria-labelledby={'supervision-' + side}>
    <div class="library-top">
      <h2 id={'supervision-' + side}>{outgoing ? '我监督的练习者' : '监督我的人'} <span class="quiet small">{links.length} 人</span></h2>
    </div>
    {#if links.length}
      <ul class="record-list" role="list">
        {#each links as link (link.id)}
          {@const pending = pendingUnbinds.get(outgoing ? userId + ':' + link.id : link.id + ':' + userId)}
          {@const confirming = !pending && unbindConfirmation?.id === link.id && unbindConfirmation.side === side}
          <li class="record">
            <div class="record-main">
              <strong>{link.username}</strong>
              {#if pending && !pending.can_decide}<span class="record-meta">等待监督人同意解绑</span>{/if}
            </div>
            {#if confirming}
              <div class="record-actions unbind-confirmation">
                <span class="record-meta" role="status">{outgoing ? '确认后立即解除。' : '监督人同意后解除。'}</span>
                <button class="button compact" type="button" onclick={() => (unbindConfirmation = null)}>取消</button>
                <button class="button compact" class:danger={outgoing} type="button" disabled={busy} onclick={() => requestUnbind(link, side)}>
                  {outgoing ? '确认解除' : '发送申请'}
                </button>
              </div>
            {:else if outgoing || !pending}
              <div class="record-actions">
                {#if outgoing}
                  {@const href = '/learners/' + link.id + '?from=supervision'}
                  <a class="button compact" {href} onclick={(event) => {
                    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    void navigate(href);
                  }}>查看学习情况</a>
                {/if}
                {#if pending?.can_decide}
                  <button class="button compact" type="button" disabled={busy} onclick={() => decide(pending, true)}>同意解绑</button>
                  <button class="button compact" type="button" disabled={busy} onclick={() => decide(pending, false)}>拒绝</button>
                {:else if !pending}
                  <button class="button compact" class:unbind-link={outgoing} type="button" disabled={busy || userId == null} onclick={() => (unbindConfirmation = { id: link.id, side })}>
                    {outgoing ? '解除关系' : '申请解绑'}
                  </button>
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p class="list-empty quiet">{outgoing ? '你还没有监督任何练习者。' : '还没有人监督你。'}</p>
    {/if}
  </section>
{/snippet}

{#snippet participants(supervisor: string, learner: string)}
  <strong class="participants">
    <span>{supervisor}</span><span class="quiet">监督</span><span>{learner}</span>
  </strong>
{/snippet}

<section class="page">
  <div class="page-heading"><h1>监督关系</h1></div>

  <div class="supervision-content">
    {#if message}
      <div class="notice {messageError ? 'error' : 'success'}" role="status">{message}</div>
    {/if}

    {#if error}
      <div class="notice error" role="alert">{error}</div>
      <div><button class="button" type="button" onclick={() => void load()}>重试</button></div>
    {:else if !data}
      <div class="panel skeleton-list" aria-busy={loading}><div></div><div></div></div>
    {:else}
      {#if requests.length}
        <section class="panel supervision-list" aria-labelledby="supervision-requests">
          <div class="library-top"><h2 id="supervision-requests">待处理请求 <span class="quiet small">{requests.length} 条</span></h2></div>
          <ul class="record-list" role="list">
            {#each requests as item (item.id)}
              <li class="record">
                <div class="record-main">
                  {@render participants(item.supervisor, item.learner)}
                  <span class="record-meta">{kindLabel(item.kind)} · {item.can_decide ? '待你确认' : item.can_cancel ? '已发出，等待确认' : '待确认'}</span>
                </div>
                {#if item.can_decide || item.can_cancel}
                  <div class="record-actions">
                    {#if item.can_decide}
                      <button class="button compact" type="button" disabled={busy} onclick={() => decide(item, true)}>{item.kind === 'unbind' ? '同意解绑' : '同意绑定'}</button>
                      <button class="button compact" type="button" disabled={busy} onclick={() => decide(item, false)}>拒绝</button>
                    {/if}
                    {#if item.can_cancel}
                      <button class="button compact" type="button" disabled={busy} onclick={() => cancel(item)}>撤回请求</button>
                    {/if}
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if isLearner}
        <div class="invitation-grid">
          <section class="panel padded invitation-panel" aria-labelledby="supervision-invite">
            <div class="section-heading"><h2 id="supervision-invite">邀请建立监督关系</h2></div>
            <form class="invite-form" onsubmit={(event) => { event.preventDefault(); void requestBind(); }}>
              <div class="form-grid">
                <label>监督方向
                  <select bind:value={direction} disabled={busy}>
                    <option value="outgoing">我监督对方</option>
                    <option value="incoming">对方监督我</option>
                  </select>
                </label>
                <label>对方的监督码<input bind:value={code} required maxlength="16" autocomplete="off" spellcheck="false" disabled={busy} /></label>
              </div>
              <div class="invite-footer">
                <p class="quiet small">对方同意后，监督人可以查看被监督人的学习情况。</p>
                <button class="button primary" type="submit" disabled={busy}>发送请求</button>
              </div>
            </form>
          </section>
          <section class="panel padded invitation-panel" aria-labelledby="supervision-code">
            <div class="section-heading"><h2 id="supervision-code">我的监督码</h2></div>
            {#if data.code}<p class="invite-code">{data.code}</p>{/if}
            <p class="quiet small">{data.code ? '把监督码发给对方，对方就能邀请你。' : '生成监督码后，可以分享给对方。'}</p>
            <div class="actions code-actions">
              {#if data.code}
                <button class="button compact" type="button" disabled={busy} onclick={copyCode}><Icon name="copy" size={16} />复制</button>
              {/if}
              <button class="button compact" type="button" disabled={busy} onclick={rotate}>{data.code ? '更换监督码' : '生成监督码'}</button>
            </div>
          </section>
        </div>
      {/if}

      {#if isLearner || data.supervising.length || data.supervisors.length}
        <div class="relationship-grid">
          {#if isLearner || data.supervising.length}{@render relationships(data.supervising, 'outgoing')}{/if}
          {#if isLearner || data.supervisors.length}{@render relationships(data.supervisors, 'incoming')}{/if}
        </div>
      {/if}

      {#if data.history.length}
        <section class="panel supervision-list" aria-labelledby="supervision-history">
          <div class="library-top"><h2 id="supervision-history">请求历史</h2></div>
          <ul class="record-list" role="list">
            {#each data.history as item (item.id)}
              <li class="record">
                <div class="record-main">
                  {@render participants(item.supervisor, item.learner)}
                  <span class="record-meta">{kindLabel(item.kind)} · {historyStatuses[item.status] ?? item.status}</span>
                </div>
                <span class="record-meta">{formatTime(item.created_at)}</span>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if !isLearner && !data.supervising.length && !data.supervisors.length && !requests.length && !data.history.length}
        <div class="panel empty-state"><Icon name="users" size={32} /><p>你还没有监督关系或请求记录。</p></div>
      {/if}
    {/if}
  </div>
</section>

<style>
  .supervision-content,
  .invitation-grid,
  .relationship-grid {
    display: grid;
    gap: var(--space-4);
    min-width: 0;
  }

  .invitation-panel,
  .supervision-list {
    min-width: 0;
  }

  .invitation-panel h2, .supervision-list h2 {
    font-size: var(--text-h3);
  }

  .invite-form, .invite-footer {
    display: grid;
    gap: var(--space-3);
  }

  .invite-footer .button {
    justify-self: start;
  }

  .invite-footer p, .invitation-panel p {
    margin: 0;
  }

  .invitation-panel .invite-code {
    margin-bottom: var(--space-2);
    font-size: var(--text-h2);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: .12em;
    user-select: all;
  }

  .code-actions { margin-top: var(--space-3); }

  .record-list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .record {
    min-height: 48px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-2) var(--panel-pad);
    border-top: 1px solid var(--line-decor);
  }

  .record-main {
    flex: 1 1 140px;
    display: grid;
    gap: var(--space-1);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .participants {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-2);
  }

  .participants .quiet { font-weight: 400; }

  .record-meta { color: var(--text-muted); font-size: var(--text-xs); }

  .record-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-left: auto;
  }

  .unbind-confirmation { row-gap: var(--space-1); }
  .unbind-link:not(:disabled) { color: var(--danger-700); }
  .list-empty { padding: var(--space-2) var(--panel-pad) var(--space-4); margin: 0; }

  @media (min-width: 768px) {
    .supervision-content { gap: var(--space-6); }
    .invitation-grid { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--space-6); }
    .invite-footer { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
  }

  @media (min-width: 1280px) {
    .relationship-grid:has(> :nth-child(2)) { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-6); align-items: start; }
  }

  @media (max-width: 767px) {
    .supervision-list { border: 0; border-radius: 0; background: transparent; }
    .supervision-list .library-top { padding-inline: 0; min-height: var(--control-h); }
    .record-list { display: grid; gap: var(--space-2); }
    .record {
      padding: var(--space-3) var(--panel-pad);
      border: 1px solid var(--line-decor);
      border-radius: var(--radius-card);
      background: var(--bg-elevated);
    }
    .record-main { flex-basis: 100%; }
    .record-actions {
      width: 100%;
      padding-top: var(--space-2);
      border-top: 1px solid var(--line-decor);
    }
    .record-actions .button, .code-actions .button { min-height: var(--m-touch); }
    .unbind-confirmation .record-meta { flex-basis: 100%; }
    .invite-footer .button { min-height: 48px; justify-self: stretch; }
    .list-empty { padding-inline: 0; }
  }
</style>
