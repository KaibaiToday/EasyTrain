export const DASHBOARD_CACHE_KEY = 'em_dashboard';
export const QUESTION_ACCESS_CHANGED = 'question-access:changed';

export function refreshQuestionAccess(): void {
  try {
    sessionStorage.removeItem(DASHBOARD_CACHE_KEY);
  } catch {
    /* 隐私模式忽略 */
  }
  window.dispatchEvent(new Event(QUESTION_ACCESS_CHANGED));
}
