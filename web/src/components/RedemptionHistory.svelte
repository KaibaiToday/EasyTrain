<script lang="ts">
  import { formatTime } from '../lib/format';
  import type { AdminRedemption, Redemption } from '../lib/inviteCodes';

  let { items, showUser = false }: { items: (Redemption | AdminRedemption)[]; showUser?: boolean } = $props();
</script>

<ul class="redemption-list">
  {#each items as item (item.id)}
    <li>
      <div class="redemption-details">
        {#if showUser && 'username' in item}
          <strong>{item.username}</strong>
          {#if item.userId !== null}<span class="muted small">#{item.userId}</span>{/if}
        {/if}
        <time class="quiet small" datetime={item.redeemedAt}>{formatTime(item.redeemedAt)}</time>
      </div>
      <div class="tags" aria-label="本次解锁的模块">
        {#each item.grantedModules as module (module)}
          <span class="tag">{module}</span>
        {/each}
      </div>
    </li>
  {/each}
</ul>

<style>
  .redemption-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    align-items: baseline;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-3) 0;
    border-bottom: 1px solid var(--line-decor);
    overflow-wrap: anywhere;
  }

  .redemption-details {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-1) var(--space-2);
  }

  @media (max-width: 600px) {
    li { grid-template-columns: minmax(0, 1fr); }
  }
</style>
