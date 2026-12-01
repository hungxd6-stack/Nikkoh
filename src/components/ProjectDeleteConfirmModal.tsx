import React, { useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { Project } from '../types/nikkoh';
import { formatVND } from '../utils/formatters';

interface ProjectDeleteConfirmModalProps {
  project: Project;
  onClose: () => void;
  onConfirmDelete: (projectId: string) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const ProjectDeleteConfirmModal: React.FC<ProjectDeleteConfirmModalProps> = ({
  project,
  onClose,
  onConfirmDelete,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState('');

  const handleConfirm = async () => {
    if (isDeleting) return;
    setError('');
    setIsDeleting(true);
    try {
      const res = await onConfirmDelete(project.id);
      if (res && !res.ok) {
        setError(res.error || 'Không thể xóa dự án khỏi Supabase.');
        return;
      }
      onClose();
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-project-confirm-title"
      className="fixed inset-0 z-[70] bg-slate-900/60 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-red-50">
          <div className="flex items-center gap-2 text-red-800">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h3 id="delete-project-confirm-title" className="text-sm font-bold">
              Xác nhận xóa vĩnh viễn dự án
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại xác nhận xóa dự án"
            className="p-1 rounded text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs text-slate-700">
          <p>
            Bạn sắp xóa bỏ hoàn toàn dự án sau khỏi hệ thống và cơ sở dữ liệu Supabase (bảng{' '}
            <span className="font-mono-tabular font-semibold">du_an</span> và toàn bộ chi phí, nghiệm thu, phiếu kho liên quan):
          </p>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <p className="font-mono-tabular font-bold text-slate-900">{project.code}</p>
            <p className="font-bold text-slate-900 text-sm">{project.name}</p>
            <p className="text-slate-500">
              {project.client} · {formatVND(project.contractValue)}
            </p>
          </div>

          <p className="text-red-700 font-semibold">
            Thao tác này không thể hoàn tác sau khi xác nhận.
          </p>

          {error && (
            <div role="alert" className="p-2.5 rounded bg-red-50 border border-red-200 text-red-700 font-semibold">
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5 text-xs">
          <button
            type="button"
            disabled={isDeleting}
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
          >
            Hủy bỏ
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{isDeleting ? 'Đang xóa...' : 'Xác nhận xóa vĩnh viễn'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
