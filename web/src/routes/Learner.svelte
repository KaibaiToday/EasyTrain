<script lang="ts">
  import { onMount } from 'svelte';
  import { roleLabel } from '@easytrain/shared';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { apiMessage, formatTime, modeLabel } from '../lib/format';
  import { session } from '../lib/session.svelte';
  import { navigate, router } from '../router.svelte';

  type Data = {
    ok: true;
    user: { id: number; username: string; role: string };
    stats: { total: number; answered: number; attempts: number; accuracy: number; wrong: number; due: number };
    sessions: { id: number; mode: string; started_at: string; answered: number; correct: number }[];
  };

  let data = $state<Data | null>(null);
  let error = $state('');
  let loading = $state(true);

  const backHref = $derived(
    session.user?.role === 'admin' && new URLSearchParams(router.search).get('from') !== 'supervision'
      ? '/admin/users'
      : '/supervision',
  );
  const currentRoleLabel = $derived(roleLabel(data?.user.role));

  async function load(): Promise<void> {
    loading = true;
    error = '';
    try {
      data = await api<Data>('/api/learners/' + router.params.id);
    } catch (cause) {
      error = apiMessage(cause, '学习者信息加载失败，请稍后重试。');
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });
</script>

<section class="page">
  <div class="page-heading">
    <div>
      <p class="eyebrow">LEARNER OVERVIEW</p>
      <h1>{data ? data.user.username : '学习情况'}</h1>
      <p class="lede">{data ? currentRoleLabel + ' · 共 ' + data.stats.total + ' 道题可练' : '查看这位练习者的练习进度。'}</p>
    </div>
    <button class="button desktop-only" onclick={() => navigate(backHref)}>{backHref === '/admin/users' ? '返回用户管理' : '返回监督关系'}</button>
  </div>

  {#if error}
    <div class="notice error" role="alert">{error}</div>
    <div class="row"><button class="button" onclick={() => void load()}>重试</button></div>
  {:else if loading || !data}
    <div class="skeleton-list" aria-busy="true"><div></div><div></div></div>
  {:else}
    <div class="stats-grid three">
      <section class="panel stat">
        <span class="label">已练习</span>
        <div class="big-number">{data.stats.answered}<span>题</span></div>
        <p class="quiet small">共 {data.stats.total} 题</p>
      </section>
      <section class="panel stat">
        <span class="label">正确率</span>
        <div class="big-number">{data.stats.accuracy}<span>%</span></div>
        <p class="quiet small">累计 {data.stats.attempts} 次作答</p>
      </section>
      <section class="panel stat">
        <span class="label">待巩固错题</span>
        <div class="big-number">{data.stats.wrong}<span>题</span></div>
        <p class="quiet small">今天到期 {data.stats.due} 题</p>
      </section>
    </div>

    <section class="panel library section-gap">
      <div class="library-top"><h2>最近练习</h2><span class="quiet small">{data.sessions.length} 次</span></div>
      {#if !data.sessions.length}
        <div class="empty-state">
          <Icon name="history" size={30} />
          <h3>还没有练习记录</h3>
          <p>这位练习者完成一次练习后，进度会显示在这里。</p>
        </div>
      {:else}
        <div class="archive-list">
          {#each data.sessions as item (item.id)}
            <div class="archive-row static">
              <span class="archive-main">
                <strong>{modeLabel(item.mode)}</strong>
                <small>{formatTime(item.started_at)}</small>
              </span>
              <span class="archive-metrics">
                <span><strong>{item.answered}</strong><small>题</small></span>
                <span><strong>{item.answered ? Math.round((item.correct / item.answered) * 100) : 0}%</strong><small>正确率</small></span>
              </span>
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/if}
</section>