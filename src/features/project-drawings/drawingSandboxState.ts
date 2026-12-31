import { isSupabaseConfigured, supabase } from '../../lib/supabaseClient';
import { insertThongBaoDirect } from '../../services/nikkohStore';
import { dispatchZaloWorkNotification } from '../../services/notificationService';
import type { RoleId } from '../../types/nikkoh';
import {
  DRAWING_PIN_CREATOR_ROLES,
  DRAWING_PRODUCTION_ROLES,
  type DrawingRevision,
  type DrawingSheet,
  type ProjectDrawingsState,
} from './types';

export const DRAWINGS_DEMO_STORAGE_PREFIX = 'nikkoh_project_drawings_demo_v1_';
export const DRAWINGS_PROD_CACHE_PREFIX = 'nikkoh_project_drawings_prod_cache_v1_';
export const DRAWINGS_EVENT_NAME = 'nikkoh:project-drawings-updated';

export function getDemoStorageKey(projectId: string): string {
  return `${DRAWINGS_DEMO_STORAGE_PREFIX}${projectId}`;
}

export function getProdCacheKey(projectId: string): string {
  return `${DRAWINGS_PROD_CACHE_PREFIX}${projectId}`;
}

export function createEmptyDrawingsState(isPromoted = false): ProjectDrawingsState {
  return {
    version: 1,
    isPromotedToProduction: isPromoted,
    updatedAt: new Date().toISOString(),
    sheets: [],
  };
}

function normalizeDrawingsState(raw: unknown): ProjectDrawingsState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<ProjectDrawingsState>;
  if (typeof obj.isPromotedToProduction !== 'boolean') return null;
  const sheets = Array.isArray(obj.sheets)
    ? obj.sheets
        .filter((s): s is DrawingSheet => Boolean(s && typeof s === 'object' && typeof s.id === 'string'))
        .map((s) => ({
          ...s,
          revisions: Array.isArray(s.revisions) ? s.revisions : [],
          acknowledgements: Array.isArray(s.acknowledgements) ? s.acknowledgements : [],
          pins: Array.isArray(s.pins) ? s.pins : [],
          updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : new Date().toISOString(),
        }))
    : [];

  return {
    version: 1,
    isPromotedToProduction: obj.isPromotedToProduction,
    promotedAt: typeof obj.promotedAt === 'string' ? obj.promotedAt : undefined,
    promotedByName: typeof obj.promotedByName === 'string' ? obj.promotedByName : undefined,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
    sheets,
  };
}

export function canUserSeeDrawingButton(
  state: Pick<ProjectDrawingsState, 'isPromotedToProduction'> | null | undefined,
  role?: RoleId | null
): boolean {
  if (!role) return false;
  if (!state?.isPromotedToProduction) {
    return role === 'SUPER_ADMIN';
  }
  return DRAWING_PRODUCTION_ROLES.includes(role);
}

export function canUserPinFieldSketch(role?: RoleId | null): boolean {
  if (!role) return false;
  return DRAWING_PIN_CREATOR_ROLES.includes(role);
}

export function getLatestRevisionPair(sheet: DrawingSheet | null | undefined): {
  prev: DrawingRevision | null;
  latest: DrawingRevision | null;
} {
  if (!sheet || sheet.revisions.length === 0) {
    return { prev: null, latest: null };
  }
  const latest = sheet.revisions[sheet.revisions.length - 1] ?? null;
  const prev = sheet.revisions.length >= 2 ? sheet.revisions[sheet.revisions.length - 2] ?? null : null;
  return { prev, latest };
}

export function isRevisionUnacknowledgedByUser(
  sheet: DrawingSheet,
  userId?: string | null
): boolean {
  if (!userId || sheet.revisions.length < 2) return false;
  const latest = sheet.revisions[sheet.revisions.length - 1];
  if (!latest) return false;
  return !sheet.acknowledgements.some(
    (ack) => ack.userId === userId && ack.revisionId === latest.id
  );
}

