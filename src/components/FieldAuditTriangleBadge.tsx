import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';
import {
  PaymentRequest,
  PoInlineAddendum,
  PurchaseOrder,
  RoleId,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from '../utils/formatters';

export interface AuditLogEntry {
  id?: string;
  fieldKey?: string;
  fieldLabel?: string;
  oldValue?: string;
  newValue?: string;
  editedBy?: string;
  editedByRole?: RoleId | string;
  editedById?: string;
  editedAt?: string;
  revisionNo?: number;
}

export function formatAuditRoleLabel(
  role?: RoleId | string | null,
  editedById?: string,
  users?: UserAccount[],
  editedByName?: string
): string {
  let effectiveRole = role;
  if (!effectiveRole && users && users.length > 0) {
    if (editedById) {
      effectiveRole = users.find((u) => u.id === editedById)?.role;
    }
    if (!effectiveRole && editedByName) {
      const norm = editedByName.trim().toLowerCase();
      effectiveRole = users.find((u) => u.name.trim().toLowerCase() === norm)?.role;
    }
  }
  switch (effectiveRole) {
    case 'ACCOUNTANT':
      return 'Kế toán';
    case 'PURCHASING':
      return 'Purchasing';
    case 'SUPER_ADMIN':
      return 'Giám đốc';
    case 'PROJECT_DIRECTOR':
      return 'GĐDA';
    case 'PM':
      return 'PM';
    case 'QS':
      return 'QS';
    case 'SITE_SUPERVISOR':
      return 'Giám sát';
    case 'ADMIN':
      return 'Admin';
    default:
      return effectiveRole ? String(effectiveRole) : '';
  }
}

export function formatAuditTimestamp(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    const clean = String(iso).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      const [y, m, d] = clean.split('-');
      return `00:00 - ${d}/${m}/${y}`;
    }
    return clean;
  }
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  return `${hh}:${mm} - ${dd}/${mo}/${yyyy}`;
}

export function sortAuditLogsNewestFirst<T extends { editedAt?: string }>(logs: T[]): T[] {
  return [...logs].sort((a, b) => {
    const ta = a.editedAt ? new Date(a.editedAt).getTime() : 0;
    const tb = b.editedAt ? new Date(b.editedAt).getTime() : 0;
    const safeA = Number.isFinite(ta) ? ta : 0;
    const safeB = Number.isFinite(tb) ? tb : 0;
    return safeB - safeA;
  });
}

function resolveUserRole(
  entry: AuditLogEntry,
  users?: UserAccount[]
): RoleId | string | undefined {
  if (entry.editedByRole) return entry.editedByRole;
  if (!users || users.length === 0) return undefined;
  if (entry.editedById) {
    const foundById = users.find((u) => u.id === entry.editedById);
    if (foundById) return foundById.role;
  }
  if (entry.editedBy) {
    const norm = entry.editedBy.trim().toLowerCase();
    const foundByName = users.find((u) => u.name.trim().toLowerCase() === norm);
    if (foundByName) return foundByName.role;
  }
  return undefined;
}

/**
 * Gom toàn bộ lịch sử chỉnh sửa của 1 hồ sơ PO (PO + các ĐNTT liên kết + các Phụ lục phát sinh)
 * để hiển thị biểu tượng Tam giác vàng (⚠️) trên bảng danh sách bên ngoài.
 */
export function collectPoRowAuditLogs(
  po: PurchaseOrder | undefined,
  paymentRequests: PaymentRequest[] = []
): AuditLogEntry[] {
  if (!po) return [];
  const entries: AuditLogEntry[] = [];

  const poLogs = Array.isArray(po.editHistory) ? po.editHistory : [];
  for (const l of poLogs) {
    entries.push({
      id: l.id,
      fieldKey: l.fieldKey,
      fieldLabel: l.fieldLabel,
      oldValue: l.oldValue,
      newValue: l.newValue,
      editedBy: l.editedBy,
      editedByRole: l.editedByRole,
      editedById: l.editedById,
      editedAt: l.editedAt,
      revisionNo: l.revisionNo,
    });
  }

  // Fallback tương thích ngược cho các bản ghi Supabase cũ chỉ có poRevisions
  const revLogs = Array.isArray(po.poRevisions) ? po.poRevisions : [];
  for (const rev of revLogs) {
    const hasMatchInHistory = poLogs.some(
      (l) =>
        l.revisionNo === rev.revisionNumber ||
        (l.editedAt && rev.editedAt && l.editedAt === rev.editedAt)
    );
    if (!hasMatchInHistory) {
      entries.push({
        id: rev.id,
        fieldKey: rev.changedFields?.[0] || 'totalAmount',
        fieldLabel: rev.reason || `Điều chỉnh PO Rev.${String(rev.revisionNumber).padStart(2, '0')}`,
        oldValue: formatVND(rev.oldTotalAmount),
        newValue: formatVND(rev.newTotalAmount),
        editedBy: rev.editedByName,
        editedByRole: rev.editedByRole,
        editedById: rev.editedById,
        editedAt: rev.editedAt,
        revisionNo: rev.revisionNumber,
      });
    }
  }

  const linkedReqs = paymentRequests.filter((r) => r.poId === po.id);
  for (const req of linkedReqs) {
    for (const l of req.editHistory ?? []) {
      entries.push({
        id: `${req.id}:${l.id}`,
        fieldKey: l.fieldKey,
        fieldLabel: `${req.installmentLabel} · ${l.fieldLabel}`,
        oldValue: l.oldValue,
        newValue: l.newValue,
        editedBy: l.editedBy,
        editedByRole: l.editedByRole,
        editedById: l.editedById,
        editedAt: l.editedAt,
      });
    }
  }

  for (const add of (po.inlineAddendums ?? []) as PoInlineAddendum[]) {
    for (const l of add.editHistory ?? []) {
      entries.push({
        id: `${add.id}:${l.id}`,
        fieldKey: l.fieldKey,
        fieldLabel: `${add.addendumPoNumber} · ${l.fieldLabel}`,
        oldValue: l.oldValue,
        newValue: l.newValue,
        editedBy: l.editedBy,
        editedByRole: l.editedByRole,
        editedById: l.editedById,
        editedAt: l.editedAt,
        revisionNo: l.revisionNo,
      });
    }
  }

  return sortAuditLogsNewestFirst(entries);
}

