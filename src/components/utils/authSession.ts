import { UserAccount } from '../types/nikkoh';

export const AUTH_SESSION_STORAGE_KEY = 'nikkoh_auth_session';
export const MAX_INACTIVE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days in ms

export const SESSION_EXPIRED_MESSAGE =
  'Phiên đăng nhập đã hết hạn do không hoạt động trong 30 ngày. Vui lòng đăng nhập lại để bảo mật.';

export interface NikkohAuthSession {
  userId: string;
  email: string;
  lastActiveAt: number;
}

export function createAuthSessionPayload(
  user: Pick<UserAccount, 'id' | 'email'>,
  nowMs: number = Date.now()
): NikkohAuthSession {
  return {
    userId: user.id,
    email: user.email.trim().toLowerCase(),
    lastActiveAt: nowMs,
  };
}

export function parseAuthSession(raw: string | null): NikkohAuthSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<NikkohAuthSession> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.userId !== 'string' || !parsed.userId.trim()) return null;
    if (typeof parsed.email !== 'string' || !parsed.email.trim()) return null;
    if (
      typeof parsed.lastActiveAt !== 'number' ||
      !Number.isFinite(parsed.lastActiveAt) ||
      parsed.lastActiveAt <= 0
    ) {
      return null;
    }
    return {
      userId: parsed.userId,
      email: parsed.email.trim().toLowerCase(),
      lastActiveAt: parsed.lastActiveAt,
    };
  } catch {
    return null;
  }
}

export function isSessionExpired(
  session: NikkohAuthSession,
  nowMs: number = Date.now()
): boolean {
  return nowMs - session.lastActiveAt > MAX_INACTIVE_MS;
}

export function refreshAuthSessionTimestamp(
  session: NikkohAuthSession,
  nowMs: number = Date.now()
): NikkohAuthSession {
  return {
    ...session,
    lastActiveAt: nowMs,
  };
}

export function readStoredAuthSession(): NikkohAuthSession | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    return parseAuthSession(window.localStorage.getItem(AUTH_SESSION_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeStoredAuthSession(session: NikkohAuthSession): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function touchStoredAuthSession(
  user: Pick<UserAccount, 'id' | 'email'>,
  nowMs: number = Date.now()
): void {
  writeStoredAuthSession(createAuthSessionPayload(user, nowMs));
}

export function clearStoredAuthSession(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