export function getPendingDrawingAlertCount(
  state: ProjectDrawingsState | null | undefined,
  user?: { id?: string; role?: RoleId | null } | null
): number {
  if (!state || !user?.id || !user.role) return 0;
  if (!canUserSeeDrawingButton(state, user.role)) return 0;
  return state.sheets.reduce((acc, sheet) => {
    return acc + (isRevisionUnacknowledgedByUser(sheet, user.id) ? 1 : 0);
  }, 0);
}

export function formatNextRevLabel(existingCount: number): string {
  return `Rev.${String(existingCount).padStart(2, '0')}`;
}

export function emitProjectDrawingsUpdated(projectId: string, state: ProjectDrawingsState): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(DRAWINGS_EVENT_NAME, {
      detail: { projectId, state },
    })
  );
}

export function loadLocalDemoState(projectId: string): ProjectDrawingsState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createEmptyDrawingsState(false);
  }
  try {
    const raw = window.localStorage.getItem(getDemoStorageKey(projectId));
    if (!raw) return createEmptyDrawingsState(false);
    const parsed = normalizeDrawingsState(JSON.parse(raw));
    if (!parsed) return createEmptyDrawingsState(false);
    return { ...parsed, isPromotedToProduction: false };
  } catch {
    return createEmptyDrawingsState(false);
  }
}

export function saveLocalDemoState(
  projectId: string,
  state: ProjectDrawingsState
): { ok: boolean; error?: string } {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ok: true };
  }
  const safeState: ProjectDrawingsState = {
    ...state,
    isPromotedToProduction: false,
    updatedAt: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(getDemoStorageKey(projectId), JSON.stringify(safeState));
    emitProjectDrawingsUpdated(projectId, safeState);
    return { ok: true };
  } catch {
    return {
      ok: false,
      error:
        'Bộ nhớ nháp trình duyệt đã đầy. Vui lòng xóa bớt bản vẽ Demo hoặc chọn ảnh dung lượng nhỏ hơn.',
    };
  }
}

export function clearLocalDemoState(projectId: string): ProjectDrawingsState {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(getDemoStorageKey(projectId));
    } catch {
      // ignore storage clear error
    }
  }
  const empty = createEmptyDrawingsState(false);
  emitProjectDrawingsUpdated(projectId, empty);
  return empty;
}

export function loadLocalProdCache(projectId: string): ProjectDrawingsState | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(getProdCacheKey(projectId));
    if (!raw) return null;
    const parsed = normalizeDrawingsState(JSON.parse(raw));
    if (!parsed || !parsed.isPromotedToProduction) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveLocalProdCache(projectId: string, state: ProjectDrawingsState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(getProdCacheKey(projectId), JSON.stringify(state));
  } catch {
    // non-fatal cache error
  }
}

/**
 * Reads `du_an.sample_header._projectDrawings` directly from Supabase without modifying `nikkohStore.ts`.
 */
export async function fetchProjectDrawingsFromSupabase(
  projectId: string
): Promise<ProjectDrawingsState | null> {
  if (!isSupabaseConfigured || !supabase || !projectId) return null;
  try {
    const { data, error } = await supabase
      .from('du_an')
      .select('sample_header')
      .eq('id', projectId)
      .maybeSingle();
    if (error || !data) return null;
    const header = (data as { sample_header?: Record<string, unknown> | null }).sample_header;
    if (!header || typeof header !== 'object') return null;
    return normalizeDrawingsState(header._projectDrawings);
  } catch {
    return null;
  }
}

/**
 * Merges `_projectDrawings` into `du_an.sample_header` preserving every existing key.
 */
