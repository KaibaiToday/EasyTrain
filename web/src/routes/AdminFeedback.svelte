<script lang="ts">
  import { onMount } from 'svelte';
  import { plainRich } from '@easytrain/shared';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { apiMessage, formatTime } from '../lib/format';
  import { navigate } from '../router.svelte';

  type Feedback = {
    id: number;
    question_id: number;
    reason: string;
    note: string;
    status: string;
    username: string;
    stem: string;
    created_at: string;
  };

  let all = $state<Feedback[]>([]);
  let status = $state<'open' | 'done' | 'all'>('open');
  let loading = $state(true);
  let error = $state('');
  let message = $state('');
  let messageError = $state(false);
  let busyId = $state(0);

  const counts = $derived({
    open: all.filter((item) => item.status !== 'done').length,
    done: all.filter((item) => item.status === 'done').length,
  });
  const visible = $derived(
    status === 'all' ? all : all.filter((item) => (status === 'done' ? item.status === 'done' : item.status !== 'done')),
  );

  function notify(text: string, isError = false): void {
    message = text;
    messageError = isError;
  }

  async function load(): Promise<void> {
    loading = true;
    error = '';
    try {
      const data = await api<{ ok: true; items: Feedback[] }>('/api/admin/feedback?status=all');
      all = data.items;
    } catch (cause) {
      error = apiMessage(cause, '反馈列表加载失败，请稍后重试。');
    } finally {
      loading = false;
    }
  }

  async function resolve(item: Feedback): Promise<void> {
    busyId = item.id;
    try {
      await api('/api/admin/feedback/' + item.id + '/resolve', { method: 'POST' });
      notify('已把「' + item.reason + ' · #' + item.question_id + '」标记为已处理。');
      await load();
    } catch (cause) {
      notify(apiMessage(cause, '标记失败，请稍后重试。'), true);
    } finally {
      busyId = 0;
    }
  }

  onMount(() => {
    void load();
  });
</script>

<section class="page">
  <div class="page-heading">
    <div>
      <p class="eyebrow">ADMINISTRATION</p>
      <h1>错题反馈</h1>
      <p class="lede">练习者在答题页提交的题目问题都会汇总在这里。</p>
    </div>
    <a class="button" href="/questions" onclick={(event) => { event.preventDefault(); void navigate('/questions'); }}>前往题库</a>
  </div>

  {#if message}
    <div class="notice {messageError ? 'error' : 'success'}" role="status">{message}</div>
  {/if}

  <section class="panel library">
    <div class="library-top">
      <nav class="tabs" aria-label="状态筛选">
        <button type="button" class="tab" class:active={status === 'open'} onclick={() => (status = 'open')}>待处理<span>{counts.open}</span></button>
        <button type="button" class="tab" class:active={status === 'done'} onclick={() => (status = 'done')}>已处理<span>{counts.done}</span></button>
        <button type="button" class="tab" class:active={status === 'all'} onclick={() => (status = 'all')}>全部<span>{all.length}</span></button>
      </nav>
      <span class="quiet small desktop-only">按提交时间倒序</span>
    </div>

    {#if error}
      <div class="notice error" role="alert">{error}</div>
      <div class="row row-inset"><button class="button small" onclick={() => void load()}>重试</button></div>
    {:else if loading}
      <div class="skeleton-list" aria-busy="true"><div></div><div></div></div>
    {:else if !visible.length}
      <div class="empty-state">
        <Icon name="inbox" size={30} />
        <h3>{status === 'open' ? '没有需要处理的反馈' : status === 'done' ? '还没有已处理的反馈' : '还没有任何反馈'}</h3>
        <p>{status === 'open' ? '练习者在答题页提交的问题会出现在这里。' : '处理完反馈后，可以在这里回顾。'}</p>
        {#if status !== 'open'}<button class="button" onclick={() => (status = 'open')}>查看待处理</button>{/if}
      </div>
    {:else}
      <div class="table-wrap is-stacked">
        <table class="question-table admin-table stack-table">
          <thead><tr><th>题目</th><th>问题类型</th><th>补充说明</th><th>提交人</th><th>状态</th><th class="right">操作</th></tr></thead>
          <tbody>
            {#each visible as item (item.id)}
              <tr>
                <td class="stack-main">
                  <button class="question-title" type="button" onclick={() => navigate('/practice/single/' + item.question_id)}>{plainRich(item.stem)}</button>
                  <small class="muted">#{item.question_id} · {formatTime(item.created_at)}</small>
                </td>
                <td data-label="问题类型"><span class="pill">{item.reason}</span></td>
                <td class="quiet" data-label="补充说明">{item.note || '—'}</td>
                <td class="quiet" data-label="提交人">{item.username || '已注销用户'}</td>
                <td data-label="状态"><span class="pill {item.status === 'done' ? 'ok' : ''}">{item.status === 'done' ? '已处理' : '待处理'}</span></td>
                <td class="stack-actions" data-label="操作">
                  {#if item.status === 'done'}
                    <span class="quiet small">—</span>
                  {:else}
                    <button class="button small" disabled={busyId === item.id} onclick={() => resolve(item)}>{busyId === item.id ? '处理中…' : '标记已处理'}</button>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
</section>