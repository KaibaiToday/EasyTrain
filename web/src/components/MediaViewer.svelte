<script lang="ts">
  /**
   * 全屏看图：原生 <dialog> + ::backdrop，Esc / 点遮罩 / 返回键都能关。
   *
   * 移动壳的关键点：<dialog> 不接管 Android 返回键，所以打开时压一条 history，
   * 由 popstate 负责关闭；否则按返回会直接退出做题页。
   */
  let {
    images,
    start = 0,
    onclose,
  }: {
    images: { src: string; alt: string }[];
    start?: number;
    onclose: () => void;
  } = $props();

  // 打开哪一张是挂载时的意图，之后由 ←/→ 自己维护，不回写父组件的值。
  // svelte-ignore state_referenced_locally
  let index = $state(start);
  let dialog = $state<HTMLDialogElement | null>(null);
  let pushed = false;
  let lastFocus: HTMLElement | null = null;

  const current = $derived(images[index] ?? images[0]);

  function requestClose(): void {
    if (pushed) {
      pushed = false; // 先清零，避免连点两次关闭把页面历史多弹一条
      history.back();
    } else {
      onclose();
    }
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowRight' && index < images.length - 1) index += 1;
    else if (event.key === 'ArrowLeft' && index > 0) index -= 1;
  }

  $effect(() => {
    const el = dialog;
    if (!el) return;

    lastFocus = document.activeElement as HTMLElement | null;
    el.showModal();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    history.pushState({ mediaViewer: true }, '');
    pushed = true;

    const onPop = () => {
      pushed = false;
      onclose();
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKeydown);

    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKeydown);
      document.body.style.overflow = previousOverflow;
      if (el.open) el.close();
      pushed = false;
      lastFocus?.focus();
    };
  });
</script>

<dialog
  class="media-viewer"
  bind:this={dialog}
  oncancel={(event) => {
    event.preventDefault();
    requestClose();
  }}
  onclick={(event) => {
    const target = event.target;
    if (target === dialog || (target instanceof Element && !target.closest('.media-viewer-bar') && target !== event.currentTarget?.querySelector('.media-viewer-img'))) {
      requestClose();
      return;
    }
    // The image fills the dialog box but uses contain, leaving black letterbox
    // areas inside the <img>; treat those as backdrop clicks too.
    if (target instanceof HTMLImageElement) {
      const rect = target.getBoundingClientRect();
      const scale = Math.min(rect.width / target.naturalWidth, rect.height / target.naturalHeight);
      const width = target.naturalWidth * scale;
      const height = target.naturalHeight * scale;
      const left = rect.left + (rect.width - width) / 2;
      const top = rect.top + (rect.height - height) / 2;
      if (event.clientX < left || event.clientX > left + width || event.clientY < top || event.clientY > top + height) {
        requestClose();
      }
    }
  }}
>
  {#if current}
    <div class="media-viewer-bar">
      <button class="media-viewer-btn" type="button" onclick={requestClose}>关闭</button>
      {#if images.length > 1}<span class="media-viewer-count">{index + 1} / {images.length}</span>{/if}
      <a class="media-viewer-btn" href={current.src} target="_blank" rel="noreferrer noopener">原图</a>
    </div>
    <img class="media-viewer-img" src={current.src} alt={current.alt} />
  {/if}
</dialog>
