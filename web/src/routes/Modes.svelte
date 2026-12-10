<script lang="ts">
  import { onMount } from 'svelte';
  import type { ModesResponse } from '@easytrain/shared';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { navigate } from '../router.svelte';

  let data = $state<ModesResponse | null>(null);
  let examMode = $state('exam');
  let examCount = $state(10);
  let examModule = $state('');
  let examType = $state('');
  let starting = $state(false);

  /** 每个入口各自记住勾选的模块；空数组 = 全部模块。 */
  const FILTERABLE = ['review', 'random', 'sequential'] as const;
  const PICKS_KEY = 'focus-module-picks';
  let picks = $state<Record<string, string[]>>({ review: [], random: [], sequential: [] });
  let openFilter = $state('');

  function restorePicks(): void {
    try {
      const saved = JSON.parse(sessionStorage.getItem(PICKS_KEY) ?? '{}') as Record<string, string[]>;
      const restored: Record<string, string[]> = {};
      for (const mode of FILTERABLE) restored[mode] = Array.isArray(saved[mode]) ? saved[mode] : [];
      picks = restored;
    } catch {
      picks = { review: [], random: [], sequential: [] };
    }
  }

  function savePicks(): void {
    try {
      sessionStorage.setItem(PICKS_KEY, JSON.stringify(picks));
    } catch {
      /* 忽略隐私模式下的存储失败 */
    }
  }

  function togglePick(mode: string, name: string): void {
    const current = picks[mode] ?? [];
    picks = { ...picks, [mode]: current.includes(name) ? current.filter((value) => value !== name) : [...current, name] };
    savePicks();
  }

  function clearPicks(mode: string): void {
    picks = { ...picks, [mode]: [] };
    savePicks();
  }

  function toggleFilter(mode: string): void {
    openFilter = openFilter === mode ? '' : mode;
  }

  const moduleCountOf = (mode: string): number => (picks[mode] ?? []).length;
  const moduleList = $derived(data?.modules ?? []);

  async function startExam(): Promise<void> {
    if (starting) return;
    starting = true;
    try {
      const result = await api<{ ok: true; id: number }>('/api/exam/start', {
        method: 'POST',
        body: JSON.stringify({ mode: examMode, count: examCount, module: examModule, type: examType }),
      });
      await navigate('/exam/' + result.id);
    } finally {
      starting = false;
    }
  }

  const CARDS = [
    ['random', '随机练习', '打散顺序，发现盲区', 'grid', true],
    ['sequential', '顺序练习', '自动记住进度', 'book', true],
    ['wrong', '错题练习', '重看曾经答错的题', 'pen', false],
    ['favorites', '收藏练习', '从标记的重点开始', 'star', false],
  ] as const;

  function go(mode: string): void {
    openFilter = '';
    const chosen = picks[mode] ?? [];
    const query = chosen.length ? '?modules=' + chosen.map(encodeURIComponent).join(',') : '';
    void navigate('/practice/' + mode + query);
  }

  onMount(async () => {
    restorePicks();
    data = await api<ModesResponse>('/api/modes');
  });
</script>

<svelte:window onclick={() => { if (openFilter) openFilter = ''; }} />

{#snippet filter(mode: string)}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="module-filter" onclick={(event) => event.stopPropagation()}>
    <button
      class="module-select"
      class:has-picks={moduleCountOf(mode) > 0}
      type="button"
      aria-expanded={openFilter === mode}
      onclick={(event) => { event.stopPropagation(); toggleFilter(mode); }}
    >
      <span>{moduleCountOf(mode) ? '已选 ' + moduleCountOf(mode) + ' 个模块' : '全部模块'}</span>
      <Icon name="chevron" size={14} />
    </button>
    {#if openFilter === mode}
      <div class="module-list">
        <div class="module-list-body">
          {#each moduleList as entry (entry.module)}
            <label class="module-option">
              <input
                type="checkbox"
                checked={(picks[mode] ?? []).includes(entry.module)}
                onchange={() => togglePick(mode, entry.module)}
              />
              <span class="module-option-name">{entry.module}</span>
              <em>{entry.n} 题</em>
            </label>
          {:else}
            <p class="muted small">题库还没有模块。</p>
          {/each}
        </div>
        <div class="module-list-foot">
          <span class="muted small">不勾 = 全部模块</span>
          {#if moduleCountOf(mode)}
            <button class="text-btn" type="button" onclick={() => clearPicks(mode)}>清空</button>
          {/if}
        </div>
      </div>
    {/if}
  </div>
{/snippet}

<section class="page">
  <div class="page-heading">
    <div>
      <p class="eyebrow">FOCUS &amp; UNDERSTAND</p>
      <h1>今天，怎么练？</h1>
      <p class="lede">给自己一段不被打扰的时间。</p>
    </div>
  </div>

  <div class="mode-grid practice-modes" id="practice">
    <!-- 复习：占满一整行，带模块筛选 -->
    <div
      class="panel mode-card review-card"
      role="link"
      tabindex="0"
      onclick={() => go('review')}
      onkeydown={(event) => { if ((event as KeyboardEvent).key === 'Enter') go('review'); }}
    >
      <Icon name="history" size={18} />
      <span class="review-card-text">
        <strong>今日复习</strong>
        <span>{data ? (data.review_due ? data.review_due + ' 题今天到期，先复习再练新题' : '暂无到期题目，按记忆曲线排定') : ''}</span>
      </span>
      {#if data?.review_due}<span class="review-count">{data.review_due} 题</span>{/if}
      {@render filter('review')}
      <Icon name="chevron" size={16} />
    </div>

    {#each CARDS as [mode, title, desc, icon, filterable] (mode)}
      <div
        class="panel mode-card"
        role="link"
        tabindex="0"
        onclick={() => go(mode)}
        onkeydown={(event) => { if ((event as KeyboardEvent).key === 'Enter') go(mode); }}
      >
        <Icon name={icon} size={18} />
        <strong>{title}</strong>
        <span>{desc}</span>
        {#if filterable}
          {@render filter(mode)}
        {/if}
        <Icon name="chevron" size={16} />
      </div>
    {/each}
  </div>

  <div class="exam-layout section-gap" id="exam">
    <form class="panel setup-panel" onsubmit={(event) => { event.preventDefault(); void startExam(); }}>
      <span class="pill">自定义试卷</span>
      <h2 class="roomy">准备好，再出发。</h2>
      <div class="form-grid">
        <label>考试模式
          <select bind:value={examMode}>
            <option value="exam">模拟考试 · 不限时</option>
            <option value="timed">限时考试 · 自动交卷</option>
          </select>
        </label>
        <label>题目数量
          <input type="number" min="1" max="100" bind:value={examCount} />
        </label>
        <label>题目模块
          <select bind:value={examModule}>
            <option value="">全部模块</option>
            {#each data?.modules ?? [] as module (module.module)}<option>{module.module}</option>{/each}
          </select>
        </label>
        <label>题目类型
          <select bind:value={examType}>
            <option value="">全部题型</option>
            <option>单选题</option><option>多选题</option><option>判断题</option><option>填空题</option>
          </select>
        </label>
      </div>
      <div class="form-bottom">
        <button class="button primary" type="submit" disabled={starting}>{starting ? '正在组卷…' : '开始考试'}</button>
      </div>
    </form>
  </div>
</section>
