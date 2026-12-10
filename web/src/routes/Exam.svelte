<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
import { formatTime, parseDbTime } from '../lib/format';
  import RichText from '../components/RichText.svelte';
  import { navigate, router } from '../router.svelte';

  type ExamOption = { id: string; letter: string; description: string };
  type ExamItem = {
    qid: number;
    index: number;
    stem: string;
    qtype: string;
    module: string;
    options: ExamOption[];
    user_answer?: string;
    correct?: number;
    answer_letters?: string;
    answer_text?: string;
    explanation?: string;
    option_explanations?: Record<string, string>;
  };
  type ExamSession = {
    id: number;
    mode: string;
    start_time: string;
    duration: number;
    ends_at?: string | null;
    count: number;
    completed?: number;
    score?: number | null;
  };

  let session = $state<ExamSession | null>(null);
  let items = $state<ExamItem[]>([]);
  let answers = $state<Record<string, string[]>>({});
  let remaining = $state(0);
  let score = $state<number | null>(null);
  let busy = $state(false);
  let error = $state('');
  let loading = $state(true);
  let autoSubmitted = $state(false);
  let currentIndex = $state(0);
  let sheetEl = $state<HTMLDialogElement | null>(null);

  let setupMode = $state('exam');
  let setupCount = $state(10);
  let setupModule = $state('');
  let setupType = $state('');
  let modules = $state<{ module: string; n: number }[]>([]);

  const completed = $derived(score !== null);
  function isAnswered(item: ExamItem): boolean {
    const values = answers[item.qid] ?? [];
    return item.qtype === '填空题' ? Boolean(values[0]?.trim()) : values.length > 0;
  }

  const answeredCount = $derived(items.filter(isAnswered).length);
  const unanswered = $derived(items.length - answeredCount);
  const correctCount = $derived(items.filter((item) => item.correct).length);

  /** 限时考试没有 ends_at 字段时，用 start_time + duration 推算截止时间。 */
  const deadline = $derived(
    session && session.mode === 'timed' && session.duration
      ? parseDbTime(session.start_time) + session.duration * 1000
      : 0,
  );

  function draftKey(): string {
    return session ? 'exam-draft-' + session.id : '';
  }

  function saveDraft(): void {
    const key = draftKey();
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(answers));
    } catch {
      /* 隐私模式忽略 */
    }
  }

  function clearDraft(): void {
    const key = draftKey();
    if (!key) return;
    try {
      localStorage.removeItem(key);
    } catch {
      /* 忽略 */
    }
  }

  /** 两个入口（直接打开 /exam/:id 与恢复 /exam/current）共用同一份草稿，避免恢复分支用空白答案覆盖原草稿。 */
  function restoreDraft(id: number): void {
    try {
      const saved = localStorage.getItem('exam-draft-' + id);
      if (saved) answers = JSON.parse(saved) as Record<string, string[]>;
    } catch {
      /* 忽略损坏草稿 */
    }
  }

  function tick(): void {
    if (!deadline || completed) return;
    remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    if (remaining <= 0 && !autoSubmitted) {
      autoSubmitted = true;
      void submit(true);
    }
  }

  function pick(qid: number, optionId: string, multiple: boolean): void {
    if (completed) return;
    const current = answers[qid] ?? [];
    if (multiple) {
      answers[qid] = current.includes(optionId) ? current.filter((value) => value !== optionId) : [...current, optionId];
    } else {
      answers[qid] = [optionId];
    }
    saveDraft();
  }

  function setBlank(qid: number, value: string): void {
    if (completed) return;
    answers[qid] = value ? [value] : [];
    saveDraft();
  }

  function userLetters(item: ExamItem): string {
    if (item.qtype === '填空题') return item.user_answer || '未作答';
    const ids = (item.user_answer ?? '').split(',').filter(Boolean);
    if (!ids.length) return '未作答';
    return ids
      .map((value) => item.options.find((option) => option.id === value)?.letter ?? value)
      .sort()
      .join('');
  }

  function mmss(seconds: number): string {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return m + ':' + s;
  }

  function jump(index: number): void {
    const next = Math.min(Math.max(index, 0), items.length - 1);
    currentIndex = next;
    const node = document.getElementById('exam-question-' + (next + 1));
    if (node) {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      node.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    }
    closeSheet();
  }

  function openSheet(): void {
    sheetEl?.showModal();
  }

  function closeSheet(): void {
    sheetEl?.close();
  }

  /** 滚动时同步“第几题”，底部操作条据此显示题号。 */
  function syncPosition(): void {
    if (completed || !items.length) return;
    let active = 0;
    items.forEach((item, index) => {
      const node = document.getElementById('exam-question-' + (index + 1));
      if (node && node.getBoundingClientRect().top <= 160) active = index;
    });
    currentIndex = active;
  }

  async function load(): Promise<void> {
    loading = true;
    error = '';
    try {
      const id = router.params.id ? Number(router.params.id) : 0;
      if (id) {
        const data = await api<{ ok: true; session: ExamSession; items: ExamItem[] }>('/api/exam/' + id);
        session = data.session;
        items = data.items;
        if (data.session.completed) {
          score = data.session.score ?? 0;
          for (const item of data.items) {
            if (item.user_answer) answers[item.qid] = item.qtype === '填空题' ? [item.user_answer] : item.user_answer.split(',').filter(Boolean);
          }
        } else {
          restoreDraft(data.session.id);
          tick();
        }
        return;
      }
      const current = await api<{ ok: true; session: ExamSession | null; items: ExamItem[] }>('/api/exam/current');
      if (current.session) {
        session = current.session;
        items = current.items;
        restoreDraft(current.session.id);
        tick();
      }
    } catch (cause) {
      error = cause instanceof Error && cause.message !== 'http_404' ? cause.message : '试卷加载失败，请稍后重试。';
    } finally {
      loading = false;
    }
  }

  async function start(): Promise<void> {
    busy = true;
    error = '';
    const count = Math.min(50, Math.max(1, Number(setupCount) || 10));
    try {
      const result = await api<{ ok: true; id: number }>('/api/exam/start', {
        method: 'POST',
        body: JSON.stringify({ mode: setupMode, count, module: setupModule, type: setupType }),
      });
      // resolve 会重新挂载本页并加载试卷，这里不再重复请求
      await navigate('/exam/' + result.id);
    } catch (cause) {
      error = cause instanceof Error ? '开始考试失败：' + cause.message : '开始考试失败，请稍后重试。';
    } finally {
      busy = false;
    }
  }

  async function submit(auto = false): Promise<void> {
    if (!session || busy) return;
    closeSheet();
    busy = true;
    error = '';
    try {
      const data = await api<{ ok: true; score: number; correct: number; total: number; items: ExamItem[] }>(
        '/api/exam/' + session.id + '/submit',
        { method: 'POST', body: JSON.stringify({ answers }) },
      );
      score = data.score;
      items = data.items;
      for (const item of data.items) {
        if (item.user_answer) answers[item.qid] = item.qtype === '填空题' ? [item.user_answer] : item.user_answer.split(',').filter(Boolean);
        else delete answers[item.qid];
      }
      session = { ...session, completed: 1, score: data.score };
      clearDraft();
      window.scrollTo({ top: 0 });
    } catch (cause) {
      error = auto
        ? '时间到，自动交卷失败，请手动提交试卷。'
        : cause instanceof Error
          ? '交卷失败：' + cause.message
          : '交卷失败，请稍后重试。';
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    void (async () => {
      modules = (await api<{ modules: { module: string; n: number }[] }>('/api/modes').catch(() => ({ modules: [] }))).modules;
      await load();
    })();
    const timer = setInterval(tick, 1000);
    window.addEventListener('scroll', syncPosition, { passive: true });
    return () => {
      clearInterval(timer);
      window.removeEventListener('scroll', syncPosition);
    };
  });
