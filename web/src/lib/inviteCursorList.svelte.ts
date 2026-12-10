import { api } from './api';
import { inviteError, type CursorPage } from './inviteCodes';

export function inviteCursorList<T>(fallback: string) {
  let generation = 0;
  const list = $state({ items: [] as T[], nextCursor: null as string | null, loading: false, error: '' });

  function reset(): void {
    generation += 1;
    list.items = [];
    list.nextCursor = null;
    list.loading = false;
    list.error = '';
  }

  async function load(path: string): Promise<void> {
    if (list.loading) return;
    const request = ++generation;
    const url = new URL(path, window.location.origin);
    url.searchParams.set('limit', '20');
    if (list.nextCursor) url.searchParams.set('cursor', list.nextCursor);

    list.loading = true;
    list.error = '';
    try {
      const page = await api<CursorPage<T>>(url.pathname + url.search, { cache: 'no-store' });
      if (request !== generation) return;
      list.items = [...list.items, ...page.items];
      list.nextCursor = page.nextCursor;
    } catch (cause) {
      if (request === generation) list.error = inviteError(cause, fallback);
    } finally {
      if (request === generation) list.loading = false;
    }
  }

  return { list, reset, load };
}