export async function saveProjectDrawingsToSupabase(
  projectId: string,
  state: ProjectDrawingsState
): Promise<{ ok: boolean; syncedToSupabase: boolean; error?: string }> {
  const nextState: ProjectDrawingsState = {
    ...state,
    version: 1,
    updatedAt: new Date().toISOString(),
  };

  if (nextState.isPromotedToProduction) {
    saveLocalProdCache(projectId, nextState);
  }
  emitProjectDrawingsUpdated(projectId, nextState);

  if (!isSupabaseConfigured || !supabase) {
    return { ok: true, syncedToSupabase: false };
  }

  try {
    const { data: currentRow, error: readErr } = await supabase
      .from('du_an')
      .select('sample_header')
      .eq('id', projectId)
      .maybeSingle();

    if (readErr) {
      return {
        ok: false,
        syncedToSupabase: false,
        error: `Không đọc được cấu hình dự án trên Supabase: ${readErr.message}`,
      };
    }

    const existingHeader =
      currentRow &&
      typeof (currentRow as { sample_header?: unknown }).sample_header === 'object' &&
      (currentRow as { sample_header?: Record<string, unknown> | null }).sample_header !== null
        ? { ...(currentRow as { sample_header: Record<string, unknown> }).sample_header }
        : {};

    const mergedHeader = {
      ...existingHeader,
      _projectDrawings: nextState,
    };

    const { error: writeErr } = await supabase
      .from('du_an')
      .update({ sample_header: mergedHeader })
      .eq('id', projectId);

    if (writeErr) {
      return {
        ok: false,
        syncedToSupabase: false,
        error: `Không lưu được trạng thái bản vẽ lên Supabase: ${writeErr.message}`,
      };
    }

    return { ok: true, syncedToSupabase: true };
  } catch (err) {
    return {
      ok: false,
      syncedToSupabase: false,
      error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase.',
    };
  }
}

export async function loadProjectDrawingsState(projectId: string): Promise<{
  state: ProjectDrawingsState;
  source: 'production_supabase' | 'production_cache' | 'demo_local';
}> {
  const remote = await fetchProjectDrawingsFromSupabase(projectId);
  if (remote?.isPromotedToProduction) {
    saveLocalProdCache(projectId, remote);
    return { state: remote, source: 'production_supabase' };
  }

  const cachedProd = loadLocalProdCache(projectId);
  if (cachedProd?.isPromotedToProduction) {
    return { state: cachedProd, source: 'production_cache' };
  }

  return { state: loadLocalDemoState(projectId), source: 'demo_local' };
}

/**
 * Promotes the module from Demo Sandbox to Production.
 * Always strips `isDemoSeed` items and inline base64 data URLs so production `du_an.sample_header` stays clean.
 */
export async function promoteDrawingFeatureToProduction(
  projectId: string,
  actor: { id: string; name: string },
  currentSheets: DrawingSheet[] = []
): Promise<{ ok: boolean; state: ProjectDrawingsState; syncedToSupabase: boolean; error?: string }> {
  const cleanSheets: DrawingSheet[] = currentSheets
    .map((sheet) => ({
      ...sheet,
      revisions: sheet.revisions.filter(
        (rev) => !rev.isDemoSeed && !rev.fileUrl.startsWith('data:') && !rev.fileUrl.startsWith('blob:')
      ),
      pins: sheet.pins.filter(
        (pin) => !pin.isDemoSeed && !pin.sketchImageUrl.startsWith('data:') && !pin.sketchImageUrl.startsWith('blob:')
      ),
    }))
    .filter((sheet) => sheet.revisions.length > 0);

  const promotedState: ProjectDrawingsState = {
    version: 1,
    isPromotedToProduction: true,
    promotedAt: new Date().toISOString(),
    promotedByName: actor.name,
    updatedAt: new Date().toISOString(),
    sheets: cleanSheets,
  };

  const result = await saveProjectDrawingsToSupabase(projectId, promotedState);
  if (!result.ok && result.syncedToSupabase === false && isSupabaseConfigured) {
    return {
      ok: false,
      state: loadLocalDemoState(projectId),
      syncedToSupabase: false,
      error: result.error,
    };
  }

  clearLocalDemoState(projectId);
  emitProjectDrawingsUpdated(projectId, promotedState);

  return {
    ok: true,
    state: promotedState,
    syncedToSupabase: result.syncedToSupabase,
  };
}