</script>

<section class="page exam-page" class:focus-page={!!session && !completed}>
  <div class="page-heading">
    <div>
      <p class="eyebrow">A MOMENT TO TEST YOURSELF</p>
      <h1>{completed ? '这一次，看见进步' : session ? '专心作答' : '考试'}</h1>
      <p class="lede">
        {completed
          ? '回顾答案，把模糊的地方弄清楚。'
          : session
            ? '所有题目等权计分；交卷后查看答案与解析。'
            : '随机组卷，自定题量与范围。'}
      </p>
    </div>
    <button class="button desktop-only" onclick={() => navigate('/modes')}>{completed ? '再来一场' : '返回学习空间'}</button>
  </div>

  {#if loading}
    <div class="skeleton-list" aria-busy="true"><div></div><div></div></div>
  {:else if error && !session}
    <div class="notice error" role="alert">{error}</div>
    <div class="row">
      <button class="button" onclick={() => void load()}>重试</button>
      <button class="button desktop-only" onclick={() => navigate('/modes')}>返回学习空间</button>
    </div>
  {:else if completed}
    <section class="panel score-panel">
      <div>
        <span class="eyebrow">SCORE</span>
        <div class="big-number">{score}<span>/ 100</span></div>
      </div>
      <div>
        <h2>{score !== null && score >= 60 ? '继续保持，也别忘了回顾。' : '每一处错题，都是下一步的方向。'}</h2>
        <p class="muted">答对 {correctCount} / {items.length} 题 · {formatTime(session?.start_time)} · {session?.mode === 'timed' ? '限时考试' : '模拟考试'}</p>
        <div class="row">
          <button class="button" onclick={() => navigate('/wrong')}>回顾错题</button>
        </div>
      </div>
    </section>

    <div class="exam-result-list">
      {#each items as item (item.qid)}
        <article class="panel question-card exam-question">
          <div class="exam-card-head">
            <span class="eyebrow">QUESTION {String(item.index).padStart(2, '0')} · {item.qtype}</span>
            <span class="exam-verdict {item.correct ? 'ok' : 'bad'}">{item.correct ? '✓ 正确' : '× 错误'}</span>
          </div>
          <h2 class="question-stem"><RichText text={item.stem} /></h2>
          <div class="options">
            {#each item.options as option (option.id)}
              {@const isAnswer = (item.answer_letters ?? '').includes(option.letter)}
              {@const isPicked = (item.user_answer ?? '').split(',').includes(option.id)}
              {@const optionExplain = item.option_explanations?.[option.id]}
              <div
                class="option"
                class:correct={isAnswer}
                class:incorrect={isPicked && !isAnswer}
                class:selected={isPicked}
              >
                <span class="letter">{option.letter}</span>
                <span class="text"><RichText text={option.description} /></span>
                {#if isAnswer}<span class="tag ok">正确答案</span>{:else if isPicked}<span class="tag bad-text">你的选择</span>{/if}
                {#if optionExplain}
                  <span class="explain"><RichText text={optionExplain} /></span>
                {/if}
              </div>
            {/each}
          </div>
          <p class="exam-answer-line">
            你的答案：<strong>{userLetters(item)}</strong> · 正确答案：<strong>{(item.qtype === '填空题' ? item.answer_text : item.answer_letters) || '—'}</strong>
          </p>
          {#if item.explanation}<p class="muted small exam-answer-line">解析：<RichText text={item.explanation} /></p>{/if}
        </article>
      {/each}
    </div>
  {:else if !session}
    <section class="panel padded setup-panel">
      <div class="section-heading">
        <h2>自定义试卷</h2>
        <span class="quiet small">所有题目等权计分</span>
      </div>
      <div class="form-grid">
        <label>考试模式
          <select bind:value={setupMode}>
            <option value="exam">模拟考试 · 不限时</option>
            <option value="timed">限时考试 · 20 分钟自动交卷</option>
          </select>
        </label>
        <label>题目数量
          <input type="number" min="1" max="50" bind:value={setupCount} />
        </label>
        <label>题目模块
          <select bind:value={setupModule}>
            <option value="">全部模块</option>
            {#each modules as row (row.module)}<option value={row.module}>{row.module}</option>{/each}
          </select>
        </label>
        <label>题目类型
          <select bind:value={setupType}>
            <option value="">全部题型</option>
            <option>单选题</option><option>多选题</option><option>填空题</option><option>判断题</option>
          </select>
        </label>
      </div>
      {#if error}<div class="notice error" role="alert">{error}</div>{/if}
      <div class="form-bottom">
        <button class="button primary" disabled={busy} onclick={start}>{busy ? '准备中…' : '开始考试'}</button>
        <span class="muted small">选好题量与范围后，题目会一次性展开，可用答题卡跳转。</span>
      </div>
    </section>
  {:else}
    <div class="panel exam-toolbar acrylic">
      <span class="muted small">共 {items.length} 题 · 已答 {answeredCount} 题{#if unanswered}<span class="desktop-only"> · 还有 {unanswered} 题未作答</span>{/if}</span>
      <span class="row">
        {#if deadline}
          <strong class="timer" class:urgent={remaining <= 60} aria-live="off">{mmss(remaining)}</strong>
        {:else}
          <span class="muted small">不限时</span>
        {/if}
        <button class="button primary compact" disabled={busy} onclick={openSheet}>交卷</button>
      </span>
    </div>

    {#if error}<div class="notice error" role="alert">{error}</div>{/if}

    <nav class="question-nav" aria-label="答题卡">
      {#each items as question, i (question.qid)}
        <button
          class="sheet-cell"
          class:answered={isAnswered(question)}
          class:current={i === currentIndex}
          aria-current={i === currentIndex ? 'true' : undefined}
          aria-label={'第 ' + (i + 1) + ' 题' + (isAnswered(question) ? '，已作答' : '，未作答')}
          onclick={() => jump(i)}
        >
          {i + 1}
        </button>
      {/each}
    </nav>

    {#each items as item, i (item.qid)}
      <article class="panel question-card exam-question" id={'exam-question-' + (i + 1)}>
        <div class="exam-card-head">
          <span class="eyebrow">QUESTION {String(item.index).padStart(2, '0')}</span>
          <span class="row">
            <span class="pill">{item.qtype}</span>
            <span class="muted small">{item.module}</span>
          </span>
        </div>
        <h2 class="question-stem"><RichText text={item.stem} /></h2>
        {#if item.qtype === '填空题'}
          <label>你的答案<textarea class="blank" rows="2" value={answers[item.qid]?.[0] ?? ''} disabled={busy} oninput={(event) => setBlank(item.qid, event.currentTarget.value)}></textarea></label>
        {:else}
        <div class="options">
          {#each item.options as option (option.id)}
            <button
              class="option"
              class:selected={(answers[item.qid] ?? []).includes(option.id)}
              aria-pressed={(answers[item.qid] ?? []).includes(option.id)}
              onclick={() => pick(item.qid, option.id, item.qtype === '多选题')}
            >
              <span class="letter">{option.letter}</span>
              <span class="text"><RichText text={option.description} /></span>
            </button>
          {/each}
        </div>
        {/if}
        {#if item.qtype === '多选题'}<p class="muted small">多选题需选全所有正确选项。</p>{/if}
      </article>
    {/each}

    <div class="exam-submit">
      <span class="muted small">未作答的题目按错误计分。</span>
      <button class="button primary" disabled={busy} onclick={openSheet}>{busy ? '提交中…' : '提交试卷'}</button>
    </div>

    <div class="action-dock">
      <button class="dock-tool" type="button" aria-label="上一题" disabled={currentIndex === 0} onclick={() => jump(currentIndex - 1)}>上一题</button>
      <button class="dock-tool" type="button" aria-label="打开答题卡" onclick={openSheet}>
        <strong>{currentIndex + 1} / {items.length}</strong><span>答题卡</span>
      </button>
      <button class="button primary grow" type="button" disabled={currentIndex >= items.length - 1} onclick={() => jump(currentIndex + 1)}>下一题</button>
    </div>

    <dialog class="bottom-sheet" bind:this={sheetEl} aria-labelledby="exam-sheet-title">
      <div class="section-heading">
        <h2 id="exam-sheet-title">检查答题卡</h2>
        <button class="button small" type="button" onclick={closeSheet}>继续答题</button>
      </div>
      <p>已答 {answeredCount} 题，未答 {unanswered} 题。未作答按错误计分，交卷后不能修改。</p>
      <nav class="question-nav" aria-label="跳转到题目">
        {#each items as question, i (question.qid)}
          <button
            class="sheet-cell"
            class:answered={isAnswered(question)}
            class:current={i === currentIndex}
            aria-label={'第 ' + (i + 1) + ' 题' + (isAnswered(question) ? '，已作答' : '，未作答')}
            onclick={() => jump(i)}
          >
            {i + 1}
          </button>
        {/each}
      </nav>
      <div class="sheet-actions">
        <button class="button" type="button" onclick={closeSheet}>继续答题</button>
        <button class="button primary" type="button" disabled={busy} onclick={() => submit(false)}>{busy ? '提交中…' : '确认交卷'}</button>
      </div>
    </dialog>
  {/if}
</section>