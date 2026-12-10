<script lang="ts">
  import { answerToLetters, csvToEntries, parseQuestionFile, plainRich } from '@easytrain/shared';
  import type { ParseIssue } from '@easytrain/shared';
  import { api, apiUrl, API_BASE, ApiError } from '../lib/api';
  import { apiMessage } from '../lib/format';

  type Issue = ParseIssue;
  type PreviewItem = { stem: string; qtype: string; module: string; difficulty: string; options: number; answer: string };
  type ImportResponse = {
    ok: true;
    dry_run: boolean;
    mode?: string;
    received: number;
    valid: number;
    invalid: number;
    created: number;
    updated: number;
    skipped: number;
    issues: Issue[];
    preview: PreviewItem[];
    blocking?: boolean;
    resources?: { total: number; referenced: number; uploaded: number };
  };

  let mode = $state<'csv' | 'json'>('json');
  let text = $state('');
  let fileName = $state('');
  let message = $state('');
  let messageError = $state(false);
  let busy = $state(false);
  let onDuplicate = $state<'add' | 'skip' | 'update'>('add');
  let preview = $state<ImportResponse | null>(null);
  // 预览生成时的输入快照：内容 / 文件 / 格式 / 重复策略任何一个变了，旧预览就不能再用来确认导入
  let previewMode = $state<'csv' | 'json'>('json');
  let previewText = $state('');
  let previewFile = $state('');
  let previewStrategy = $state<'add' | 'skip' | 'update'>('add');
  const previewStale = $derived(
    preview !== null &&
      (previewMode !== mode || previewText !== text || previewFile !== fileName || previewStrategy !== onDuplicate),
  );

  // 与「题库模板.json」同构：顶层 题目 数组，中文键，答案是字母
  const sample =
    '{\n' +
    '  "resources": {},\n' +
    '  "题目": [\n' +
    '    {\n' +
    '      "题干": "下列关于物质的量的说法正确的是（　）",\n' +
    '      "题型": "单选题",\n' +
    '      "模块": "高一化学-物质的量",\n' +
    '      "难度": "简单",\n' +
    '      "总解析": "物质的量是表示一定数目粒子集合体的物理量。",\n' +
    '      "选项": [\n' +
    '        { "内容": "物质的量是表示含有一定数目粒子的集合体的物理量", "解析": "正确。" },\n' +
    '        { "内容": "物质的量就是物质的质量", "解析": "错误。" }\n' +
    '      ],\n' +
    '      "答案": "A"\n' +
    '    }\n' +
    '  ]\n' +
    '}';

  async function readFile(event: Event): Promise<void> {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) {
      message = '文件过大，请拆分为每份小于 16 MB；内嵌图片合计最多 10 MB。';
      messageError = true;
      return;
    }
    text = await file.text();
    mode = file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv';
    fileName = file.name;
    preview = null;
    message = '已读取 ' + file.name + '，先点击「校验预览」检查格式。';
    messageError = false;
  }

  /** CSV 原样发；JSON 解析后整份发出（服务端认得 { "题目": [...] } 与裸数组）。 */
  function buildBody(): string {
    const body = mode === 'csv'
      ? JSON.stringify({ csv: text, onDuplicate })
      : JSON.stringify({ file: JSON.parse(text), onDuplicate });
    if (new Blob([body]).size > 16 * 1024 * 1024) throw new ApiError(413, 'import_too_large');
    return body;
  }

  function runLocalPreview(): void {
    message = '';
    messageError = false;
    preview = null;
    const snapshot = { mode, text, fileName, onDuplicate };
    try {
      const source: { entries: unknown; error?: string } = mode === 'csv'
        ? csvToEntries(text)
        : { entries: JSON.parse(text) };
      const parsed = source.error
        ? { items: [], issues: [{ index: 0, field: '文件', message: source.error, fatal: true }], received: 0 }
        : parseQuestionFile(source.entries);
      const invalid = parsed.issues.filter((issue) => issue.fatal).length;
      const resources = mode === 'json' && source.entries && typeof source.entries === 'object' && !Array.isArray(source.entries)
        ? Object.keys((source.entries as Record<string, unknown>).resources as object ?? {}).length
        : 0;
      const data: ImportResponse = {
        ok: true,
        dry_run: true,
        received: parsed.received,
        valid: parsed.items.length,
        invalid,
        created: 0,
        updated: 0,
        skipped: 0,
        issues: parsed.issues,
        preview: parsed.items.slice(0, 5).map((item) => ({
          stem: (() => { const plain = plainRich(item.stem); return plain.length > 42 ? plain.slice(0, 42) + '…' : plain; })(),
          qtype: item.qtype,
          module: item.module,
          difficulty: item.difficulty,
          options: item.options.length,
          answer: answerToLetters(item.qtype, item.options.map((option, index) => ({ id: String(index + 1), description: option.description })), item.answer),
        })),
        resources: { total: resources, referenced: 0, uploaded: 0 },
      };
      preview = data;
      previewMode = snapshot.mode;
      previewText = snapshot.text;
      previewFile = snapshot.fileName;
      previewStrategy = snapshot.onDuplicate;
      message = data.valid ? '本机校验通过 ' + data.valid + ' 题，可以导入。' : '没有可导入的题目，请按下方提示修正文件。';
      messageError = !data.valid;
    } catch (cause) {
      messageError = true;
      message = cause instanceof SyntaxError ? 'JSON 格式有误，请检查括号与逗号。' : '本机校验失败，请检查文件内容后重试。';
    }
  }

  async function runImport(): Promise<void> {
    if (preview === null || previewStale || preview.blocking) return;
    busy = true;
    messageError = false;
    try {
      const data = await api<ImportResponse>('/api/admin/import', { method: 'POST', body: buildBody() }, 120000);
      {
        const parts = ['新增 ' + data.created + ' 题'];
        if (data.updated) parts.push('更新 ' + data.updated + ' 题');
        if (data.skipped) parts.push('跳过重复 ' + data.skipped + ' 题');
        if (data.resources?.referenced) parts.push('使用 ' + data.resources.referenced + ' 个图片资源，新上传 ' + data.resources.uploaded + ' 个');
        message = '导入完成：' + parts.join('，') + '。';
        preview = null;
        text = '';
        fileName = '';
      }
    } catch (cause) {
      messageError = true;
      message =
        cause instanceof SyntaxError
          ? 'JSON 格式有误，请检查括号与逗号。'
          : cause instanceof ApiError && cause.status === 413
            ? '文件过大，请拆分导入；请求最多 16 MB，图片合计最多 10 MB。'
            : cause instanceof ApiError && cause.code === 'resource_upload_failed'
              ? '图片上传失败，尚未写入题目；请检查存储连接后重试。'
              : cause instanceof ApiError && cause.code === 'invalid_resources'
                ? '图片资源无效或存储未配置，请重新校验并查看提示。'
                : apiMessage(cause, '导入失败，请检查文件格式后重试。');
    } finally {
      busy = false;
    }
  }

  async function download(path: string, filename: string): Promise<void> {
    try {
      const res = await fetch(apiUrl(path), { credentials: API_BASE ? 'include' : 'same-origin' });
      if (!res.ok) throw new Error('http_' + res.status);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      messageError = true;
      message = '下载失败，请检查网络后重试。';
    }
  }
