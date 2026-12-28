<script lang="ts">
  import { onMount } from 'svelte';
  import type { Snippet } from 'svelte';
  import { isMaintainerOrAbove, roleLabel } from '@easytrain/shared';
  import Icon from './Icon.svelte';
  import { api } from '../lib/api';
  import { QUESTION_ACCESS_CHANGED } from '../lib/questionAccess';
  import { ensureSession, session, setUser } from '../lib/session.svelte';
  import { navigate, router } from '../router.svelte';

  let { children }: { children: Snippet } = $props();

  type NavData = {
    bank_total: number;
    supervision_pending: number;
    feedback_open: number;
    learners: { id: number; username: string }[];
    today: string;
  };

  let nav = $state<NavData | null>(null);
  let menuOpen = $state(false);
  let drawerButton = $state<HTMLButtonElement | null>(null);
  let sidebarEl = $state<HTMLElement | null>(null);

  const mainNav = [
    { href: '/', label: '概览', icon: 'home' },
    { href: '/questions', label: '题库', icon: 'book', count: 'bank' as const },
    { href: '/modes', label: '专注练习与考试', icon: 'pen' },
    { href: '/history', label: '学习记录', icon: 'history' },
    { href: '/redeem', label: '兑换邀请码', icon: 'key' },
  ];

  const isAdmin = $derived(session.user?.role === 'admin');
  const canMaintain = $derived(isMaintainerOrAbove(session.user?.role));
  const title = $derived(pageTitle(router.path));

  /** 一级页（标签栏能直达）：保留页内大标题，不出顶栏。 */
  const ROOT_PATHS = new Set(['/', '/questions', '/favorites', '/wrong', '/modes', '/history', '/redeem']);
  const showAppbar = $derived(
    !ROOT_PATHS.has(router.path) &&
      !router.path.startsWith('/login') &&
      !router.path.startsWith('/register'),
  );

  /** 深链直接打开时没有上一页，退到首页而不是离开站点。 */
  function goBack(): void {
    if (window.history.length > 1) window.history.back();
    else void navigate('/');
  }

  let navRequest = 0;

  async function refreshNav(force = false): Promise<void> {
    if (!session.user) return;
    const request = ++navRequest;
    const data = await api<NavData>('/api/nav', force ? { cache: 'no-store' } : {}).catch(() => null);
    if (request === navRequest && data) nav = data;
  }

  function onSupervisionChanged(): void {
    void refreshNav();
  }

  function onQuestionAccessChanged(): void {
    if (nav) nav = { ...nav, bank_total: 0 };
    void refreshNav(true);
  }

  onMount(() => {
    void ensureSession().then(() => refreshNav());
    window.addEventListener('supervision:changed', onSupervisionChanged);
    window.addEventListener(QUESTION_ACCESS_CHANGED, onQuestionAccessChanged);
    return () => {
      window.removeEventListener('supervision:changed', onSupervisionChanged);
      window.removeEventListener(QUESTION_ACCESS_CHANGED, onQuestionAccessChanged);
    };
  });

  async function go(event: MouseEvent, href: string): Promise<void> {
    event.preventDefault();
    menuOpen = false;
    await navigate(href);
  }

  async function logout(): Promise<void> {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => null);
    setUser(null);
    await navigate('/login');
  }

  /** 抽屉打开时锁定页面滚动，并支持 Esc 关闭。 */
  $effect(() => {
    document.body.classList.toggle('nav-open', menuOpen);
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        menuOpen = false;
        drawerButton?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('nav-open');
    };
  });

  function openMenu(): void {
    menuOpen = true;
    queueMicrotask(() => sidebarEl?.querySelector<HTMLElement>('a, button')?.focus());
  }

  function closeMenu(): void {
    menuOpen = false;
    drawerButton?.focus();
  }
</script>

