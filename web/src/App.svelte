<script lang="ts">
  import { onMount } from 'svelte';
  import Progress from './components/Progress.svelte';
  import Shell from './components/Shell.svelte';
  import { installMotion } from './lib/motion';
  import { ensureSession, session } from './lib/session.svelte';
  import { navigate, router, startRouter } from './router.svelte';

  // 登录 / 注册是独立的全屏页面：不套侧栏与底部 dock
  const bare = $derived(router.path === '/login' || router.path === '/register');

  let ready = $state(false);

  // 旧站 CSS 用 body.focus-screen 控制做题页版式
  $effect(() => {
    const focus = router.path.startsWith('/practice');
    document.body.classList.toggle('focus-screen', focus);
  });

  onMount(() => {
    // 涟漪是全局事件委托，挂一次即可；返回的卸载函数交给 Svelte 管理
    const stopMotion = installMotion();

    void (async () => {
      // 先恢复会话再决定渲染哪个页面：未登录直接进登录页，避免先闪一下概览
      await ensureSession();
      if (!session.user && !bare) await navigate('/login', true);
      else if (session.user && bare) await navigate('/', true);
      startRouter();
      ready = true;
    })();

    return stopMotion;
  });
</script>

<Progress />

{#if !ready}
  <div class="skeleton-page" aria-busy="true"></div>
{:else if router.view}
  {@const View = router.view}
  {#if bare}
    {#key router.routeId}<View />{/key}
  {:else}
    <Shell>
      {#key router.routeId}<View />{/key}
    </Shell>
  {/if}
{:else}
  <div class="skeleton-page" aria-busy="true"></div>
{/if}