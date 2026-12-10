<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '../lib/api';

  let health = $state<{ version: string; now: string } | null>(null);
  let error = $state('');

  onMount(async () => {
    try {
      health = await api<{ ok: true; version: string; now: string }>('/api/health');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'unknown';
    }
  });
</script>

<section class="page">
  <p class="eyebrow">YOUR LEARNING SPACE</p>
  <h1>给今天，留一点进步</h1>
  <p class="lede">骨架已连通：Hono API + Svelte 5 + 单 Worker 同源部署。</p>

  <div class="cards">
    <article class="card">
      <span class="card-label">API 健康检查</span>
      {#if health}
        <strong class="card-value">{health.version}</strong>
        <span class="card-caption">{health.now}</span>
      {:else if error}
        <strong class="card-value wrong">{error}</strong>
        <span class="card-caption">确认 Worker 已启动：npm run dev</span>
      {:else}
        <strong class="card-value muted">…</strong>
        <span class="card-caption">请求 /api/health 中</span>
      {/if}
    </article>
    <article class="card">
      <span class="card-label">后端目标</span>
      <strong class="card-value">≤0.5ms</strong>
      <span class="card-caption">单请求 CPU 预算（见 GOAL.md）</span>
    </article>
    <article class="card">
      <span class="card-label">D1 往返</span>
      <strong class="card-value">1</strong>
      <span class="card-caption">判题写入合并为一次 batch</span>
    </article>
    <article class="card">
      <span class="card-label">下一步</span>
      <strong class="card-value">P1</strong>
      <span class="card-caption">D1 接入与全量 API（见 PLAN.md）</span>
    </article>
  </div>
</section>
