/** 顶部进度条：路由切换与 API 请求共用一个计数器（对应旧版 #progress）。 */
export const progress = $state({
  pending: 0,
  active: false,
  done: false,
});

let finishTimer: ReturnType<typeof setTimeout> | undefined;

export function begin(): void {
  progress.pending += 1;
  progress.active = true;
  progress.done = false;
  clearTimeout(finishTimer);
}

export function end(): void {
  progress.pending = Math.max(0, progress.pending - 1);
  if (progress.pending > 0) return;
  clearTimeout(finishTimer);
  progress.done = true;
  finishTimer = setTimeout(() => {
    progress.active = false;
    progress.done = false;
  }, 320);
}
