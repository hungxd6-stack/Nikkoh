import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info, MoreHorizontal } from 'lucide-react';

export interface RowActionItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'warning' | 'danger' | 'primary';
  danger?: boolean;
  dividerBefore?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}

interface RowActionMenuProps {
  items: RowActionItem[];
  testId?: string;
  ariaLabel?: string;
}

/**
 * Compact ⋯ overflow menu for secondary table row actions.
 * Renders via portal so it is never clipped by overflow-x-auto tables.
 */
export const RowActionMenu: React.FC<RowActionMenuProps> = ({
  items,
  testId,
  ariaLabel = 'Thao tác khác',
}) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const visibleItems = items.filter(Boolean);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        btnRef.current &&
        !btnRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleScroll = () => setOpen(false);

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open]);

  if (visibleItems.length === 0) return null;

  const toggleMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    const rect = btnRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 224;
      const estimatedHeight = Math.min(visibleItems.length * 38 + 12, 320);
      const left = Math.max(
        8,
        Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow >= estimatedHeight + 10
          ? rect.bottom + 6
          : Math.max(8, rect.top - estimatedHeight - 6);
      setCoords({ top, left });
    }
    setOpen(true);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        data-testid={testId}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={toggleMenu}
        className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: coords.top, left: coords.left }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-[120] w-56 rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl ring-1 ring-slate-900/5"
          >
            {visibleItems.map((item) => {
              const toneCls =
                item.tone === 'danger' || item.danger
                  ? 'text-rose-700 hover:bg-rose-50'
                  : item.tone === 'warning'
                  ? 'text-amber-800 hover:bg-amber-50'
                  : item.tone === 'primary'
                  ? 'text-indigo-700 hover:bg-indigo-50'
                  : 'text-slate-700 hover:bg-slate-50';
              return (
                <React.Fragment key={item.id}>
                  {item.dividerBefore && <div className="my-1 border-t border-slate-100" />}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    title={item.title}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(false);
                      item.onClick();
                    }}
                    className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${toneCls}`}
                  >
                    {item.icon && <span className="shrink-0">{item.icon}</span>}
                    <span className="truncate">{item.label}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
};

interface InfoTooltipProps {
  text?: string;
  content?: string;
  className?: string;
}

/**
 * Compact ⓘ hover tooltip icon to replace verbose inline explanations/guides.
 */
export const InfoTooltip: React.FC<InfoTooltipProps> = ({
  text,
  content,
  className = '',
}) => {
  const tooltipText = text ?? content ?? '';
  return (
    <span
      title={tooltipText}
      aria-label={tooltipText}
      className={`inline-flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-help shrink-0 ${className}`}
    >
      <Info className="w-3.5 h-3.5" />
    </span>
  );
};

export type UnifiedDocumentBadgeTone =
  | 'DRAFT'
  | 'PENDING'
  | 'APPROVED'
  | 'PAID'
  | 'RETURNED'
  | 'CANCELLED';

interface DocumentStatusBadgeProps {
  tone: UnifiedDocumentBadgeTone;
  label?: string;
  size?: 'sm' | 'md';
  testId?: string;
}

const DEFAULT_LABELS: Record<UnifiedDocumentBadgeTone, string> = {
  DRAFT: '📝 BẢN NHÁP',
  PENDING: '⏳ CHỜ DUYỆT',
  APPROVED: '✅ ĐÃ DUYỆT (APPROVED)',
  PAID: '💰 ĐÃ THANH TOÁN',
  RETURNED: '↩ CẦN BỔ SUNG',
  CANCELLED: '✕ ĐÃ HỦY BỎ',
};

const TONE_CLASSES: Record<UnifiedDocumentBadgeTone, string> = {
  DRAFT: 'bg-amber-100 text-amber-800 border-amber-300',
  PENDING: 'bg-blue-100 text-blue-800 border-blue-300',
  APPROVED: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  PAID: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  RETURNED: 'bg-orange-100 text-orange-800 border-orange-300',
  CANCELLED: 'bg-rose-100 text-rose-800 border-rose-300',
};

/**
 * Standardized high-visibility status badge for document modals and table rows.
 */
export const DocumentStatusBadge: React.FC<DocumentStatusBadgeProps> = ({
  tone,
  label,
  size = 'sm',
  testId,
}) => (
  <span
    data-testid={testId}
    className={`inline-flex items-center gap-1 rounded-lg border font-bold uppercase tracking-wide whitespace-nowrap shrink-0 ${
      TONE_CLASSES[tone]
    } ${size === 'md' ? 'px-2.5 py-1 text-xs' : 'px-2 py-0.5 text-[11px]'}`}
  >
    {label ?? DEFAULT_LABELS[tone]}
  </span>
);