<script lang="ts" module>
  const TITLES: Record<string, string> = {
    '/': '概览',
    '/questions': '题库',
    '/favorites': '我的收藏',
    '/wrong': '错题集',
    '/modes': '专注练习与考试',
    '/history': '学习记录',
    '/redeem': '兑换邀请码',
    '/exam': '考试',
    '/supervision': '监督关系',
    '/admin/users': '用户管理',
    '/admin/invite-codes': '邀请码管理',
    '/admin/feedback': '反馈处理',
    '/admin/import': '导入题库',
    '/admin/new': '添加题目',
  };

  export function pageTitle(path: string): string {
    if (path.startsWith('/practice')) return '专注练习';
    if (path.startsWith('/history/')) return '练习归档';
    if (path.startsWith('/exam/')) return '考试';
    if (path.startsWith('/admin/edit')) return '编辑题目';
    if (path.startsWith('/learners')) return '学习情况';
    return TITLES[path] ?? path;
  }
</script>

<a class="skip-link" href="#main">跳到主要内容</a>

<button
  class="nav-scrim"
  class:open={menuOpen}
  aria-label="关闭导航"
  aria-hidden={!menuOpen}
  tabindex={menuOpen ? 0 : -1}
  onclick={closeMenu}
></button>

<aside id="sidebar" class="sidebar" class:open={menuOpen} bind:this={sidebarEl} aria-label="主导航区域">
  <div class="sidebar-head">
    <a href="/" class="brand" onclick={(event) => go(event, '/')}>
      <span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>
      <span>EASY<span class="brand-second">TRAIN</span></span>
    </a>
    <button class="sidebar-close" type="button" aria-label="收起菜单" onclick={closeMenu}>
      <Icon name="close" size={20} />
    </button>
  </div>

  <div class="sidebar-body">
    <span class="nav-label">学习工作台</span>
    <nav class="nav-list" aria-label="主导航">
      {#each mainNav as item (item.href + item.label)}
        <a
          href={item.href}
          class:active={router.path === item.href}
          aria-current={router.path === item.href ? 'page' : undefined}
          onclick={(event) => go(event, item.href)}
        >
          <Icon name={item.icon} size={18} />
          {item.label}
          {#if item.count === 'bank' && nav?.bank_total}<span class="nav-count">{nav.bank_total}</span>{/if}
        </a>
      {/each}
    </nav>

    <span class="nav-label second-label">我的收集</span>
    <nav class="nav-list" aria-label="我的收集">
      <a href="/favorites" class:active={router.path === '/favorites'} onclick={(event) => go(event, '/favorites')}>
        <Icon name="star" size={18} />我的收藏
      </a>
      <a href="/wrong" class:active={router.path === '/wrong'} aria-current={router.path === '/wrong' ? 'page' : undefined} onclick={(event) => go(event, '/wrong')}>
        <Icon name="book" size={18} />错题集
      </a>
    </nav>

    <span class="nav-label second-label">监督关系</span>
    <nav class="nav-list" aria-label="监督关系">
      <a href="/supervision" class:active={router.path === '/supervision'} onclick={(event) => go(event, '/supervision')}>
        <Icon name="users" size={18} />监督关系
        {#if nav?.supervision_pending}<span class="nav-count">{nav.supervision_pending}</span>{/if}
      </a>
    </nav>

    {#if nav?.learners.length}
      <span class="nav-label second-label">{isAdmin ? '学习者' : '我监督的练习者'}</span>
      <nav class="nav-list" aria-label="学习者">
        {#each nav.learners.slice(0, 8) as learner (learner.id)}
          <a href={'/learners/' + learner.id} class:active={router.path === '/learners/' + learner.id} onclick={(event) => go(event, '/learners/' + learner.id)}>
            <Icon name="users" size={18} />{learner.username}
          </a>
        {/each}
        {#if isAdmin}
          <a href="/admin/users" onclick={(event) => go(event, '/admin/users')}>
            <Icon name="chevron" size={18} />查看全部用户
          </a>
        {/if}
      </nav>
    {/if}

    {#if canMaintain}
      <span class="nav-label second-label">{isAdmin ? '系统管理' : '题库管理'}</span>
      <nav class="nav-list" aria-label={isAdmin ? '系统管理' : '题库管理'}>
        {#if isAdmin}
          <a href="/admin/users" class:active={router.path === '/admin/users'} onclick={(event) => go(event, '/admin/users')}>
            <Icon name="users" size={18} />用户管理
          </a>
        {/if}
        <a href="/admin/invite-codes" class:active={router.path === '/admin/invite-codes'} aria-current={router.path === '/admin/invite-codes' ? 'page' : undefined} onclick={(event) => go(event, '/admin/invite-codes')}>
          <Icon name="key" size={18} />邀请码管理
        </a>
        <a href="/admin/feedback" class:active={router.path === '/admin/feedback'} onclick={(event) => go(event, '/admin/feedback')}>
          <Icon name="inbox" size={18} />反馈处理
          {#if nav?.feedback_open}<span class="nav-count">{nav.feedback_open}</span>{/if}
        </a>
        <a href="/admin/import" class:active={router.path === '/admin/import'} onclick={(event) => go(event, '/admin/import')}>
          <Icon name="upload" size={18} />导入题库
        </a>
        <a href="/admin/new" class:active={router.path === '/admin/new'} onclick={(event) => go(event, '/admin/new')}>
          <Icon name="plus" size={18} />添加题目
        </a>
      </nav>
    {/if}

    <div class="sidebar-note">
      <span class="tiny-label">ONE QUESTION AT A TIME</span>
      <p>每一道题，<br />都是理解的下一步。</p>
      <span class="fine-rule"></span>
      <small>保持专注，慢慢积累。</small>
    </div>

  </div>

  <a class="account" href="/logout" onclick={(event) => { event.preventDefault(); void logout(); }} aria-label={'退出登录' + (session.user ? '（' + session.user.username + '）' : '')}>
    <span class="avatar">{session.user?.username?.[0] ?? '?'}</span>
    <span>
      <strong>{session.user?.username ?? '未登录'}</strong>
      <small>{session.user ? roleLabel(session.user.role) : ''} · 退出登录</small>
    </span>
    <Icon name="logout" size={18} />
  </a>

  <button class="button mobile-only" type="button" onclick={closeMenu}>收起菜单</button>
</aside>

<div class="workspace">
  <header class="topbar">
    <div class="topbar-left">
      <span class="breadcrumb">
        <a href="/" onclick={(event) => go(event, '/')}>我的学习空间</a>
        <span>/</span>
        <strong>{title}</strong>
      </span>
    </div>
    <span class="quiet small">{nav?.today ?? ''}</span>
  </header>
  {#if showAppbar}
    <header class="m-appbar">
      <button class="m-back" type="button" aria-label="返回上一页" onclick={goBack}>
        <Icon name="arrow-left" size={22} />
      </button>
      <span class="m-appbar-title">{title}</span>
      <span class="m-appbar-tail" aria-hidden="true"></span>
    </header>
  {/if}
  <main id="main" tabindex="-1" class:has-appbar={showAppbar}>
    {#if router.loading}
      <div class="skeleton-page" aria-busy="true"></div>
    {:else}
      {@render children()}
    {/if}
  </main>
</div>

<nav class="mobile-dock mobile-nav acrylic" aria-label="快捷导航">
  <a href="/" class:active={router.path === '/'} aria-current={router.path === '/' ? 'page' : undefined} onclick={(event) => go(event, '/')}>
    <Icon name="home" size={22} /><span>概览</span>
  </a>
  <a href="/questions" class:active={router.path === '/questions'} aria-current={router.path === '/questions' ? 'page' : undefined} onclick={(event) => go(event, '/questions')}>
    <Icon name="book" size={22} /><span>题库</span>
  </a>
  <a href="/modes" class:active={router.path === '/modes' || router.path.startsWith('/practice')} aria-current={router.path === '/modes' ? 'page' : undefined} onclick={(event) => go(event, '/modes')}>
    <Icon name="pen" size={22} /><span>练习</span>
  </a>
  <a href="/wrong" class:active={router.path === '/wrong'} aria-current={router.path === '/wrong' ? 'page' : undefined} onclick={(event) => go(event, '/wrong')}>
    <Icon name="refresh" size={22} /><span>错题</span>
  </a>
  <button
    class="dock-tool"
    type="button"
    aria-expanded={menuOpen}
    aria-controls="sidebar"
    aria-label="打开更多菜单"
    bind:this={drawerButton}
    onclick={openMenu}
  >
    <Icon name="menu" size={22} /><span>更多</span>
  </button>
</nav>
