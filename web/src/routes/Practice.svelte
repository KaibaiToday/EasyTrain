<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type {
    AnswerResult,
    PracticeBatchResponse,
    PracticeItem,
    PracticeQuestionResponse,
    PracticeStartResponse,
  } from '@easytrain/shared';
  import { api, API_BASE, apiUrl } from '../lib/api';
  import Icon from '../components/Icon.svelte';
  import RichText from '../components/RichText.svelte';
  import { navigate, router } from '../router.svelte';

  const MODE_LABELS: Record<string, string> = {
    random: '随机练习',
    sequential: '顺序练习',
    wrong: '错题练习',
    favorites: '收藏练习',
    review: '今日复习',
    single: '单题练习',
  };

  const mode = $derived(router.params.mode ?? 'single');
  const qid = $derived(router.params.qid ? Number(router.params.qid) : 0);
  // 筛选条件来自查询串，必须随路由变化重新求值，否则换模块后仍用旧筛选。
  const filterModule = $derived(new URLSearchParams(router.search).get('module') ?? '');
  const filterModules = $derived(
    (new URLSearchParams(router.search).get('modules') ?? '')
      .split(',')
      .map((value) => decodeURIComponent(value.trim()))
      .filter(Boolean),
  );
  const filterType = $derived(new URLSearchParams(router.search).get('type') ?? '');

  let current = $state<PracticeItem | null>(null);
  let queue = $state<PracticeItem[]>([]);
  let selected = $state<string[]>([]);
  let blank = $state('');
  let result = $state<AnswerResult | null>(null);
  let submitting = $state(false);
  let error = $state('');
  let empty = $state(false);
  let startedAt = $state(0);
  let attemptId = $state('');
  let favorite = $state(false);
  let answered = $state(0);
  let session = $state<number | null>(null);
  let feedbackOpen = $state(false);
  let feedbackReason = $state('答案有误');
  let feedbackNote = $state('');
  let feedbackDone = $state('');
  const served = new Set<number>();

  function uuid(): string {
    return crypto.randomUUID ? crypto.randomUUID() : 'c-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  }

  function resultKey(id: number): string {
    return 'practice-result-' + id;
  }

  function draftKey(id: number): string {
    return 'practice-draft-' + id;
  }

  function saveResult(data: AnswerResult): void {
    if (!current) return;
    try {
      sessionStorage.setItem(resultKey(current.qid), JSON.stringify(data));
      sessionStorage.removeItem(draftKey(current.qid));
    } catch {
      /* 隐私模式忽略 */
    }
  }

  function saveDraft(): void {
    if (!current || result) return;
    try {
      const draft = current.qtype === '填空题' ? (blank ? [blank] : []) : selected;
      if (draft.length) sessionStorage.setItem(draftKey(current.qid), JSON.stringify(draft));
      else sessionStorage.removeItem(draftKey(current.qid));
    } catch {
      /* 忽略 */
    }
  }

  function restore(id: number): void {
    try {
      const stored = sessionStorage.getItem(resultKey(id));
      if (stored) {
        result = JSON.parse(stored) as AnswerResult;
        if (current?.qtype === '填空题') blank = result.user_answer ?? '';
        else selected = String(result.user_answer ?? '').split(',').filter(Boolean);
        return;
      }
      const draft = sessionStorage.getItem(draftKey(id));
      if (draft) {
        const values = JSON.parse(draft) as string[];
        if (current?.qtype === '填空题') blank = values.join(' ');
        else selected = values;
      }
    } catch {
      /* 损坏数据忽略 */
    }
  }

  function forget(id: number): void {
    try {
      sessionStorage.removeItem(resultKey(id));
      sessionStorage.removeItem(draftKey(id));
    } catch {
      /* 忽略 */
    }
  }

  function adopt(item: PracticeItem): void {
    current = item;
    served.add(item.qid);
    selected = [];
    blank = '';
    result = null;
    attemptId = uuid();
    startedAt = performance.now();
    void loadFavorite(item.qid);
  }

  async function loadFavorite(id: number): Promise<void> {
    try {
      const data = await api<{ ok: true; question: { favorite: boolean } }>('/api/questions/' + id);
      favorite = data.question.favorite;
    } catch {
      favorite = false;
    }
  }

  async function toggleFavorite(): Promise<void> {
    if (!current) return;
    const next = !favorite;
    favorite = next;
    try {
      await api('/api/questions/' + current.qid + '/favorite', { method: 'POST', body: JSON.stringify({ on: next }) });
    } catch {
      favorite = !next;
    }
  }

  async function boot(): Promise<void> {
    error = '';
    empty = false;
    try {
      if (qid) {
        const extra = new URLSearchParams({ mode });
        if (filterModule) extra.set('module', filterModule);
        if (filterModules.length) extra.set('modules', filterModules.map(encodeURIComponent).join(','));
        if (filterType) extra.set('type', filterType);
        const data = await api<PracticeQuestionResponse>('/api/practice/question/' + qid + '?' + extra.toString());
        queue = [];
        session = data.session ?? null;
        answered = data.answered ?? 0;
        adopt(data.item);
        restore(data.item.qid);
        return;
      }
      const data = await api<PracticeStartResponse>('/api/practice/start', {
        method: 'POST',
        body: JSON.stringify({ mode, module: filterModule, modules: filterModules, type: filterType }),
      });
      session = data.session ?? null;
      answered = data.answered ?? 0;
      const [first, ...rest] = data.items;
      queue = rest;
      if (first) adopt(first);
      else empty = true;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '加载失败';
    }
  }

  function pick(id: string): void {
    if (result || submitting || !current) return;
    if (current.qtype === '多选题') {
      selected = selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id];
      if (selected.length > 1) selected.sort();
    } else {
      selected = [id];
    }
    saveDraft();
  }

  async function submit(): Promise<void> {
    if (!current || result || submitting) return;
    const answers = current.qtype === '填空题' ? (blank.trim() ? [blank.trim()] : []) : selected;
    if (!answers.length) {
      error = current.qtype === '多选题' ? '多选题需选全所有正确选项。' : '请先作答。';
      return;
    }
    submitting = true;
    error = '';
    try {
      const data = await api<AnswerResult>('/api/practice/answer', {
        method: 'POST',
        body: JSON.stringify({
          qid: current.qid,
          answer: answers,
          mode,
          client_id: attemptId,
          elapsed_ms: Math.round(performance.now() - startedAt),
          // 顺序练习要按同一筛选条件记录进度，服务端据此生成进度键
          module: filterModule,
          modules: filterModules,
          type: filterType,
        }),
      });
      if (!result && !data.duplicate) answered += 1;
      result = data;
      saveResult(data);
      if (data.session) session = data.session;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '提交失败';
    } finally {
      submitting = false;
    }
  }

  async function next(): Promise<void> {
    if (queue.length) {
      adopt(queue[0] as PracticeItem);
      queue = queue.slice(1);
      return;
    }
    try {
      const exclude = [...served].slice(-20);
      const data = await api<PracticeBatchResponse>('/api/practice/batch', {
        method: 'POST',
        body: JSON.stringify({ mode, count: 2, exclude, module: filterModule, modules: filterModules, type: filterType }),
      });
      const [first, ...rest] = data.items;
      if (!first) {
        empty = true;
        current = null;
        return;
      }
      adopt(first);
      queue = rest;
    } catch {
      void navigate('/modes');
    }
  }

  async function retry(): Promise<void> {
    if (!current) return;
    const id = current.qid;
    forget(id);
    result = null;
    selected = [];
    await boot();
    if (current && current.qid !== id) {
      // 单题模式重练时直接回到同一题
      await navigate('/practice/' + mode + '/' + id);
    }
  }

  async function endPractice(): Promise<void> {
    try {
      const data = await api<{ ok: true; session: number | null }>('/api/practice/end', {
        method: 'POST',
        body: JSON.stringify({ session }),
      });
      session = null;
      if (data.session) await navigate('/history/' + data.session);
      else await navigate('/modes');
    } catch {
      await navigate('/modes');
    }
  }

  async function sendFeedback(): Promise<void> {
    if (!current) return;
    try {
      await api('/api/questions/' + current.qid + '/feedback', {
        method: 'POST',
        body: JSON.stringify({ reason: feedbackReason, note: feedbackNote }),
      });
      feedbackDone = '已提交，管理员会看到';
      feedbackOpen = false;
      feedbackNote = '';
    } catch {
      feedbackDone = '提交失败，请稍后再试';
    }
  }

  /**
   * 离开练习时自动归档当前会话（历史页只展示已结束的会话）。
   * keepalive 让请求在页面卸载后仍能发出；失败无害——会话保持打开，下次进入会复用。
   */
  function archiveSession(): void {
    if (session === null) return;
    const id = session;
    session = null;
    try {
      void fetch(apiUrl('/api/practice/end'), {
        method: 'POST',
        credentials: API_BASE ? 'include' : 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: id }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* 隐私模式等场景忽略 */
    }
  }

  // navigate / popstate 都先更新 router.path 再换视图，所以销毁时读到的已是新路径；
  // 仍在练习路由之间的跳转（换模式、单题重练）不归档，保持会话连续。
  onDestroy(() => {
    if (!router.path.startsWith('/practice')) archiveSession();
  });

  const userAnswerText = $derived(
    current?.qtype === '填空题'
      ? (result?.user_answer ?? '')
      : (result?.user_answer ?? '')
          .split(',')
          .filter(Boolean)
          .map((value) => current?.options.find((item) => item.id === value)?.letter ?? value)
          .sort()
          .join(''),
  );

  const answerText = $derived(
    current?.qtype === '填空题'
      ? (result?.answer_text ?? result?.answer_ids?.[0] ?? '')
      : (result?.answer_ids ?? [])
          .map((id) => current?.options.find((item) => item.id === id)?.letter ?? id)
          .join(''),
  );

  /** 判题返回里带着每个选项的解析；服务端没写解析时是空串。 */
  function explainOf(optionId: string): string {
    return result?.options.find((item) => item.id === optionId)?.explanation ?? '';
  }

  /**
   * 判题着色：正确项一律绿（无论是否选中），用户选中的错误项红，其余保持中性。
   *
   * 「漏选」只在多选题成立：单选题必须选一项，没选中的正确项算不上漏选。
   * 多选漏掉的那一项颜色同样是绿，但要挂 missed 与「已选对」区分开 ——
   * 否则「我选对了 A」和「我漏了 B」会显示成完全一样的两行，看不出失分点。
   */
  function stateOf(option: { id: string }): string {
    if (!result) return '';
    const key = (result.answer_ids ?? []).includes(option.id);
    const picked = selected.includes(option.id);
    if (key) return !picked && current?.qtype === '多选题' ? 'correct missed' : 'correct';
    return picked ? 'incorrect' : '';
  }

  onMount(() => {
    window.addEventListener('pagehide', archiveSession);
    void boot();
    return () => window.removeEventListener('pagehide', archiveSession);
  });
</script>

<section class="page focus-page">
  <div class="page-heading">
    <div>
      <p class="eyebrow">FOCUS &amp; UNDERSTAND</p>
      <h1>{MODE_LABELS[mode] ?? '题目详情'}</h1>
      <p class="lede">先理解这一题，再向前一步。</p>
    </div>
    {#if current}<span class="mobile-only quiet focus-progress">已练 {answered} 题</span>{/if}
    <a class="button desktop-only" href="/modes">返回</a>
  </div>

  {#if error}<div class="notice error">{error}</div>{/if}

  {#if current}
    <div class="session-layout">
      {#key current.qid}
      <section class="panel question-card">
        <div class="question-card-top">
          <span class="eyebrow">QUESTION {current.qid}</span>
          <div class="actions">
            <span class="pill">{current.qtype}</span>
            <span class="quiet small">{current.module} · {current.difficulty}</span>
          </div>
        </div>

        <h2 class="question-stem">{#if current.stem}<RichText text={current.stem} />{:else}这道题还缺少题干{/if}</h2>

        <form onsubmit={(event) => { event.preventDefault(); void submit(); }}>
            <fieldset class="answer-options" disabled={!!result}>
              <legend class="sr-only">{current.qtype}作答</legend>
              {#if current.qtype === '填空题'}
                <label>你的答案<textarea rows="2" value={blank} oninput={(event) => { blank = event.currentTarget.value; saveDraft(); }} placeholder="填写答案" disabled={submitting}></textarea></label>
              {:else}
                {#each current.options as option (option.id)}
                  {@const state = stateOf(option)}
                  <label class="answer-option {state}">
                    <input
                      type={current.qtype === '多选题' ? 'checkbox' : 'radio'}
                      name="answer"
                      value={option.id}
                      checked={selected.includes(option.id)}
                      disabled={!!result || submitting}
                      onchange={() => pick(option.id)}
                    />
                    {#if current.qtype !== '判断题'}<span class="option-letter">{option.letter}</span>{/if}
                    <span class="option-text">
                      <RichText text={option.description} />
                      {#if state.includes('missed')}<span class="option-tag">漏选</span>{/if}
                      {#if result && explainOf(option.id)}
                        <span class="option-explain"><RichText text={explainOf(option.id)} /></span>
                      {/if}
                    </span>
                  </label>
                {/each}
              {/if}
            </fieldset>

            {#if !result}
              <div class="form-bottom answer-hint">
                <span class="muted small">{current.qtype === '多选题' ? '多选题需选全所有正确选项' : '提交后查看答案与解析'}</span>
                <button class="button primary desktop-only" type="submit" disabled={submitting}>{submitting ? '提交中…' : '提交答案'}</button>
              </div>
            {/if}
          </form>

          {#if result}
            <div class="feedback {result.correct ? '' : 'wrong'}" role="status">
              <h3>{result.correct ? '回答正确' : '再巩固一下'}</h3>
              <p>你的答案：{userAnswerText || '未作答'} · 正确答案：{answerText}</p>
            </div>
            {#if result.question_explanation}
              <div class="answer-explain">
                <p class="eyebrow">解析</p>
                <p><RichText text={result.question_explanation} /></p>
              </div>
            {/if}
            <div class="form-bottom desktop-only">
              <button class="subtle-link" type="button" onclick={retry}>再练一次</button>
              <button class="button primary" type="button" onclick={next}>下一题</button>
            </div>
          {/if}

        <details class="feedback-box" bind:open={feedbackOpen}>
          <summary>这道题有问题？反馈给管理员</summary>
          <form class="feedback-form" onsubmit={(event) => { event.preventDefault(); void sendFeedback(); }}>
            <label>问题类型
              <select bind:value={feedbackReason}>
                {#each ['答案有误', '解析不清', '题干缺失', '选项重复', '其他'] as reason (reason)}<option>{reason}</option>{/each}
              </select>
            </label>
            <label>补充说明 <span class="muted small">可选</span>
              <textarea rows="2" bind:value={feedbackNote} placeholder="例如：答案应为 C，或解析有误"></textarea>
            </label>
            <div class="form-bottom"><button class="button compact" type="submit">提交反馈</button></div>
            {#if feedbackDone}<p class="muted small">{feedbackDone}</p>{/if}
          </form>
        </details>
      </section>
      {/key}

      <aside class="panel padded answer-sheet desktop-only">
        <p class="eyebrow">YOUR PROGRESS</p>
        <div class="big-number">{answered}<span> 题</span></div>
        <p class="muted small">已练习 {answered} 道题</p>
        <progress value={answered} max={Math.max(answered, 1)}>{answered}</progress>
        <hr />
        <button class="button full-width" type="button" onclick={toggleFavorite}>{favorite ? '取消收藏' : '收藏这道题'}</button>
        <button class="button full-width" type="button" onclick={endPractice}>结束本次练习</button>
        <a class="subtle-link block-link" href="/questions">返回题库</a>
      </aside>
    </div>
  {:else if empty}
    <section class="panel empty-state">
      <h2>{mode === 'review' ? '今天没有到期要复习的题' : '这一轮，先到这里'}</h2>
      <p>{mode === 'review' ? '按记忆曲线，下一次复习还没到时间。可以做一轮随机练习，或去错题本看看。' : '当前模式下没有可练习的题目。你可以切换题库、添加题目，或从头顺序练习。'}</p>
      <div class="actions">
        <a class="button" href="/questions">查看题库</a>
        <a class="button primary" href="/practice/sequential">顺序练习</a>
      </div>
    </section>
  {:else}
    <div class="skeleton-page" aria-busy="true"></div>
  {/if}
</section>

{#if current}
  <nav class="mobile-dock focus-dock acrylic" aria-label="练习操作">
    <a class="dock-tool" href="/modes" aria-label="更多功能"><Icon name="menu" size={21} /><span>更多</span></a>
    <button class="dock-tool" class:saved={favorite} type="button" aria-label={favorite ? '取消收藏' : '收藏这道题'} onclick={toggleFavorite}>
      <Icon name="star" size={21} /><span>{favorite ? '已收藏' : '收藏'}</span>
    </button>
    <button class="dock-tool" type="button" aria-label="结束本次练习" onclick={endPractice}>
      <Icon name="check" size={21} /><span>结束</span>
    </button>
    {#if result}
      <button class="button primary" type="button" onclick={next}>下一题</button>
    {:else}
      <button class="button primary" type="button" disabled={submitting} onclick={submit}>{submitting ? '提交中…' : '提交答案'}</button>
    {/if}
  </nav>
{/if}