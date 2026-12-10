<script lang="ts">
  let { page, pages, onchange }: { page: number; pages: number; onchange: (page: number) => void } = $props();

  const numbers = $derived.by(() => {
    const total = Math.max(1, pages);
    const start = Math.max(1, Math.min(page - 2, total - 4));
    const end = Math.min(total, start + 4);
    const list: number[] = [];
    for (let value = start; value <= end; value += 1) list.push(value);
    return list;
  });

  const first = $derived(numbers[0] ?? 1);
  const last = $derived(numbers[numbers.length - 1] ?? pages);
</script>

{#if pages > 1}
  <nav class="pagination" aria-label="分页">
    <button class="button small page-prev" disabled={page <= 1} onclick={() => onchange(page - 1)}>上一页</button>
    <div class="page-numbers">
      {#if first > 1}
        <button class="page-btn" onclick={() => onchange(1)}>1</button>
        {#if first > 2}<span class="muted">…</span>{/if}
      {/if}
      {#each numbers as number (number)}
        <button class="page-btn" class:active={number === page} onclick={() => onchange(number)}>{number}</button>
      {/each}
      {#if last < pages}
        {#if last < pages - 1}<span class="muted">…</span>{/if}
        <button class="page-btn" onclick={() => onchange(pages)}>{pages}</button>
      {/if}
    </div>
    <!-- 手机上不摆一排 32 的页码：跳页是桌面的用法，拇指只要上一页/下一页和"我在哪" -->
    <span class="page-indicator">第 {page} / {pages} 页</span>
    <button class="button small page-next" disabled={page >= pages} onclick={() => onchange(page + 1)}>下一页</button>
  </nav>
{/if}