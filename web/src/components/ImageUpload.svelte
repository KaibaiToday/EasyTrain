<script lang="ts">
  import { api, ApiError } from '../lib/api';

  let { onuploaded, onchoose }: { onuploaded: (url: string) => void; onchoose?: () => void } = $props();
  let input: HTMLInputElement;
  let busy = $state(false);
  let message = $state('');

  async function upload(file: File | undefined): Promise<void> {
    if (!file || busy) return;
    message = '';
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(file.type)) {
      message = '请选择 PNG、JPEG、WebP、GIF 或 AVIF 图片。';
      return;
    }
    if (!file.size || file.size > 5 * 1024 * 1024) {
      message = '图片大小须在 1 字节到 5 MB 之间。';
      return;
    }
    busy = true;
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(new Error('read_failed'));
        reader.readAsDataURL(file);
      });
      const result = await api<{ ok: true; url: string }>('/api/admin/media', {
        method: 'POST', body: JSON.stringify({ data, type: file.type }),
      }, 60000);
      onuploaded(result.url);
      message = '图片已上传并插入，请保存题目。';
    } catch (cause) {
      message = cause instanceof ApiError && cause.status === 503
        ? '图片存储尚未配置，请联系部署管理员绑定 R2 桶。'
        : cause instanceof ApiError && cause.status === 413
          ? '图片过大，请压缩到 5 MB 以内。'
          : cause instanceof ApiError && (cause.status === 400 || cause.status === 415)
            ? '无法识别图片内容，请重新导出为 PNG、JPEG 或 WebP。'
            : '上传失败，请检查网络与登录状态后重试。';
    } finally {
      busy = false;
      input.value = '';
    }
  }
</script>

<div class="row">
  <input bind:this={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" hidden onchange={() => void upload(input.files?.[0])} />
  <button class="button small" type="button" disabled={busy} onpointerdown={(event) => event.preventDefault()} onclick={() => { onchoose?.(); input.click(); }}>
    {busy ? '上传中…' : '上传图片'}
  </button>
  <span class="quiet small" role="status">{message || '最大 5 MB；图片链接可公开访问'}</span>
</div>
