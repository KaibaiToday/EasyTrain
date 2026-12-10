<script lang="ts">
  import { onMount } from 'svelte';
  import { plainRich, type DashboardResponse } from '@easytrain/shared';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { session } from '../lib/session.svelte';
  import { formatTime } from '../lib/format';
  import { DASHBOARD_CACHE_KEY, QUESTION_ACCESS_CHANGED } from '../lib/questionAccess';
  import { navigate } from '../router.svelte';

  function readCache(): DashboardResponse | null {
    try {
      const raw = sessionStorage.getItem(DASHBOARD_CACHE_KEY);
      return raw ? (JSON.parse(raw) as DashboardResponse) : null;
    } catch {
      return null;
    }
  }

  type Group = { name: string; n: number; accuracy: number };
  type Extra = { groups?: { module: Group[]; difficulty: Group[] }; worst?: { id: number; stem: string; n: number }[] };
  let data = $state<(DashboardResponse & Extra) | null>(readCache() as (DashboardResponse & Extra) | null);
  let error = $state('');

  const stats = $derived(
    data
      ? [
          { label: '题库总量', value: data.stats.total, unit: '题', caption: '随时开始，按自己的节奏' },
          { label: '已练习', value: data.stats.answered, unit: '题', caption: '完成题库的 ' + data.stats.progress + '%' },
          { label: '答题正确率', value: data.stats.accuracy, unit: '%', caption: '累计 ' + data.stats.attempts + ' 次作答' },
          { label: '待巩固错题', value: data.stats.wrong, unit: '题', caption: '回顾薄弱处，让理解更扎实' },
        ]
      : [],
  );

  const routes = $derived(
    data
      ? [
          { mode: 'review', label: '今日复习', desc: data.stats.due ? data.stats.due + ' 题今天到期' : '按记忆曲线排定，暂无到期' },
          { mode: 'random', label: '随机练习', desc: '从未答题目中随机抽取' },
          { mode: 'sequential', label: '顺序练习', desc: '接着上一次的进度继续' },
          { mode: 'wrong', label: '回顾错题', desc: '重新理解曾经出错的题目' },
          { mode: 'favorites', label: '收藏练习', desc: '重温你标记的重点' },
        ]
      : [],
  );

  function examTime(value: string): string {
    return formatTime(value);
  }

  onMount(() => {
    let generation = 0;

    async function load(force = false): Promise<void> {
      const request = ++generation;
      try {
        const fresh = await api<DashboardResponse>('/api/dashboard', force ? { cache: 'no-store' } : {});
        if (request !== generation) return;
        data = fresh;
        try {
          sessionStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify(fresh));
        } catch {
          /* 忽略 */
        }
      } catch (cause) {
        if (request === generation && !data) error = cause instanceof Error ? cause.message : 'unknown';
      }
    }

    function refresh(): void {
      data = null;
      error = '';
      void load(true);
    }

    void load();
    window.addEventListener(QUESTION_ACCESS_CHANGED, refresh);
    return () => {
      generation += 1;
      window.removeEventListener(QUESTION_ACCESS_CHANGED, refresh);
    };
  });
</script>

