<script lang="ts">
  /** 出题人的插入工具条：按钮只负责发出意图，光标位置与文本替换由宿主页面处理。 */
  import type { RichKind } from '@easytrain/shared';

  let { oninsert }: { oninsert: (kind: RichKind) => void } = $props();

  const ACTIONS: { kind: RichKind; label: string; hint: string }[] = [
    { kind: 'image', label: '插图', hint: '在光标处插入 [!image:地址|图注]' },
    { kind: 'inline', label: '行内公式', hint: '在光标处插入 $…$，不跨行' },
    { kind: 'block', label: '块级公式', hint: '在光标处插入独占一行的 $$…$$' },
  ];
</script>

<div class="rich-toolbar" role="group" aria-label="插入图片或公式">
  {#each ACTIONS as action (action.kind)}
    <button
      class="button small"
      type="button"
      title={action.hint}
      onpointerdown={(event) => event.preventDefault()}
      onclick={() => oninsert(action.kind)}
    >
      {action.label}
    </button>
  {/each}
</div>
