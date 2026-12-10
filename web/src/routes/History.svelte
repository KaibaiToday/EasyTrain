<script lang="ts">
  import { onMount } from 'svelte';
  import { plainRich } from '@easytrain/shared';
  import Icon from '../components/Icon.svelte';
  import Pagination from '../components/Pagination.svelte';
  import { api } from '../lib/api';
  import { apiMessage, formatDuration, formatTime, lettersFor, modeLabel } from '../lib/format';
  import { navigate } from '../router.svelte';

  type Archive = {
    id: number;
    mode: string;
    started_at: string;
    ended_at: string | null;
    answered: number;
    correct: number;
    accuracy: number;
    seconds: number;
    average: number;
    modules: string;
  };
  type Footprint = { id: number; qid: number; stem: string; qtype: string; user_answer: string; correct: number; timestamp: string };

  let archives = $state<{ items: Archive[]; page: number; pages: number; total: number } | null>(null);
  let footprints = $state<{ items: Footprint[]; page: number; pages: number; total: number } | null>(null);
  let archiveError = $state('');
  let footprintError = $state('');
  let page = $state(1);
  let answerPage = $state(1);

  async function load(): Promise<void> {
    archiveError = '';
    try {
      archives = await api('/api/history?page=' + page);
    } catch (cause) {
      archiveError = apiMessage(cause, '练习归档加载失败，请稍后重试。');
    }
  }

  async function loadAnswers(): Promise<void> {
    footprintError = '';
    try {
      footprints = await api('/api/history/answers?page=' + answerPage);
    } catch (cause) {
      footprintError = apiMessage(cause, '答题足迹加载失败，请稍后重试。');
    }
  }

  onMount(() => {
    void load();
    void loadAnswers();
  });
</script>

<section class="page">
  <div class="page-heading">
    <div>
      <p class="eyebrow">PROGRESS, IN YOUR OWN PACE</p>
      <h1>学习记录</h1>
      <p class="lede">每一次认真作答，都值得被记录。</p>
    </div>
    <button class="button primary" onclick={() => navigate('/modes')}>继续练习</button>
  </div>

  <section class="panel library">
    <div class="library-top">
      <h2>练习归档 <span class="quiet small">{archives?.total ?? 0} 次练习</span></h2>
      <span class="quiet small desktop-only">从开始练习到离开练习页算一次</span>
    </div>
    {#if archiveError}
      <div class="notice error" role="alert">{archiveError}</div>
      <div class="row row-inset"><button class="button small" onclick={() => void load()}>重试</button></div>
    {:else if !archives}
      <div class="skeleton-list" aria-busy="true"><div></div><div></div></div>
    {:else if !archives.items.length}
      <div class="empty-state">
        <Icon name="history" size={30} />
        <h3>还没有练习归档</h3>
        <p>从开始练习到离开练习页算一次；答完第一题，这里就会出现正确率与用时。</p>
        <button class="button" onclick={() => navigate('/modes')}>开始练习</button>
      </div>
    {:else}
      <div class="archive-list">
        {#each archives.items as item (item.id)}
          <button class="archive-row" onclick={() => navigate('/history/' + item.id)}>
            <span class="archive-main">
              <strong>{modeLabel(item.mode)}{#if !item.ended_at} · 进行中{/if}</strong>
              <small>{formatTime(item.started_at)} · {item.modules || '未分组'}</small>
            </span>
            <span class="archive-metrics">
              <span><strong>{item.answered}</strong><small>题</small></span>
              <span><strong>{item.accuracy}%</strong><small>正确率</small></span>
              <span><strong>{formatDuration(item.seconds)}</strong><small>总用时</small></span>
              <span><strong>{formatDuration(item.average)}</strong><small>每题平均</small></span>
            </span>
            <span class="cta-arrow" aria-hidden="true"><Icon name="chevron" size={16} /></span>
          </button>
        {/each}
      </div>
      <Pagination page={archives.page} pages={archives.pages} onchange={(next) => { page = next; void load(); }} />
    {/if}
  </section>

  <section class="panel library section-gap">
    <div class="library-top">
      <h2>答题足迹 <span class="quiet small">{footprints?.total ?? 0} 次作答</span></h2>
      <span class="quiet small desktop-only">点题干可以直接重练这道题</span>
    </div>
    {#if footprintError}
      <div class="notice error" role="alert">{footprintError}</div>
      <div class="row row-inset"><button class="button small" onclick={() => void loadAnswers()}>重试</button></div>
    {:else if !footprints}
      <div class="skeleton-list" aria-busy="true"><div></div><div></div></div>
    {:else if !footprints.items.length}
      <div class="empty-state">
        <Icon name="history" size={30} />
        <h3>从第一道题，留下足迹</h3>
        <p>你的练习和考试作答会自动记录在这里。</p>
        <button class="button" onclick={() => navigate('/modes')}>开始学习</button>
      </div>
    {:else}
      <div class="table-wrap is-stacked">
        <table class="history-table stack-table">
          <thead><tr><th>题目</th><th>我的答案</th><th>结果</th><th>作答时间</th></tr></thead>
          <tbody>
            {#each footprints.items as row (row.id)}
              <tr>
                <td class="stack-main">
                  {#if row.stem}
                    <button class="text-btn" onclick={() => navigate('/practice/single/' + row.qid)}>{plainRich(row.stem)}<span class="quiet small"> · #{row.qid}</span></button>
                  {:else}
                    <span class="muted">题目已删除或待补全 · #{row.qid}</span>
                  {/if}
                </td>
                <td data-label="我的答案">{row.qtype === '填空题' ? row.user_answer || '未作答' : lettersFor(row.user_answer)}</td>
                <td data-label="结果"><span class="pill {row.correct ? 'ok' : 'bad-text'}">{row.correct ? '正确' : '待巩固'}</span></td>
                <td class="quiet small" data-label="作答时间">{formatTime(row.timestamp)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <Pagination page={footprints.page} pages={footprints.pages} onchange={(next) => { answerPage = next; void loadAnswers(); }} />
    {/if}
  </section>
</section>