<section class="page">
  <div class="page-heading">
    <div>
      <p class="eyebrow">YOUR LEARNING SPACE</p>
      <h1>给今天，留一点进步</h1>
      <p class="lede">{session.user?.username ?? ''}，从一道题开始，找到自己的学习节奏。</p>
    </div>
    <a class="button primary" href="/modes" onclick={(event) => { event.preventDefault(); void navigate('/modes'); }}>开始练习</a>
  </div>

  {#if error}
    <div class="notice error">加载失败：{error}</div>
  {:else if !data}
    <div class="skeleton-list" aria-busy="true"><div></div><div></div><div></div></div>
  {:else}
    <div class="stats-grid">
      {#each stats as stat (stat.label)}
        <section class="panel stat">
          <span class="label">{stat.label}</span>
          <div class="big-number">{stat.value}<span>{stat.unit}</span></div>
          <p class="quiet small">{stat.caption}</p>
        </section>
      {/each}
    </div>

    {#if data.stats.due > 0}
      <a class="panel padded review-cta section-gap" href="/practice/review" onclick={(event) => { event.preventDefault(); void navigate('/practice/review'); }}>
        <div>
          <span class="eyebrow">DUE TODAY</span>
          <h2>今日待复习 {data.stats.due} 题</h2>
          <p class="muted">按记忆曲线排定的到期题目，先复习再练新题。</p>
        </div>
        <span class="cta-arrow" aria-hidden="true"><Icon name="chevron" size={16} /></span>
      </a>
    {/if}

    <div class="two-column">
      <section class="panel padded">
        <p class="eyebrow">NEXT SMALL STEP</p>
        <h2>把练过的，变成会的。</h2>
        <p class="muted roomy">随机练习发现盲区，错题复习巩固理解。<br />不必赶进度，先把这一题弄明白。</p>
        <div class="route-list">
          {#each routes as entry (entry.mode)}
            <a class="route-row" href={'/practice/' + entry.mode} onclick={(event) => { event.preventDefault(); void navigate('/practice/' + entry.mode); }}>
              <span><strong>{entry.label}</strong><small>{entry.desc}</small></span>
              <span class="cta-arrow" aria-hidden="true"><Icon name="chevron" size={16} /></span>
            </a>
          {/each}
        </div>
      </section>

      <section class="panel padded">
        <div class="section-heading">
          <h2>最近考试</h2>
          <a class="subtle-link" href="/exam" onclick={(event) => { event.preventDefault(); void navigate('/exam'); }}>开始考试</a>
        </div>
        {#if data.recent.length}
          {#each data.recent as exam (exam.id)}
            <a class="route-row" href={'/exam/' + exam.id} onclick={(event) => { event.preventDefault(); void navigate('/exam/' + exam.id); }}>
              <span><strong>{exam.mode === 'timed' ? '限时考试' : '模拟考试'}</strong><small>{examTime(exam.start_time)}</small></span>
              <strong class="score-text">{exam.score ?? 0}<small> 分</small></strong>
            </a>
          {/each}
        {:else}
          <div class="empty-state">
            <span class="empty-icon"><Icon name="clock" size={18} /></span>
            <h3>还没有考试记录</h3>
            <p>完成一场模拟考试，了解自己的掌握程度。</p>
            <a class="button" href="/exam" onclick={(event) => { event.preventDefault(); void navigate('/exam'); }}>开始考试</a>
          </div>
        {/if}
      </section>
    </div>

    <div class="two-column section-gap">
      {#each [{ key: 'module', label: '按模块回顾' }, { key: 'difficulty', label: '按难度回顾' }] as group (group.key)}
        <section class="panel padded">
          <h2>{group.label}</h2>
          {#each data.groups?.[group.key as 'module' | 'difficulty'] ?? [] as row (row.name)}
            <div class="stat-row">
              <div><strong>{row.name}</strong><span class="quiet small">{row.n} 次作答 · 正确率 {row.accuracy}%</span></div>
              <progress value={row.accuracy} max="100"></progress>
            </div>
          {:else}
            <p class="muted roomy">练习之后，这里会显示你的掌握情况。</p>
          {/each}
        </section>
      {/each}
    </div>

    {#if data.worst?.length}
      <section class="panel padded section-gap">
        <div class="section-heading"><h2>值得再看一眼</h2><a class="subtle-link" href="/wrong" onclick={(event) => { event.preventDefault(); void navigate('/wrong'); }}>全部错题</a></div>
        {#each data.worst as q (q.id)}
          <a class="route-row" href={'/practice/single/' + q.id} onclick={(event) => { event.preventDefault(); void navigate('/practice/single/' + q.id); }}>
            <span>{plainRich(q.stem)}</span><span class="pill">答错 {q.n} 次</span>
          </a>
        {/each}
      </section>
    {/if}
  {/if}
</section>