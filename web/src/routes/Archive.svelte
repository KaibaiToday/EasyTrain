<script lang="ts">
  import { onMount } from 'svelte';
  import { plainRich } from '@easytrain/shared';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { apiMessage, formatDuration, formatTime, lettersFor, modeLabel } from '../lib/format';
  import { navigate, router } from '../router.svelte';

  type Item = {
    id: number;
    qid: number;
    stem: string;
    qtype: string;
    user_answer: string;
    correct_answer: string;
    correct: number;
    elapsed: number;
    timestamp: string;
  };
  type Data = {
    ok: true;
    session: { id: number; mode: string; started_at: string; ended_at: string | null };
    stats: { answered: number; accuracy: number; seconds: number; average: number };
    items: Item[];
  };

  let data = $state<Data | null>(null);
  let error = $state('');
  let loading = $state(true);

  async function load(): Promise<void> {
    loading = true;
    error = '';
    try {
      data = await api<Data>('/api/history/' + router.params.id);
    } catch (cause) {
      error = apiMessage(cause, '这条练习记录加载失败，请稍后重试。');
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
      <p class="eyebrow">PRACTICE ARCHIVE</p>
      <h1>{data ? modeLabel(data.session.mode) : '练习详情'}</h1>
      {#if data}
        <p class="lede">{formatTime(data.session.started_at)} 开始 · 共 {data.items.length} 题 · {data.session.ended_at ? '已结束' : '进行中'}</p>
      {/if}
    </div>
    <div class="row">
      <button class="button desktop-only" onclick={() => navigate('/history')}>返回学习记录</button>
      <button class="button primary" onclick={() => navigate('/modes')}>继续练习</button>
    </div>
  </div>

  {#if error}
    <div class="notice error" role="alert">{error}</div>
    <div class="row">
      <button class="button" onclick={() => void load()}>重试</button>
      <button class="button desktop-only" onclick={() => navigate('/history')}>返回学习记录</button>
    </div>
  {:else if loading || !data}
    <div class="skeleton-list" aria-busy="true"><div></div><div></div><div></div></div>
  {:else}
    <div class="stats-grid">
      <section class="panel stat"><span class="label">题量</span><div class="big-number">{data.stats.answered}<span>题</span></div></section>
      <section class="panel stat"><span class="label">正确率</span><div class="big-number">{data.stats.accuracy}<span>%</span></div></section>
      <section class="panel stat"><span class="label">总用时</span><div class="big-number small-value">{formatDuration(data.stats.seconds)}</div></section>
      <section class="panel stat"><span class="label">每题平均</span><div class="big-number small-value">{formatDuration(data.stats.average)}</div></section>
    </div>

    <section class="panel library section-gap">
      <div class="library-top">
        <h2>逐题明细</h2>
        <span class="quiet small">按作答顺序</span>
      </div>
      {#if data.items.length}
        <div class="table-wrap is-stacked">
          <table class="history-table stack-table">
            <thead><tr><th>题目</th><th>我的答案</th><th>正确答案</th><th>结果</th><th>用时</th></tr></thead>
            <tbody>
              {#each data.items as item (item.id)}
                <tr>
                  <td class="stack-main">
                    <button class="text-btn" onclick={() => navigate('/practice/single/' + item.qid)}>{plainRich(item.stem)}<span class="quiet small"> · #{item.qid}</span></button>
                  </td>
                  <td data-label="我的答案">{item.qtype === '填空题' ? item.user_answer || '未作答' : lettersFor(item.user_answer)}</td>
                  <td data-label="正确答案">{item.correct_answer || '—'}</td>
                  <td data-label="结果"><span class="pill {item.correct ? 'ok' : 'bad-text'}">{item.correct ? '正确' : '待巩固'}</span></td>
                  <td class="quiet small" data-label="用时">{formatDuration(Math.round(item.elapsed / 1000))}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}
        <div class="empty-state">
          <Icon name="history" size={30} />
          <h3>这次练习没有留下作答</h3>
          <p>回到练习页，从第一题开始。</p>
          <button class="button" onclick={() => navigate('/modes')}>开始练习</button>
        </div>
      {/if}
    </section>
  {/if}
</section>