export async function notifyDrawingChangeToTeam(params: {
  projectId: string;
  title: string;
  message: string;
  type: 'danger' | 'warning' | 'info';
  targetRoles: RoleId[];
  entityId?: string;
}): Promise<void> {
  const notif = {
    id: `notif-drw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: params.title,
    message: params.message,
    type: params.type,
    targetRoles: params.targetRoles,
    projectId: params.projectId,
    targetTab: 'drawings' as never,
    targetEntityId: params.entityId,
    createdAt: new Date().toISOString(),
    read: false,
  };
  await insertThongBaoDirect(notif);
  void dispatchZaloWorkNotification(notif, []);
}

function makeSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Creates a crisp architectural floorplan revision pair (Rev.00 vs Rev.01) solely for Demo Sandbox testing.
 */
export function createDemoSeedSheets(actor: { id: string; name: string }): DrawingSheet[] {
  const now = new Date();
  const earlier = new Date(now.getTime() - 2 * 24 * 3600 * 1000).toISOString();
  const latest = now.toISOString();

  const rev00Svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 760" width="1200" height="760">
  <rect width="1200" height="760" fill="#ffffff"/>
  <g stroke="#e2e8f0" stroke-width="1">
    <path d="M100 60V690M250 60V690M400 60V690M550 60V690M700 60V690M850 60V690M1000 60V690M1120 60V690"/>
    <path d="M80 120H1140M80 260H1140M80 400H1140M80 540H1140M80 680H1140"/>
  </g>
  <g stroke="#1e293b" stroke-width="6" fill="none">
    <rect x="120" y="100" width="960" height="560"/>
    <line x1="480" y1="100" x2="480" y2="390"/>
    <line x1="480" y1="470" x2="480" y2="660"/>
    <line x1="120" y1="380" x2="360" y2="380"/>
    <line x1="420" y1="380" x2="480" y2="380"/>
    <line x1="780" y1="100" x2="780" y2="410"/>
    <line x1="780" y1="490" x2="780" y2="660"/>
    <line x1="780" y1="340" x2="1080" y2="340"/>
  </g>
  <g stroke="#334155" stroke-width="2.5" fill="none">
    <path d="M480 390 A80 80 0 0 1 560 470"/>
    <line x1="480" y1="390" x2="560" y2="390"/>
    <path d="M360 380 A60 60 0 0 0 420 320"/>
    <line x1="420" y1="380" x2="420" y2="320"/>
    <rect x="850" y="150" width="140" height="110"/>
    <path d="M850 175H990M850 200H990M850 225H990M850 250H990"/>
    <circle cx="630" cy="210" r="24"/>
    <rect x="180" y="160" width="220" height="130" stroke-dasharray="10 6"/>
  </g>
  <g fill="#0f172a" font-family="Arial, sans-serif" font-weight="700">
    <text x="145" y="145" font-size="20">KHU VỰC A - PHÒNG HỌP</text>
    <text x="530" y="145" font-size="20">SẢNH TRUNG TÂM</text>
    <text x="820" y="138" font-size="18">TRỤC THANG BỘ</text>
    <text x="820" y="385" font-size="18">PHÒNG KỸ THUẬT MEP</text>
    <text x="150" y="430" font-size="19">KHU LÀM VIỆC</text>
    <text x="595" y="216" font-size="14">COT-1</text>
    <text x="120" y="720" font-size="18">KT-01 · MẶT BẰNG TẦNG 2 · REV.00 (DEMO)</text>
    <text x="880" y="720" font-size="16" fill="#475569">TL 1:100</text>
  </g>
</svg>`;

  const rev01Svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 760" width="1200" height="760">
  <rect width="1200" height="760" fill="#ffffff"/>
  <g stroke="#e2e8f0" stroke-width="1">
    <path d="M100 60V690M250 60V690M400 60V690M550 60V690M700 60V690M850 60V690M1000 60V690M1120 60V690"/>
    <path d="M80 120H1140M80 260H1140M80 400H1140M80 540H1140M80 680H1140"/>
  </g>
  <g stroke="#1e293b" stroke-width="6" fill="none">
    <rect x="120" y="100" width="960" height="560"/>
    <line x1="560" y1="100" x2="560" y2="390"/>
    <line x1="560" y1="470" x2="560" y2="660"/>
    <line x1="120" y1="380" x2="430" y2="380"/>
    <line x1="500" y1="380" x2="560" y2="380"/>
    <line x1="780" y1="100" x2="780" y2="300"/>
    <line x1="780" y1="380" x2="780" y2="660"/>
    <line x1="780" y1="420" x2="1080" y2="420"/>
  </g>
  <g stroke="#334155" stroke-width="2.5" fill="none">
    <path d="M560 390 A80 80 0 0 1 640 470"/>
    <line x1="560" y1="390" x2="640" y2="390"/>
    <path d="M430 380 A70 70 0 0 0 500 310"/>
    <line x1="500" y1="380" x2="500" y2="310"/>
    <rect x="830" y="135" width="190" height="145"/>
    <path d="M830 164H1020M830 193H1020M830 222H1020M830 251H1020"/>
    <circle cx="670" cy="210" r="24"/>
    <rect x="170" y="150" width="310" height="150" stroke-dasharray="10 6"/>
    <rect x="840" y="480" width="180" height="110"/>
  </g>
  <g fill="#0f172a" font-family="Arial, sans-serif" font-weight="700">
    <text x="145" y="140" font-size="20">KHU VỰC A - PHÒNG HỌP (MỞ RỘNG)</text>
    <text x="605" y="145" font-size="20">SẢNH</text>
    <text x="820" y="128" font-size="18">TRỤC THANG BỘ (MỚI)</text>
    <text x="820" y="460" font-size="18">PHÒNG KỸ THUẬT MEP</text>
    <text x="150" y="430" font-size="19">KHU LÀM VIỆC</text>
    <text x="636" y="216" font-size="14">COT-1</text>
    <text x="860" y="540" font-size="16">TỦ ĐIỆN CHÍNH</text>
    <text x="120" y="720" font-size="18">KT-01 · MẶT BẰNG TẦNG 2 · REV.01 (DEMO)</text>
    <text x="880" y="720" font-size="16" fill="#475569">TL 1:100</text>
  </g>
</svg>`;

  const sheetId = 'demo-sheet-kt01';
  const rev00Id = 'demo-rev-kt01-00';
  const rev01Id = 'demo-rev-kt01-01';

  return [
    {
      id: sheetId,
      code: 'KT-01',
      title: 'Mặt bằng bố trí tầng 2 (Demo)',
      discipline: 'Kiến trúc',
      updatedAt: latest,
      revisions: [
        {
          id: rev00Id,
          revLabel: 'Rev.00',
          fileName: 'KT-01_Mat_Bang_Tang_2_Rev00.svg',
          fileUrl: makeSvgDataUrl(rev00Svg),
          mimeType: 'image/svg+xml',
          fileKind: 'image',
          width: 1200,
          height: 760,
          note: 'Bản vẽ phát hành ban đầu (dữ liệu Demo)',
          uploadedByUserId: actor.id,
          uploadedByName: actor.name,
          uploadedAt: earlier,
          isDemoSeed: true,
        },
        {
          id: rev01Id,
          revLabel: 'Rev.01',
          fileName: 'KT-01_Mat_Bang_Tang_2_Rev01.svg',
          fileUrl: makeSvgDataUrl(rev01Svg),
          mimeType: 'image/svg+xml',
          fileKind: 'image',
          width: 1200,
          height: 760,
          note: 'Dời vách phòng họp sang phải 800mm, mở rộng thang bộ và dời tủ điện xuống dưới',
          uploadedByUserId: actor.id,
          uploadedByName: actor.name,
          uploadedAt: latest,
          isDemoSeed: true,
        },
      ],
      acknowledgements: [],
      pins: [],
    },
  ];
}
