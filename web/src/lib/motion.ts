/*
 * 动效运行时：只做 CSS 做不到的那一件事 —— 把涟漪定位到指针位置。
 *
 * 设计约束：
 * 1. 用事件委托，一个监听器覆盖全站，不在模板里逐元素绑事件；
 * 2. 只有定位需要读一次 rect，其余全部交给 CSS 动画（合成层）；
 * 3. 尊重 prefers-reduced-motion，直接不插元素；
 * 4. 返回卸载函数，App 卸载时移除监听。
 */

const RIPPLE_HOSTS = [
  '.button',
  '.icon-button',
  '.tab',
  '.page-btn',
  '.sheet-cell',
  '.route-row',
  '.archive-row',
  '.answer-option',
  '.module-option',
  '.dock-tool',
].join(',');

const MAX_RIPPLES = 2;

function prefersReduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function installMotion(): () => void {
  if (typeof document === 'undefined') return () => {};

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || prefersReduced()) return;

    const target = event.target as HTMLElement | null;
    const host = target?.closest?.(RIPPLE_HOSTS) as HTMLElement | null;
    if (!host) return;
    if (host.hasAttribute('disabled') || host.getAttribute('aria-disabled') === 'true') return;

    // 连点保护：上一次的波纹立刻收掉，避免堆叠成一片色斑
    const alive = host.querySelectorAll(':scope > .ripple');
    if (alive.length >= MAX_RIPPLES) alive[0]?.remove();

    const rect = host.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const size = Math.max(rect.width, rect.height) * 2;
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${event.clientY - rect.top - size / 2}px`;

    host.appendChild(ripple);

    // animationend 兜底：万一元素在动画中被替换，定时器保证节点不残留
    const drop = () => ripple.remove();
    ripple.addEventListener('animationend', drop, { once: true });
    window.setTimeout(drop, 700);
  };

  document.addEventListener('pointerdown', onPointerDown, { passive: true });
  return () => document.removeEventListener('pointerdown', onPointerDown);
}