interface FieldAuditTriangleBadgeProps {
  logs: AuditLogEntry[];
  users?: UserAccount[];
  titleHint?: string;
  align?: 'right' | 'left';
  testId?: string;
  className?: string;
}

export const FieldAuditTriangleBadge: React.FC<FieldAuditTriangleBadgeProps> = ({
  logs,
  users,
  titleHint,
  align = 'right',
  testId,
  className = '',
}) => {
  const sortedLogs = useMemo(() => sortAuditLogsNewestFirst(logs), [logs]);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; placeAbove: boolean }>({
    top: 0,
    left: 0,
    placeAbove: false,
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const updateCoords = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popWidth = 310;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const placeAbove = rect.bottom + 210 > vh && rect.top > 180;
    let left = align === 'right' ? rect.right - popWidth : rect.left;
    if (left + popWidth > vw - 12) left = vw - popWidth - 12;
    if (left < 12) left = 12;
    const top = placeAbove ? Math.max(12, rect.top - 6) : Math.min(vh - 12, rect.bottom + 6);
    setCoords({ top, left, placeAbove });
  };

  useEffect(() => {
    if (!open) return;
    updateCoords();
    const onScrollOrResize = () => updateCoords();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setPinned(false);
      }
    };
    const onDocPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
        setPinned(false);
      }
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onDocPointerDown);
    document.addEventListener('touchstart', onDocPointerDown, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onDocPointerDown);
      document.removeEventListener('touchstart', onDocPointerDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => () => clearCloseTimer(), []);

  if (sortedLogs.length === 0) return null;

  const scheduleClose = () => {
    if (pinned) return;
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
    }, 140);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={testId}
        aria-label={titleHint || 'Xem lịch sử chỉnh sửa'}
        onMouseEnter={() => {
          clearCloseTimer();
          updateCoords();
          setOpen(true);
        }}
        onMouseLeave={scheduleClose}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          clearCloseTimer();
          updateCoords();
          setPinned((prev) => {
            const next = !prev || !open;
            setOpen(next);
            return next;
          });
        }}
        className={`inline-flex items-center justify-center p-0.5 rounded text-amber-500 hover:text-amber-600 focus:outline-none cursor-pointer align-top transition-transform hover:scale-110 ${className}`}
      >
        <AlertTriangle className="w-3.5 h-3.5 fill-amber-100 stroke-[2.3]" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            data-testid={testId ? `${testId}-popover` : 'field-audit-popover'}
            onMouseEnter={() => clearCloseTimer()}
            onMouseLeave={scheduleClose}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: 310,
              transform: coords.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="no-print z-[140] rounded-xl border border-amber-300 bg-white shadow-xl text-left text-[11.5px] text-slate-800 overflow-hidden"
          >
            <div className="px-3 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-extrabold text-amber-950 truncate">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="truncate">
                  {titleHint || 'Lịch sử điều chỉnh'} ({sortedLogs.length})
                </span>
              </div>
              {pinned && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    setPinned(false);
                  }}
                  className="text-[10px] font-bold text-amber-800 hover:text-amber-950 px-1.5 py-0.5 rounded bg-amber-100/80 cursor-pointer shrink-0"
                >
                  Đóng
                </button>
              )}
            </div>

            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
              {sortedLogs.map((entry, idx) => {
                const roleCode = resolveUserRole(entry, users);
                const roleLabel = formatAuditRoleLabel(roleCode);
                const actorLine = roleLabel
                  ? `${entry.editedBy || 'Nhân sự'} · (${roleLabel})`
                  : entry.editedBy || 'Nhân sự';
                return (
                  <div key={entry.id || `${idx}-${entry.editedAt || ''}`} className="px-3 py-2 space-y-0.5">
                    {entry.fieldLabel && (
                      <div className="text-[10.5px] font-bold text-slate-600 truncate">
                        {entry.fieldLabel}
                      </div>
                    )}
                    <div className="text-[11px]">
                      <span className="text-slate-500">Người sửa:</span>{' '}
                      <strong className="text-slate-900">{actorLine}</strong>
                    </div>
                    <div className="text-[11px] font-mono-tabular">
                      <span className="font-sans text-slate-500">Thời gian sửa:</span>{' '}
                      <span className="text-slate-700">{formatAuditTimestamp(entry.editedAt)}</span>
                    </div>
                    <div className="text-[11px] leading-snug break-words">
                      <span className="text-slate-500">Giá trị thay đổi:</span>{' '}
                      <span className="text-rose-600 line-through">
                        {entry.oldValue || '—'}
                      </span>{' '}
                      <span className="text-slate-400">→</span>{' '}
                      <strong className="text-emerald-700">
                        {entry.newValue || '—'}
                      </strong>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
