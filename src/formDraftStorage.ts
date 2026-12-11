/**
 * Mobile-safe localStorage draft persistence keyed by projectId.
 * Prevents mobile/tablet users from losing form inputs when switching apps or tabs.
 */

export function buildProjectDraftKey(formId: string, projectId: string): string {
  return `nikkoh_draft_${formId}_${projectId}`;
}

export function readProjectFormDraft<T>(key: string): T | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: T };
    if (!parsed || typeof parsed !== 'object' || !('data' in parsed)) return null;
    // Expire stale drafts older than 7 days
    if (
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt > 7 * 24 * 60 * 60 * 1000
    ) {
      window.localStorage.removeItem(key);
      return null;
    }
    return (parsed.data as T) ?? null;
  } catch {
    return null;
  }
}

export function writeProjectFormDraft<T>(key: string, data: T): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      key,
      JSON.stringify({
        savedAt: Date.now(),
        data,
      })
    );
  } catch {
    // Ignore quota or private-mode errors gracefully
  }
}

export function clearProjectFormDraft(key: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors gracefully
  }
}
