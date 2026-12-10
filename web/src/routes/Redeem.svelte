<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import RedemptionHistory from '../components/RedemptionHistory.svelte';
  import { ApiError, api } from '../lib/api';
  import { INVITE_CODE_HINT, inviteError, validInviteCode, type Redemption, type RedemptionResult } from '../lib/inviteCodes';
  import { inviteCursorList } from '../lib/inviteCursorList.svelte';
  import { refreshQuestionAccess } from '../lib/questionAccess';
  import { navigate } from '../router.svelte';

  const history = inviteCursorList<Redemption>('兑换记录加载失败，请稍后重试。');
  const historyPath = '/api/invite-codes/redemptions';
  let code = $state('');
  let redeeming = $state(false);
  let formError = $state('');
  let result = $state<RedemptionResult | null>(null);
  let retryUntil = $state(0);
  let retrySeconds = $state(0);

  $effect(() => {
    const deadline = retryUntil;
    if (!deadline) return;
    const timer = window.setInterval(() => {
      retrySeconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      if (!retrySeconds) retryUntil = 0;
    }, 1000);
    return () => window.clearInterval(timer);
  });

  function onCodePaste(event: ClipboardEvent): void {
    if (!/[\r\n]/.test(event.clipboardData?.getData('text/plain') ?? '')) return;
    event.preventDefault();
    result = null;
    formError = INVITE_CODE_HINT;
  }

  async function redeem(): Promise<void> {
    if (redeeming || retrySeconds) return;
    formError = '';
    result = null;
    if (!validInviteCode(code)) {
      formError = INVITE_CODE_HINT;
      return;
    }

    redeeming = true;
    try {
      result = await api<RedemptionResult>('/api/invite-codes/redeem', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      code = '';
      refreshQuestionAccess();
      if (result.status !== 'already_has_access') {
        history.reset();
        void history.load(historyPath);
      }
    } catch (cause) {
      formError = inviteError(cause, '兑换失败，请稍后重试。', INVITE_CODE_HINT);
      if (cause instanceof ApiError && cause.code === 'rate_limited' && cause.retryAfter) {
        retrySeconds = cause.retryAfter;
        retryUntil = Date.now() + cause.retryAfter * 1000;
      }
    } finally {
      redeeming = false;
    }
  }

  onMount(() => {
    void history.load(historyPath);
    return history.reset;
  });
</script>

<section class="page">
  <div class="page-heading">
    <div>
      <h1>兑换邀请码</h1>
      <p class="lede">使用管理员提供的邀请码，解锁题库模块。</p>
    </div>
  </div>

  <section class="panel padded">
    <form novalidate onsubmit={(event) => { event.preventDefault(); void redeem(); }}>
      <div class="redeem-form">
        <label for="redeem-code">邀请码
          <input id="redeem-code" type="text" bind:value={code} required readonly={redeeming} aria-describedby="redeem-code-hint"
            autocomplete="off" autocapitalize="off" spellcheck={false} class="code-input" onpaste={onCodePaste} />
        </label>
        <button class="button primary" type="submit" disabled={redeeming || retrySeconds > 0}>
          <Icon name="key" size={18} />{redeeming ? '兑换中…' : retrySeconds ? retrySeconds + ' 秒后重试' : '兑换'}
        </button>
      </div>
      <p id="redeem-code-hint" class="muted small code-hint">{INVITE_CODE_HINT}</p>
    </form>

    {#if formError}
      <div class="notice error section-gap" role="alert">{formError}</div>
    {:else if result}
      <div class="notice success section-gap" role="status">
        {#if result.status === 'already_has_access'}
          你已拥有此邀请码提供的全部模块权限。
        {:else}
          {result.status === 'redeemed' ? '兑换成功，已解锁' : '你已兑换过此邀请码，当时解锁了'}{result.redemption.grantedModules.join('、')}。
        {/if}
      </div>
      <a class="button section-gap" href="/modes" onclick={(event) => { event.preventDefault(); void navigate('/modes'); }}>
        前往练习<Icon name="arrow-right" size={16} />
      </a>
    {/if}
  </section>

  <section class="panel padded section-gap">
    <div class="section-heading"><h2>我的兑换记录</h2></div>
    {#if history.list.items.length}
      <RedemptionHistory items={history.list.items} />
    {:else if history.list.loading}
      <div class="skeleton-list" aria-label="正在加载兑换记录" aria-busy="true"><div></div><div></div></div>
    {:else if !history.list.error}
      <p class="muted small">还没有兑换记录。</p>
    {/if}
    {#if history.list.error}
      <div class="notice error section-gap" role="alert">{history.list.error}</div>
    {/if}
    {#if history.list.error || history.list.nextCursor}
      <button class="button section-gap" type="button" disabled={history.list.loading} onclick={() => void history.load(historyPath)}>
        {history.list.loading ? '加载中…' : history.list.error ? '重试' : '加载更多'}
      </button>
    {/if}
  </section>
</section>

<style>
  .redeem-form {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--space-2);
  }

  label {
    flex: 1 1 14rem;
    max-width: 24rem;
    min-width: 0;
  }

  .code-input {
    font-family: var(--font-mono);
    letter-spacing: 0.1em;
  }

  .code-hint { margin: var(--space-2) 0 0; }
</style>
