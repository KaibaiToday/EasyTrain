<script lang="ts">
  import { onMount } from 'svelte';
  import { isMaintainerOrAbove, plainRich, type ModesResponse, type QuestionsResponse } from '@easytrain/shared';
  import Pagination from '../components/Pagination.svelte';
  import Icon from '../components/Icon.svelte';
  import { api, API_BASE, apiUrl } from '../lib/api';
  import { apiMessage } from '../lib/format';
  import { session } from '../lib/session.svelte';
  import { navigate, router } from '../router.svelte';

  const scope = $derived(router.path.startsWith('/favorites') ? 'favorites' : router.path.startsWith('/wrong') ? 'wrong' : 'all');
  const scopeLabel = $derived(scope === 'favorites' ? '我的收藏' : scope === 'wrong' ? '错题集' : '题库');
  const scopeLede = $derived(
    scope === 'favorites'
      ? '标记过的重点，值得再看一遍。'
      : scope === 'wrong'
        ? '错过的题，正是可以补上的地方。'
        : '让每一道题，都成为你的知识储备。',
  );

  let data = $state<QuestionsResponse | null>(null);
  let meta = $state<ModesResponse | null>(null);
  let search = $state('');
  let type = $state('');
  let module = $state('');
  let difficulty = $state('');
  let page = $state(1);
  let loading = $state(false);
  let error = $state('');
  let message = $state('');
  let summaryOpen = $state(typeof window === 'undefined' ? true : window.matchMedia('(min-width: 961px)').matches);
  /** 手机首屏只留搜索框：筛选默认收起，别让三个下拉占掉半屏。 */
  let filterOpen = $state(typeof window === 'undefined' ? true : window.matchMedia('(min-width: 768px)').matches);
  let selected = $state<number[]>([]);
  let busy = $state('');

  const canManageQuestions = $derived(isMaintainerOrAbove(session.user?.role));
  const filtered = $derived(Boolean(search || type || module || difficulty));
  const activeFilters = $derived([type, module, difficulty].filter(Boolean).length);
  const pageIds = $derived((data?.items ?? []).map((item) => item.id));
  const allSelected = $derived(pageIds.length > 0 && pageIds.every((id) => selected.includes(id)));

  function toggleSelect(id: number): void {
    selected = selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id];
  }

  function toggleAll(): void {
    selected = allSelected ? [] : [...pageIds];
  }

  async function deleteIds(ids: number[]): Promise<void> {
    if (!ids.length) return;
    const hint = ids.length === 1
      ? '确认删除这道题？'
      : '确认删除选中的 ' + ids.length + ' 道题？';
    if (!confirm(hint + '相关答题记录、收藏、复习计划与反馈会一并清除，且无法恢复。')) return;
    busy = 'delete';
    try {
      await api('/api/admin/questions/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) });
      message = '已删除 ' + ids.length + ' 道题。';
      selected = [];
      await load();
    } catch (cause) {
      message = apiMessage(cause, '删除失败，请稍后重试。');
    } finally {
      busy = '';
    }
  }

  /** 请求代次：搜索/筛选/翻页并发时只让最新一次请求写入状态（乱序防护）。 */
  let loadSeq = 0;

  async function load(): Promise<void> {
    const seq = ++loadSeq;
    loading = true;
    error = '';
    selected = [];
    const params = new URLSearchParams({ scope, page: String(page) });
    if (search) params.set('search', search);
    if (type) params.set('type', type);
    if (module) params.set('module', module);
    if (difficulty) params.set('difficulty', difficulty);
    try {
      const result = await api<QuestionsResponse>('/api/questions?' + params.toString());
      if (seq !== loadSeq) return;
      data = result;
    } catch (cause) {
      if (seq !== loadSeq) return;
      error = apiMessage(cause, '题目列表加载失败，请稍后重试。');
    } finally {
      if (seq === loadSeq) loading = false;
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  function onSearch(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      page = 1;
      void load();
    }, 220);
  }

  function applyFilters(): void {
    page = 1;
    void load();
  }

  function clearFilters(): void {
    search = '';
    type = '';
    module = '';
    difficulty = '';
    page = 1;
    void load();
  }

  async function toggleFavorite(item: { id: number; favorite: boolean }): Promise<void> {
    const next = !item.favorite;
    item.favorite = next;
    try {
      await api('/api/questions/' + item.id + '/favorite', { method: 'POST', body: JSON.stringify({ on: next }) });
    } catch {
      item.favorite = !next;
    }
  }

  function practiceHref(mode: string): string {
    const params = new URLSearchParams();
    if (module) params.set('module', module);
    if (type) params.set('type', type);
    const query = params.toString();
    return '/practice/' + mode + (query ? '?' + query : '');
  }

  /** 导出与「导入题库」页同一份契约：下载模板格式的 JSON 文件（{题目:[…]}，字母答案）。 */
  async function exportAll(): Promise<void> {
    try {
      const response = await fetch(apiUrl('/api/admin/export'), {
        credentials: API_BASE ? 'include' : 'same-origin',
      });
      if (!response.ok) throw new Error('http_' + response.status);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = '题库.json';
      link.click();
      URL.revokeObjectURL(url);
      message = '已导出题库文件，可到「导入题库」页重新导入。';
    } catch (cause) {
      message = apiMessage(cause, '导出失败，请稍后重试。');
    }
  }

  onMount(async () => {
    void load();
    meta = await api<ModesResponse>('/api/modes').catch(() => null);
  });
</script>

<section class="page library-page">
  <div class="page-heading">
    <div>
      <p class="eyebrow">QUESTION LIBRARY</p>
      <h1>{scopeLabel}</h1>
      <p class="lede">{scopeLede}</p>
    </div>
    {#if scope === 'all'}
      {#if canManageQuestions}
        <a class="button primary" href="/admin/new" onclick={(event) => { event.preventDefault(); void navigate('/admin/new'); }}>添加题目</a>
      {/if}
    {:else}
      <a class="button primary" href={practiceHref(scope)} onclick={(event) => { event.preventDefault(); void navigate(practiceHref(scope)); }}>开始复习</a>
    {/if}
  </div>

  {#if scope === 'all'}
    <details class="bank-summary" bind:open={summaryOpen}>
      <summary>{(meta?.total ?? data?.total ?? 0)} 道题 · 题库概况</summary>
      <div class="bank-intro">
        <section class="inventory panel">
          <div class="inventory-main">
            <span class="label">我的题库</span>
            <div class="big-number">{meta?.total ?? 0}<span>题</span></div>
            <span class="quiet">知识，一点点积累</span>
          </div>
          <div class="inventory-breakdown">
            {#each Object.entries(meta?.type_counts ?? {}) as [name, count] (name)}
              <div><span class="type-dot"></span><span>{name}</span><strong>{count}</strong></div>
            {/each}
            <div class="inventory-foot">单选 · 多选 · 判断 · 填空</div>
          </div>
        </section>
        <section class="quick-practice panel">
          <span class="label">把知识练熟</span>
          <h2>从一道练习开始</h2>
          <p>不求一次记住，只求每次多懂一点。</p>
          <a class="text-button" href={practiceHref('random')} onclick={(event) => { event.preventDefault(); void navigate(practiceHref('random')); }}>随机练习</a>
        </section>
      </div>
    </details>
  {/if}

  <section class="library panel">
    <div class="library-top">
      <nav class="tabs" aria-label="题目集合">
        <a class="tab" class:active={scope === 'all'} aria-current={scope === 'all' ? 'page' : undefined} href="/questions" onclick={(event) => { event.preventDefault(); void navigate('/questions'); }}>全部题目{#if scope === 'all' && data}<span>{data.total}</span>{/if}</a>
        <a class="tab" class:active={scope === 'favorites'} aria-current={scope === 'favorites' ? 'page' : undefined} href="/favorites" onclick={(event) => { event.preventDefault(); void navigate('/favorites'); }}>我的收藏</a>
        <a class="tab" class:active={scope === 'wrong'} aria-current={scope === 'wrong' ? 'page' : undefined} href="/wrong" onclick={(event) => { event.preventDefault(); void navigate('/wrong'); }}>错题集</a>
      </nav>
      {#if canManageQuestions}
        <div class="actions csv-actions">
          <a class="button compact" href="/admin/import" onclick={(event) => { event.preventDefault(); void navigate('/admin/import'); }}>导入</a>
          <button class="button compact" onclick={exportAll}>导出</button>
        </div>
      {/if}
    </div>

    {#if message}<div class="notice success notice-inset" role="status">{message}</div>{/if}

    {#if canManageQuestions && selected.length}
      <div class="bulk-bar" role="status">
        <span>已选 <strong>{selected.length}</strong> 题</span>
        <div class="actions">
          <button class="button compact danger" disabled={busy === 'delete'} onclick={() => void deleteIds(selected)}>
            {busy === 'delete' ? '删除中…' : '删除选中'}
          </button>
          <button class="button compact" onclick={() => (selected = [])}>取消选择</button>
        </div>
      </div>
    {/if}

    <form class="filters" onsubmit={(event) => { event.preventDefault(); applyFilters(); }}>
      <label class="search-field">
        <input type="search" bind:value={search} oninput={onSearch} placeholder="搜索题干、答案或题号" aria-label="搜索题目" enterkeyhint="search" />
      </label>
      <details class="filter-details" bind:open={filterOpen}>
        <summary>筛选{activeFilters > 0 ? ' · 已选 ' + activeFilters + ' 项' : ''}</summary>
        <div class="filter-fields">
          <select bind:value={type} onchange={applyFilters} aria-label="按题型筛选">
            <option value="">全部题型</option>
            <option>单选题</option><option>多选题</option><option>填空题</option><option>判断题</option>
          </select>
          <select bind:value={module} onchange={applyFilters} aria-label="按模块筛选">
            <option value="">全部模块</option>
            {#each meta?.modules ?? [] as row (row.module)}
              <option value={row.module}>{row.module}</option>
            {/each}
          </select>
          <select bind:value={difficulty} onchange={applyFilters} aria-label="按难度筛选">
            <option value="">全部难度</option>
            <option>简单</option><option>中等</option><option>困难</option>
          </select>
          <div class="actions"><button class="button compact" type="submit">应用筛选</button></div>
        </div>
      </details>
    </form>

    {#if error}
      <div class="notice error" role="alert">{error}</div>
      <div class="row row-inset"><button class="button small" onclick={() => void load()}>重试</button></div>
    {:else if loading && !data}
      <div class="skeleton-list" aria-busy="true"><div></div><div></div><div></div></div>
    {:else if data && data.items.length === 0}
      <div class="empty-state">
        <h3>{scope === 'favorites' ? '还没有收藏的题目' : scope === 'wrong' ? '还没有错题' : '没有符合条件的题目'}</h3>
        <p>{scope === 'all' ? '换个筛选条件，或清空搜索再看看。' : '去题库里标记一些重点吧。'}</p>
        <div class="row">
          {#if scope === 'all' && filtered}<button class="button" onclick={clearFilters}>清空筛选</button>{/if}
          <a class="button" href="/questions" onclick={(event) => { event.preventDefault(); void navigate('/questions'); }}>回到全部题目</a>
        </div>
      </div>
    {:else if data}
      <div class="table-wrap is-stacked">
        <table class="question-table stack-table">
          <thead>
            <tr>
              {#if canManageQuestions}
                <th class="select-col">
                  <input type="checkbox" checked={allSelected} aria-label="全选本页题目" onchange={toggleAll} />
                </th>
              {/if}
              <th>题号</th><th>题目</th><th>题型</th><th>模块</th><th>难度</th><th class="right">操作</th>
            </tr>
          </thead>
          <tbody>
            {#each data.items as item (item.id)}
              <tr>
                {#if canManageQuestions}
                  <td class="select-col" data-label="选择">
                    <label class="select-hit">
                      <input
                        type="checkbox"
                        checked={selected.includes(item.id)}
                        aria-label={'选择第 ' + item.id + ' 题'}
                        onchange={() => toggleSelect(item.id)}
                      />
                    </label>
                  </td>
                {/if}
                <td class="quiet small" data-label="题号">{item.id}</td>
                <td class="stack-main">
                  <a class="question-title" href={'/practice/single/' + item.id} onclick={(event) => { event.preventDefault(); void navigate('/practice/single/' + item.id); }}>{plainRich(item.stem)}</a>
                </td>
                <td data-label="题型">{item.qtype}</td>
                <td class="quiet" data-label="模块">{item.module}</td>
                <td class="quiet" data-label="难度">{item.difficulty}</td>
                <td class="stack-actions right" data-label="操作">
                  <div class="actions row-actions">
                    {#if canManageQuestions}
                      <button class="text-btn" onclick={() => navigate('/admin/edit/' + item.id)}>编辑</button>
                      <button class="text-btn danger" disabled={busy === 'delete'} onclick={() => void deleteIds([item.id])}>删除</button>
                    {/if}
                    <button class="icon-button" aria-label={item.favorite ? '取消收藏' : '收藏'} aria-pressed={item.favorite} onclick={() => toggleFavorite(item)}><Icon name="star" size={18} /></button>
                  </div>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <Pagination page={data.page} pages={data.pages} onchange={(next) => { page = next; void load(); }} />
    {/if}
  </section>
</section>