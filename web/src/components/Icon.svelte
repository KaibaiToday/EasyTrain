<script lang="ts">
  // 规范 §6：24 栅格、1.75 描边、圆角端点、颜色继承 currentColor。
  let { name, size = 20 }: { name: string; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if name === 'home'}
    <path d="M4 11 12 4l8 7v9H4z" /><path d="M9 20v-6h6v6" />
  {:else if name === 'book'}
    <path d="M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1Z" /><path d="M12 5v15" />
  {:else if name === 'pen'}
    <path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14l-1 7Z" />
  {:else if name === 'history'}
    <path d="M3 10a9 9 0 1 1 2 8M3 4v6h6m3-4v6l4 2" />
  {:else if name === 'menu'}
    <path d="M4 6h16M4 12h16M4 18h16" />
  {:else if name === 'users'}
    <circle cx="9" cy="8" r="3.5" /><path d="M3 20c0-3.4 2.7-5.5 6-5.5s6 2.1 6 5.5" /><path d="M16 5.4a3.4 3.4 0 0 1 0 6.6M18 15.1c1.9.7 3 2.4 3 4.4" />
  {:else if name === 'inbox'}
    <path d="M3 13 5.6 4h12.8L21 13v6H3v-6Z" /><path d="M3 13h5l1 2.6h6L16 13h5" />
  {:else if name === 'upload'}
    <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" />
  {:else if name === 'plus'}
    <path d="M12 5v14M5 12h14" />
  {:else if name === 'star'}
    <path d="m12 3 2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9Z" />
  {:else if name === 'chevron'}
    <path d="m9 6 6 6-6 6" />
  {:else if name === 'chevron-down'}
    <path d="m6 9 6 6 6-6" />
  {:else if name === 'arrow-right'}
    <path d="M4 12h15m-5-5 5 5-5 5" />
  {:else if name === 'arrow-left'}
    <path d="M20 12H5m5-5-5 5 5 5" />
  {:else if name === 'check'}
    <path d="M20 6 9 17l-5-5" />
  {:else if name === 'close'}
    <path d="M18 6 6 18M6 6l12 12" />
  {:else if name === 'clock'}
    <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" />
  {:else if name === 'search'}
    <circle cx="11" cy="11" r="7" /><path d="m20 20-3.6-3.6" />
  {:else if name === 'alert'}
    <circle cx="12" cy="12" r="8.5" /><path d="M12 8v5" /><path d="M12 16.2h.01" />
  {:else if name === 'trash'}
    <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
  {:else if name === 'edit'}
    <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  {:else if name === 'flag'}
    <path d="M6 21V4h12l-2 5 2 5H6" />
  {:else if name === 'refresh'}
    <path d="M20 11a8 8 0 1 0-2.4 6.4M20 5v6h-6" />
  {:else if name === 'download'}
    <path d="M12 4v12m-5-5 5 5 5-5M4 20h16" />
  {:else if name === 'copy'}
    <rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M15 6.5A2.5 2.5 0 0 0 12.5 4H6a2 2 0 0 0-2 2v6.5A2.5 2.5 0 0 0 6.5 15" />
  {:else if name === 'key'}
    <circle cx="8" cy="16" r="4" /><path d="m11 13 8-8m-3 0 3 3m-6 0 3 3" />
  {:else if name === 'logout'}
    <path d="M9 4H4v16h5m0-8h12m-5-5 5 5-5 5" />
  {:else if name === 'grid'}
    <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
  {:else}
    <circle cx="12" cy="12" r="9" />
  {/if}
</svg>