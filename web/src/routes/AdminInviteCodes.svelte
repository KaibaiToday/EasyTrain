<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { isMaintainerOrAbove } from '@easytrain/shared';
  import Icon from '../components/Icon.svelte';
  import RedemptionHistory from '../components/RedemptionHistory.svelte';
  import { ApiError, api } from '../lib/api';
  import { formatTime } from '../lib/format';
  import {
    INVITE_CODE_HINT, INVITE_STATUSES, inviteError, validInviteCode,
    type AdminRedemption, type InviteCode, type InviteStatus,
  } from '../lib/inviteCodes';
  import { inviteCursorList } from '../lib/inviteCursorList.svelte';
  import { session } from '../lib/session.svelte';

  const endpoint = '/api/admin/invite-codes';
  const codes = inviteCursorList<InviteCode>('邀请码列表加载失败，请稍后重试。');
  const history = inviteCursorList<AdminRedemption>('兑换记录加载失败，请稍后重试。');
  const filters = Object.entries(INVITE_STATUSES) as [InviteStatus, string][];

  let status = $state<InviteStatus | ''>('');
  let label = $state('');
  let code = $state('');
  let maxRedemptions = $state<number | undefined>();
  let expiry = $state('');
  let modules = $state<string[]>([]);
  let selectedModules = $state<string[]>([]);
  let modulesLoading = $state(true);
  let modulesError = $state('');
  let creating = $state(false);
  let createError = $state('');
  let createdCode = $state('');
  let copyMessage = $state('');
  let confirmAction = $state<{ id: number; kind: 'disable' | 'delete' } | null>(null);
  let actionBusy = $state<number | null>(null);
  let actionError = $state('');
  let actionSuccess = $state('');
  let historyItem = $state<InviteCode | null>(null);
  let historyHeading = $state<HTMLHeadingElement>();
  let historyTrigger: HTMLButtonElement | null = null;

  const canManageInvites = $derived(isMaintainerOrAbove(session.user?.role));
  const listPath = $derived(status ? endpoint + '?status=' + status : endpoint);

  function reloadCodes(): void {
    codes.reset();
    void codes.load(listPath);
  }

  function filter(next: InviteStatus | ''): void {
    if (next === status) return;
    status = next;
    confirmAction = null;
    reloadCodes();
  }

  async function loadModules(): Promise<void> {
    modulesLoading = true;
    modulesError = '';
    try {
      const data = await api<{ ok: true; modules: string[] }>('/api/admin/modules', { cache: 'no-store' });
      modules = data.modules.filter((module) => module !== '*');
      selectedModules = selectedModules.filter((module) => modules.includes(module));
    } catch (cause) {
      modulesError = inviteError(cause, '题库模块加载失败，请稍后重试。');
    } finally {
      modulesLoading = false;
    }
  }

  function onCodePaste(event: ClipboardEvent): void {
    if (!/[\r\n]/.test(event.clipboardData?.getData('text/plain') ?? '')) return;
    event.preventDefault();
    createError = INVITE_CODE_HINT;
  }

  async function create(): Promise<void> {
    if (creating) return;
    createError = '';
    const cleanLabel = label.trim();
    const limit = maxRedemptions ?? null;
    const expiresAt = expiry ? new Date(expiry) : null;

    if (!cleanLabel || cleanLabel.length > 120) {
      createError = '请输入 1 至 120 字的邀请码备注。';
      return;
    }
    if (code !== '' && !validInviteCode(code)) {
      createError = INVITE_CODE_HINT;
      return;
    }
    if (selectedModules.length < 1 || selectedModules.length > 500) {
      createError = '请选择 1 至 500 个要授权的模块。';
      return;
    }
    if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) {
      createError = '兑换次数上限须为正整数。';
      return;
    }
    if (expiresAt && !(expiresAt.getTime() > Date.now())) {
      createError = '过期时间须晚于当前时间。';
      return;
    }

    creating = true;
    try {
      const result = await api<{ ok: true; code: string; item: InviteCode }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          ...(code === '' ? {} : { code }),
          label: cleanLabel,
          modules: selectedModules,
          maxRedemptions: limit,
          expiresAt: expiresAt?.toISOString() ?? null,
        }),
      });
      createdCode = result.code;
      copyMessage = '';
      label = '';
      code = '';
      maxRedemptions = undefined;
      expiry = '';
      selectedModules = [];
      reloadCodes();
    } catch (cause) {
      createError = inviteError(cause, '创建邀请码失败，请稍后重试。', '请检查备注、邀请码、授权模块、兑换次数和过期时间。');
      if (cause instanceof ApiError && cause.code === 'invalid_modules') void loadModules();
    } finally {
      creating = false;
    }
  }

  async function copyCode(): Promise<void> {
    try {
      await navigator.clipboard.writeText(createdCode);
      copyMessage = '已复制邀请码。';
    } catch {
      copyMessage = '无法自动复制，请手动复制上方的邀请码。';
    }
  }

  async function disable(item: InviteCode): Promise<void> {
    if (actionBusy !== null || confirmAction?.id !== item.id || confirmAction.kind !== 'disable') return;
    actionBusy = item.id;
    actionError = '';
    actionSuccess = '';
    try {
      const result = await api<{ ok: true; item: InviteCode }>(endpoint + '/' + item.id + '/disable', { method: 'POST' });
      if (historyItem?.id === item.id) historyItem = result.item;
      actionSuccess = '已停用「' + result.item.label + '」。';
      confirmAction = null;
      reloadCodes();
    } catch (cause) {
      actionError = inviteError(cause, '停用邀请码失败，请稍后重试。');
    } finally {
      actionBusy = null;
    }
  }

  async function deleteCode(item: InviteCode): Promise<void> {
    if (actionBusy !== null || confirmAction?.id !== item.id || confirmAction.kind !== 'delete') return;
    actionBusy = item.id;
    actionError = '';
    actionSuccess = '';
    try {
      await api<{ ok: true }>(endpoint + '/' + item.id, { method: 'DELETE' });
      if (historyItem?.id === item.id) closeHistory();
      actionSuccess = '已删除「' + item.label + '」。';
      confirmAction = null;
      reloadCodes();
    } catch (cause) {
      actionError = inviteError(cause, '删除邀请码失败，请稍后重试。');
    } finally {
      actionBusy = null;
    }
  }

  function historyPath(id: number): string {
    return endpoint + '/' + id + '/redemptions';
  }

  async function openHistory(item: InviteCode, trigger: HTMLButtonElement): Promise<void> {
    historyTrigger = trigger;
    historyItem = item;
    history.reset();
    void history.load(historyPath(item.id));
    await tick();
    historyHeading?.focus();
  }

  function closeHistory(): void {
    historyItem = null;
    history.reset();
    if (historyTrigger?.isConnected) historyTrigger.focus();
    historyTrigger = null;
  }

  onMount(() => {
    if (canManageInvites) {
      void loadModules();
      reloadCodes();
    }
    return () => {
      codes.reset();
      history.reset();
    };
  });
