<script lang="ts">
  /**
   * 题面富文本的唯一渲染入口：文字 / 图片 / 公式。
   * 只做「分段 → 渲染」，不做任何 HTML 字符串拼接，URL 与文本都走 Svelte 的转义。
   */
  import { parseRich, type RichSegment } from '@easytrain/shared';
  import MediaThumb from './MediaThumb.svelte';
  import MediaViewer from './MediaViewer.svelte';
  import { paintMath } from '../lib/math';

  let { text }: { text: string } = $props();

  type ImageSegment = Extract<RichSegment, { kind: 'image' }> & { imageIndex: number };
  type Item = Exclude<RichSegment, { kind: 'image' }> | ImageSegment;

  const items = $derived.by((): Item[] => {
    let imageIndex = 0;
    return parseRich(text).map((segment) =>
      segment.kind === 'image' ? { ...segment, imageIndex: imageIndex++ } : segment,
    );
  });

  const images = $derived(items.filter((item): item is ImageSegment => item.kind === 'image'));
  let viewer = $state(-1);

  /** 公式节点由 Temml 直接写进容器，不经过 {@html}。 */
  function mathAction(node: HTMLElement, params: { tex: string; display: boolean }) {
    let alive = true;
    let current = params;
    const run = (): void => {
      void paintMath(node, current.tex, current.display, () => alive);
    };
    run();
    return {
      update(next: { tex: string; display: boolean }) {
        current = next;
        run();
      },
      destroy() {
        alive = false;
      },
    };
  }
</script>

<span class="rich">{#each items as item}{#if item.kind === 'text'}<span class="rich-text">{item.text}</span>{:else if item.kind === 'image'}<MediaThumb src={item.src} alt={item.alt} thumb={item.thumb} onopen={() => (viewer = item.imageIndex)} />{:else}<span class="rich-math" class:rich-math-block={item.display} use:mathAction={{ tex: item.tex, display: item.display }}>{item.tex}</span>{/if}{/each}</span>

{#if viewer >= 0}
  <MediaViewer {images} start={viewer} onclose={() => (viewer = -1)} />
{/if}