</script>

<section class="page">
  <div class="page-heading">
    <div>
      <p class="eyebrow">BRING YOUR QUESTIONS</p>
      <h1>把题库，带到这里</h1>
      <p class="lede">支持题库模板 JSON（推荐）与 CSV，导入前可以先校验。</p>
    </div>
    <button class="button" type="button" onclick={() => void download('/api/admin/template?format=json', '题库模板.json')}>
      下载字段模板
    </button>
  </div>

  <section class="panel padded">
    <div class="section-heading">
      <h2>导入题库</h2>
      <nav class="tabs" aria-label="文件格式">
        <button type="button" class="tab" class:active={mode === 'csv'} disabled={busy} aria-pressed={mode === 'csv'} onclick={() => { mode = 'csv'; preview = null; }}>CSV</button>
        <button type="button" class="tab" class:active={mode === 'json'} disabled={busy} aria-pressed={mode === 'json'} onclick={() => { mode = 'json'; preview = null; }}>JSON</button>
      </nav>
    </div>

    <label class="file-drop">
      <strong>选择文件</strong>
      <span class="muted small">.json 或 .csv · UTF-8 编码{#if fileName} · 当前：{fileName}{/if}</span>
      <input type="file" accept=".csv,.json,text/csv,application/json" disabled={busy} onchange={readFile} />
    </label>

    <textarea
      class="blank import-textarea"
      rows="12"
      bind:value={text}
      disabled={busy}
      aria-label="题库内容"
      placeholder={mode === 'csv' ? '题干,题型,模块,难度,答案,A,B,C,D,E,F,G,H,总解析' : sample}
    ></textarea>

    <div class="form-grid section-gap">
      <label>重复题目
        <select bind:value={onDuplicate} disabled={busy}>
          <option value="add">只新增（同文件导两次就是两份）</option>
          <option value="skip">跳过题干相同的题</option>
          <option value="update">按题号更新</option>
        </select>
      </label>
    </div>

    <div class="actions section-gap import-actions">
      {#if previewStale}
        <div class="notice" role="status" style="flex-basis: 100%;">内容或重复策略已修改，请重新校验后再导入。</div>
      {/if}
      {#if preview && !previewStale}
        <button class="button primary" disabled={busy || !preview.valid || preview.blocking} onclick={() => void runImport()}>
          {busy ? '导入中…' : '确认导入 ' + preview.valid + ' 题'}
        </button>
        <button class="button" disabled={busy} onclick={runLocalPreview}>重新校验</button>
      {:else}
        <button class="button primary" disabled={busy || !text.trim()} onclick={runLocalPreview}>
          校验预览
        </button>
      {/if}
      <button class="button" disabled={busy} onclick={() => void download('/api/admin/export?format=template', '题库.json')}>
        导出全部题目
      </button>
      <button class="button" disabled={busy} onclick={() => void download('/api/admin/export?format=csv', '题库.csv')}>
        导出 CSV
      </button>
    </div>

    {#if message}
      <div class="notice {messageError ? 'error' : 'success'}" role="status">{message}</div>
    {/if}
  </section>

  {#if preview && !previewStale}
    <section class="panel padded section-gap">
      <h3>校验结果</h3>
      <p>
        读到 {preview.received} 条，可导入 <strong>{preview.valid}</strong> 条
        {#if preview.blocking}· <span class="danger-text">文件需要修正</span>
        {:else if preview.invalid}· <span class="danger-text">{preview.invalid} 条被跳过</span>{/if}
      </p>
      {#if preview.resources?.total}
        <p class="quiet small">内嵌图片资源 {preview.resources.total} 个。本机预览不校验图片内容；确认导入时由服务端检查资源并自动上传替换链接，上传后链接可公开访问。</p>
      {/if}
      {#if preview.preview.length}
        <table class="data-table">
          <thead><tr><th>题干</th><th>题型</th><th>模块</th><th>难度</th><th>选项</th><th>答案</th></tr></thead>
          <tbody>
            {#each preview.preview as item (item.stem)}
              <tr>
                <td data-label="题干">{plainRich(item.stem)}</td>
                <td data-label="题型">{item.qtype}</td>
                <td data-label="模块">{item.module}</td>
                <td data-label="难度">{item.difficulty}</td>
                <td data-label="选项">{item.options}</td>
                <td data-label="答案">{item.answer}</td>
              </tr>
            {/each}
          </tbody>
        </table>
        {#if preview.valid > preview.preview.length}
          <p class="muted small">以上为前 {preview.preview.length} 条，其余 {preview.valid - preview.preview.length} 条同样通过。</p>
        {/if}
      {/if}
      {#if preview.issues.length}
        <h3 class="section-gap">需要留意</h3>
        <ul class="issue-list">
          {#each preview.issues.slice(0, 30) as issue}
            <li class:error={issue.fatal}>
              {issue.index === 0 ? '文件' : '第 ' + issue.index + ' 条'} · {issue.field}：{issue.message}
            </li>
          {/each}
        </ul>
        {#if preview.issues.length > 30}
          <p class="muted small">另有 {preview.issues.length - 30} 条同类提示未展开。</p>
        {/if}
      {/if}
    </section>
  {/if}

  <section class="panel padded import-guide section-gap">
    <h3>字段与答案写法</h3>
    <p>题干必填；题型为 单选题 / 多选题 / 判断题 / 填空题；模块默认「未分组」，难度默认「无」。</p>
    <p>答案示例：单选 A · 多选 ACD 或 ["A","C"] · 判断 正确/错误 · 填空 填写完整答案文本。</p>
    <p>选项写 <code>{'{ "内容": "…", "解析": "…" }'}</code>，也可直接写字符串；判断题可省略选项（默认正确/错误）。</p>
    <p>题号由数据库自增分配，导入时忽略；导出文件里带题号时，只有「按题号更新」才会用到它。</p>
    <p>JSON 可添加顶层 <code>resources</code> 对象，例如 <code>{'"resources": {"figure1": {"type": "image/png", "data": "纯base64内容"}}'}</code>，
      在图片标记中写 <code>[!image:resource:figure1|图注]</code> 即可自动上传并替换链接。同一资源可重复引用；最多 50 个资源，单图 5 MB、图片合计 10 MB，请求 16 MB。</p>
    <p>题目格式与答案在本机预览校验；图片资源会在确认导入时由服务端校验并上传，无效资源或缺失引用会阻止整份导入。导出保留正式图片链接，不重新嵌入 base64。</p>
    <p>题干 / 选项 / 解析支持 <code>[!image:https://…|图注]</code> 与 <code>$…$</code>、<code>$$…$$</code>；
      本机预览时会做写法自检（图片地址、定界符、花括号配对），有问题的条目照常导入，只在「需要留意」里提示。</p>
  </section>
</section>