</script>

<section class="page">
  <div class="page-heading">
    <div>
      <h1>邀请码管理</h1>
      <p class="lede">为指定题库模块创建邀请码，查看兑换情况。</p>
    </div>
  </div>

  {#if !canManageInvites}
    <div class="notice error" role="alert">只有维护者或管理员可以管理邀请码。</div>
  {:else}
    <section class="panel padded scope-editor code-panel">
      <div class="section-heading"><h2>创建邀请码</h2></div>
      <form onsubmit={(event) => { event.preventDefault(); void create(); }}>
        <fieldset class="create-fields" disabled={creating}>
          <div class="form-grid">
            <label>备注
              <input bind:value={label} type="text" required maxlength="120" placeholder="例如 期中复习" />
            </label>
            <label>自定义邀请码（选填）
              <input bind:value={code} type="text" class="code-input" aria-describedby="admin-code-hint" placeholder="留空自动生成"
                autocomplete="off" autocapitalize="off" spellcheck={false} onpaste={onCodePaste} />
              <span id="admin-code-hint" class="muted small">{INVITE_CODE_HINT}</span>
            </label>
            <label>兑换次数上限（选填）
              <input bind:value={maxRedemptions} type="number" min="1" max="9007199254740991" step="1" placeholder="不限次数" />
            </label>
            <label>过期时间（选填）
              <input bind:value={expiry} type="datetime-local" aria-describedby="expiry-hint" />
              <span id="expiry-hint" class="muted small">使用设备本地时间，留空则长期有效。</span>
            </label>
          </div>
          <fieldset class="modules">
            <legend>授权模块</legend>
            {#if modulesLoading}
              <p class="muted small" role="status">正在加载题库模块…</p>
            {:else if modulesError}
              <div class="notice error section-gap" role="alert">{modulesError}</div>
              <button class="button small section-gap" type="button" onclick={() => void loadModules()}>重试</button>
            {:else if modules.length}
              <div class="scope-grid">
                {#each modules as module (module)}
                  <label class="scope-item">
                    <input type="checkbox" value={module} bind:group={selectedModules} />
                    <span>{module}</span>
                  </label>
                {/each}
              </div>
            {:else}
              <p class="muted small">题库里还没有可授权的模块。</p>
            {/if}
          </fieldset>
        </fieldset>
        <div class="form-bottom section-gap">
          <button class="button primary" type="submit" disabled={creating || modulesLoading || !!modulesError || !modules.length}>
            <Icon name="plus" size={18} />{creating ? '创建中…' : '创建邀请码'}
          </button>
        </div>
      </form>
      {#if createError}
        <div class="notice error section-gap" role="alert">{createError}</div>
      {/if}
      {#if createdCode}
        <div class="notice success section-gap" role="status">邀请码已创建，请复制并妥善保存。列表仅显示掩码。</div>
        <div class="code-value">{createdCode}</div>
        <div class="row">
          <button class="button small" type="button" onclick={copyCode}><Icon name="copy" size={16} />复制邀请码</button>
          <span class="muted small" role="status">{copyMessage}</span>
        </div>
      {/if}
    </section>

    {#if historyItem}
      <section class="panel padded section-gap">
        <div class="section-heading">
          <h2 bind:this={historyHeading} tabindex="-1">{historyItem.label}的兑换记录</h2>
          <button class="text-btn" type="button" onclick={closeHistory}>关闭</button>
        </div>
        {#if history.list.items.length}
          <RedemptionHistory items={history.list.items} showUser />
        {:else if history.list.loading}
          <div class="skeleton-list" aria-label="正在加载兑换记录" aria-busy="true"><div></div><div></div></div>
        {:else if !history.list.error}
          <p class="muted small">此邀请码还没有兑换记录。</p>
        {/if}
        {#if history.list.error}
          <div class="notice error section-gap" role="alert">{history.list.error}</div>
        {/if}
        {#if history.list.error || history.list.nextCursor}
          {@const path = historyPath(historyItem.id)}
          <button class="button section-gap" type="button" disabled={history.list.loading} onclick={() => void history.load(path)}>
            {history.list.loading ? '加载中…' : history.list.error ? '重试' : '加载更多'}
          </button>
        {/if}
      </section>
    {/if}

    <section class="panel library section-gap" aria-labelledby="invite-list-heading">
      <div class="library-top invite-list-top">
        <h2 id="invite-list-heading">邀请码列表</h2>
        <label class="status-filter">状态
          <select value={status} onchange={(event) => filter(event.currentTarget.value as InviteStatus | '')}>
            <option value="">全部状态</option>
            {#each filters as [value, name] (value)}<option {value}>{name}</option>{/each}
          </select>
        </label>
      </div>
      {#if actionError}
        <div class="notice error notice-inset section-gap" role="alert">{actionError}</div>
      {:else if actionSuccess}
        <div class="notice success notice-inset section-gap" role="status">{actionSuccess}</div>
      {/if}
      {#if codes.list.items.length}
        <div class="table-wrap is-stacked">
          <table class="question-table stack-table invite-table">
            <thead>
              <tr><th scope="col">备注与邀请码</th><th scope="col">状态</th><th scope="col">授权模块</th><th scope="col">兑换次数</th><th scope="col">有效期</th><th scope="col" class="right">操作</th></tr>
            </thead>
            <tbody>
              {#each codes.list.items as item (item.id)}
                <tr>
                  <td class="stack-main">
                    <strong>{item.label}</strong>
                    <div class="row"><code>{item.maskedCode}</code></div>
                    <small class="muted">创建于 {formatTime(item.createdAt)}</small>
                  </td>
                  <td data-label="状态">
                    <span class="pill" class:ok={item.status === 'active'}>{INVITE_STATUSES[item.status]}</span>
                    {#if item.disabledAt}<small class="muted disabled-time">{formatTime(item.disabledAt)}</small>{/if}
                  </td>
                  <td data-label="授权模块"><div class="tags">
                    {#each item.modules as module (module)}<span class="tag">{module}</span>{/each}
                  </div></td>
                  <td data-label="兑换次数">{item.redemptionCount} / {item.maxRedemptions ?? '不限'}</td>
                  <td data-label="有效期">{item.expiresAt ? formatTime(item.expiresAt) : '长期有效'}</td>
                  <td class="stack-actions" data-label="操作">
                    <div class="row-actions">
                      <button class="button small" type="button" aria-label={'查看「' + item.label + '」的兑换记录'}
                        onclick={(event) => void openHistory(item, event.currentTarget)}>记录</button>
                      {#if confirmAction?.id === item.id && confirmAction.kind === 'disable'}
                        <span class="muted small">停用后将无法再兑换。</span>
                        <button class="button small" type="button" disabled={actionBusy !== null} onclick={() => (confirmAction = null)}>取消</button>
                        <button class="button small danger" type="button" disabled={actionBusy !== null} onclick={() => void disable(item)}>
                          {actionBusy === item.id ? '停用中…' : '确认停用'}
                        </button>
                      {:else if confirmAction?.id === item.id && confirmAction.kind === 'delete'}
                        <span class="muted small">删除后无法恢复，兑换记录将一并清除。</span>
                        <button class="button small" type="button" disabled={actionBusy !== null} onclick={() => (confirmAction = null)}>取消</button>
                        <button class="button small danger" type="button" disabled={actionBusy !== null} onclick={() => void deleteCode(item)}>
                          {actionBusy === item.id ? '删除中…' : '确认删除'}
                        </button>
                      {:else}
                        {#if item.status !== 'disabled'}
                          <button class="button small danger" type="button" disabled={actionBusy !== null}
                            aria-label={'停用「' + item.label + '」的邀请码'} onclick={() => (confirmAction = { id: item.id, kind: 'disable' })}>停用</button>
                        {/if}
                        <button class="button small danger" type="button" disabled={actionBusy !== null}
                          aria-label={'删除「' + item.label + '」的邀请码'} onclick={() => (confirmAction = { id: item.id, kind: 'delete' })}>删除</button>
                      {/if}
                    </div>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else if codes.list.loading}
        <div class="skeleton-list" aria-label="正在加载邀请码" aria-busy="true"><div></div><div></div><div></div></div>
      {:else if !codes.list.error}
        <div class="empty-state compact"><h3>{status ? '没有符合此状态的邀请码' : '还没有邀请码'}</h3></div>
      {/if}
      {#if codes.list.error}
        <div class="notice error notice-inset section-gap" role="alert">{codes.list.error}</div>
      {/if}
      {#if codes.list.error || codes.list.nextCursor}
        <div class="row-inset section-gap">
          <button class="button" type="button" disabled={codes.list.loading} onclick={() => void codes.load(listPath)}>
            {codes.list.loading ? '加载中…' : codes.list.error ? '重试' : '加载更多'}
          </button>
        </div>
      {/if}
    </section>
  {/if}
</section>

<style>
  .modules .scope-grid { grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr)); }

  .code-input, code { font-family: var(--font-mono); }
  .code-input { letter-spacing: 0.1em; }

  .invite-list-top { flex-wrap: wrap; padding-block: var(--space-2); }
  .status-filter { display: flex; align-items: center; gap: var(--space-2); }
  .status-filter select { width: auto; }

  .invite-table td { overflow-wrap: anywhere; }
  .invite-table .row-actions { flex-wrap: wrap; }
  .disabled-time { display: block; margin-top: var(--space-1); }
</style>
