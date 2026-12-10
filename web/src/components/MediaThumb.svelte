<script lang="ts">
  /**
   * 题面图片缩略图：懒加载 + 失败占位。
   * 根节点用 <span> 而不是 <figure>：题干是 <h2>，里面只能放短语内容，
   * figure/figcaption 会造成非法嵌套（浏览器容错，但不利于维护）。
   */
  let {
    src,
    alt = '',
    thumb = '',
    onopen,
  }: { src: string; alt?: string; thumb?: string; onopen: () => void } = $props();

  let failed = $state(false);
  /** 缩略图 404 时先退回原图，只失败一次就报错会把「缩略图没生成」误报成「图片挂了」。 */
  let useOriginal = $state(false);
  const source = $derived(useOriginal || !thumb ? src : thumb);
  /** 加载完成前外框靠 CSS 的 min 尺寸占位，完成后收回、严格贴合图片。 */
  let loaded = $state(false);

  function onError(): void {
    if (!useOriginal && thumb && thumb !== src) {
      useOriginal = true;
      return;
    }
    failed = true;
  }
</script>

<span class="media-thumb">
  {#if failed}
    <a class="media-fallback" href={src} target="_blank" rel="noreferrer noopener">
      图片加载失败 · 打开原图
    </a>
  {:else}
    <button
      class="media-frame"
      class:is-loaded={loaded}
      type="button"
      onclick={onopen}
      aria-label={alt ? '查看大图：' + alt : '查看大图'}
    >
      <img
        src={source}
        {alt}
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        onload={() => (loaded = true)}
        onerror={onError}
      />
    </button>
  {/if}
  {#if alt}<span class="media-caption">{alt}</span>{/if}
</span>
