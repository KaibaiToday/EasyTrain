<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { hasRich, insertRich, normalizeMathDelimiters, type RichKind } from '@easytrain/shared';
  import { api } from '../lib/api';
  import RichText from '../components/RichText.svelte';
  import RichToolbar from '../components/RichToolbar.svelte';
  import ImageUpload from '../components/ImageUpload.svelte';
  import { apiMessage } from '../lib/format';
  import { navigate, router } from '../router.svelte';

  type Option = { description: string; explanation: string };
  type TextField = HTMLTextAreaElement | HTMLInputElement;

  let id = $state(Number(router.params.id ?? 0));
  let stem = $state('');
  let qtype = $state('单选题');
  let module = $state('未分组');
  let difficulty = $state('简单');
  let explanation = $state('');
  let options = $state<Option[]>([{ description: '', explanation: '' }]);
  let answer = $state<string[]>([]);
  let blankAnswer = $state('');
  let message = $state('');
  let messageError = $state(false);
  let loading = $state(false);
  let loadError = $state('');
  let busy = $state(false);
  let stemEl = $state<HTMLTextAreaElement | null>(null);
  let explainEl = $state<HTMLTextAreaElement | null>(null);

  const optionLetter = (index: number): string => String.fromCharCode(65 + index);
  const isJudgement = $derived(qtype === '判断题');
  const isBlank = $derived(qtype === '填空题');

  /** 写回绑定值，等 DOM 更新后恢复焦点与选区。 */
  function commit(el: TextField, value: string, start: number, end: number, apply: (next: string) => void): void {
    apply(value);
    void tick().then(() => {
      el.focus();
      el.setSelectionRange(start, end);
    });
  }

  /** 在光标处插入 token。没聚焦过的输入框没有可靠选区，按「追加到末尾」处理。 */
  function insertInto(el: TextField | null, kind: RichKind, apply: (value: string) => void): void {
    if (!el) return;
    const focused = document.activeElement === el;
    const start = focused ? el.selectionStart ?? el.value.length : el.value.length;
    const end = focused ? el.selectionEnd ?? start : start;
    const result = insertRich(el.value, start, end, kind);
    commit(el, result.value, result.start, result.end, apply);
  }

  const uploadSelections = new WeakMap<TextField, { start: number; end: number }>();

  function rememberUpload(el: TextField | null): void {
    if (!el) return;
    const focused = document.activeElement === el;
    uploadSelections.set(el, {
      start: focused ? el.selectionStart ?? el.value.length : el.value.length,
      end: focused ? el.selectionEnd ?? el.value.length : el.value.length,
    });
  }

  function insertUpload(el: TextField | null, url: string, apply: (value: string) => void): void {
    if (!el) return;
    const selection = uploadSelections.get(el);
    const start = Math.min(selection?.start ?? el.value.length, el.value.length);
    const end = Math.min(selection?.end ?? start, el.value.length);
    const token = '[!image:' + url + ']';
    const caret = start + token.length;
    commit(el, el.value.slice(0, start) + token + el.value.slice(end), caret, caret, apply);
  }

  const uploadStem = (url: string) => insertUpload(stemEl, url, (value) => (stem = value));
  const uploadExplanation = (url: string) => insertUpload(explainEl, url, (value) => (explanation = value));

  /** 粘贴时把 `\[…\]` / `\(…\)` 归一成 `$…$`；没命中就交回浏览器默认粘贴。 */
  function pasteInto(event: ClipboardEvent, el: TextField | null, apply: (value: string) => void): void {
    if (!el) return;
    const raw = event.clipboardData?.getData('text/plain') ?? '';
    const normalized = normalizeMathDelimiters(raw);
    if (normalized === raw) return;
    event.preventDefault();
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const caret = start + normalized.length;
    commit(el, el.value.slice(0, start) + normalized + el.value.slice(end), caret, caret, apply);
  }

  function toggleAnswer(index: number): void {
    const value = String(index + 1);
    if (qtype === '多选题') {
      answer = answer.includes(value) ? answer.filter((item) => item !== value) : [...answer, value].sort();
    } else {
      answer = answer.includes(value) ? [] : [value];
    }
  }

  function addOption(): void {
    options = [...options, { description: '', explanation: '' }];
  }

  function removeOption(index: number): void {
    if (options.length <= 1) return;
    const value = String(index + 1);
    options = options.filter((_, i) => i !== index);
    answer = answer
      .filter((item) => item !== value)
      .map((item) => (Number(item) > index + 1 ? String(Number(item) - 1) : item));
  }

  function validate(): string {
    if (!stem.trim()) return '请先填写题干。';
    if (isBlank) return blankAnswer.trim() ? '' : '填空题请填写标准答案。';
    const filled = options.filter((option) => option.description.trim());
    if (filled.length < 2) return '至少需要两个有内容的选项。';
    if (!answer.length) return '请点选正确答案（绿色勾）。';
    return '';
  }

  async function save(): Promise<void> {
    const problem = validate();
    if (problem) {
      message = problem;
      messageError = true;
      return;
    }
    busy = true;
    message = '';
    messageError = false;
    try {
      const data = await api<{ ok: true; id: number }>('/api/admin/questions', {
        method: 'POST',
        body: JSON.stringify({
          id: id || undefined,
          stem,
          qtype,
          module,
          difficulty,
          explanation,
          options: isBlank ? [] : options,
          answer: isBlank ? [blankAnswer.trim()] : answer,
        }),
      });
      message = id ? '已保存修改。' : '已创建题目 #' + data.id + '，可以继续补充解析。';
      messageError = false;
      if (!id) {
        await navigate('/admin/edit/' + data.id);
      } else {
        id = data.id;
      }
    } catch (cause) {
      message = apiMessage(cause, '保存失败，请稍后重试。');
      messageError = true;
    } finally {
      busy = false;
    }
  }

  async function load(): Promise<void> {
    if (!id) return;
    loading = true;
    loadError = '';
    try {
      const data = await api<{
        ok: true;
        question: { stem: string; qtype: string; module: string; difficulty: string; explanation: string; options: Option[]; answer: string[] };
      }>('/api/admin/questions/' + id);
      const question = data.question;
      stem = question.stem;
      qtype = question.qtype;
      module = question.module;
      difficulty = question.difficulty;
      explanation = question.explanation;
      options = question.options.length ? question.options.map((option) => ({ description: option.description, explanation: option.explanation })) : [{ description: '', explanation: '' }];
      if (question.qtype === '填空题') blankAnswer = question.answer[0] ?? '';
      else answer = question.answer.map(String);
    } catch (cause) {
      loadError = apiMessage(cause, '题目加载失败，可能已被删除。');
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
      <p class="eyebrow">ADMINISTRATION</p>
      <h1>{id ? '编辑题目 #' + id : '新增题目'}</h1>
      <p class="lede">题干、选项与答案会立即进入题库；保存后可以继续修改。</p>
    </div>
    <div class="row">
      <button class="button desktop-only" onclick={() => navigate('/questions')}>返回题库</button>
      {#if id}<button class="button" onclick={() => navigate('/practice/single/' + id)}>预览这道题</button>{/if}
    </div>
  </div>

  {#if loadError}
    <div class="notice error" role="alert">{loadError}</div>
    <div class="row"><button class="button" onclick={() => void load()}>重试</button></div>
  {:else if loading}
    <div class="skeleton-list" aria-busy="true"><div></div><div></div></div>
  {:else}
    {#if message}
      <div class="notice {messageError ? 'error' : 'success'}" role="status">{message}</div>
    {/if}

    <section class="panel padded setup-panel editor-panel">
      <div class="section-heading"><h2>题目内容</h2><span class="quiet small">{isBlank ? '必填：题干、标准答案' : '必填：题干、选项、答案'}</span></div>
      <label>题干<textarea class="blank" rows="3" bind:this={stemEl} bind:value={stem} placeholder="粘贴或输入题干" onpaste={(event) => pasteInto(event, stemEl, (value) => (stem = value))}></textarea></label>
      <RichToolbar oninsert={(kind) => insertInto(stemEl, kind, (value) => (stem = value))} />
      <ImageUpload onchoose={() => rememberUpload(stemEl)} onuploaded={uploadStem} />
      <p class="quiet small field-hint">支持 <code>[!image:https://…|图注]</code> 插图、<code>$…$</code> 行内公式、<code>$$…$$</code> 块级公式；选项与选项解析同样可以用。</p>
      {#if stem.trim()}
        <div class="field-preview field-preview-stem"><span class="field-preview-label">题干预览</span><RichText text={stem} /></div>
      {/if}
      <div class="form-row three section-gap">
        <label>题型
          <select bind:value={qtype}>
            <option>单选题</option><option>多选题</option><option>填空题</option><option>判断题</option>
          </select>
        </label>
        <label>模块<input bind:value={module} placeholder="例如 高一化学-基本机理常识" /></label>
        <label>难度
          <select bind:value={difficulty}><option>简单</option><option>中等</option><option>困难</option></select>
        </label>
      </div>
      <label class="section-gap">总解析<textarea class="blank" rows="2" bind:this={explainEl} bind:value={explanation} placeholder="讲解这道题的思路（可留空）" onpaste={(event) => pasteInto(event, explainEl, (value) => (explanation = value))}></textarea></label>
      <RichToolbar oninsert={(kind) => insertInto(explainEl, kind, (value) => (explanation = value))} />
      <ImageUpload onchoose={() => rememberUpload(explainEl)} onuploaded={uploadExplanation} />
      {#if explanation.trim()}
        <div class="field-preview"><span class="field-preview-label">解析预览</span><RichText text={explanation} /></div>
      {/if}
    </section>

    {#if isBlank}
      <section class="panel padded section-gap">
        <label>标准答案<textarea class="blank" rows="2" bind:value={blankAnswer} placeholder="填写完整答案"></textarea></label>
        <p class="quiet small field-hint">填写一段完整文本。判分忽略首尾空白，其余字符须一致。</p>
      </section>
    {:else}
    <section class="panel padded section-gap">
      <div class="section-heading">
        <h2>选项</h2>
        <span class="quiet small">{isJudgement ? '判断题默认「正确 / 错误」两个选项' : qtype === '多选题' ? '可标记多个正确选项' : '点「设为正确」标记正确答案'}</span>
      </div>
      {#each options as option, index (index)}
        {@const richDescription = hasRich(option.description)}
        {@const richExplanation = hasRich(option.explanation)}
        <div class="option-row">
          <input bind:value={option.description} placeholder={'选项 ' + optionLetter(index) + ' 内容'} aria-label={'选项 ' + optionLetter(index) + ' 内容'} onpaste={(event) => pasteInto(event, event.currentTarget, (value) => (option.description = value))} />
          <input bind:value={option.explanation} placeholder="选项解析（可留空）" aria-label={'选项 ' + optionLetter(index) + ' 解析'} onpaste={(event) => pasteInto(event, event.currentTarget, (value) => (option.explanation = value))} />
          <div class="row">
            <button
              class="button small"
              type="button"
              aria-pressed={answer.includes(String(index + 1))}
              class:primary={answer.includes(String(index + 1))}
              onclick={() => toggleAnswer(index)}
            >
              {answer.includes(String(index + 1)) ? '✓ 正确' : '设为正确'}
            </button>
            <button class="button small remove-option" type="button" aria-label={'删除选项 ' + optionLetter(index)} onclick={() => removeOption(index)}>删除</button>
          </div>
        </div>
        <div class="row">
          <span class="quiet small">选项 {optionLetter(index)} 插图</span>
          <ImageUpload onuploaded={(url) => (option.description += '[!image:' + url + ']')} />
        </div>
        <div class="row">
          <span class="quiet small">选项 {optionLetter(index)} 解析插图</span>
          <ImageUpload onuploaded={(url) => (option.explanation += '[!image:' + url + ']')} />
        </div>
        {#if richDescription || richExplanation}
          <div class="option-preview">
            <span class="field-preview-label">选项 {optionLetter(index)} 预览</span>
            {#if richDescription}<RichText text={option.description} />{/if}
            {#if richExplanation}<span class="quiet small"><RichText text={option.explanation} /></span>{/if}
          </div>
        {/if}
      {/each}
      <div class="form-actions">
        <button class="button small" type="button" onclick={addOption}>添加选项</button>
        <span class="muted small">答案：{answer.length ? answer.map((value) => optionLetter(Number(value) - 1)).join('、') : '未设置'}</span>
      </div>
    </section>

    {/if}

    <div class="form-actions section-gap">
      <button class="button primary" disabled={busy} onclick={save}>{busy ? '保存中…' : '保存'}</button>
      <button class="button" onclick={() => navigate('/questions')}>取消</button>
      <span class="muted small">未保存的修改在离开本页后会丢失。</span>
    </div>
  {/if}
</section>