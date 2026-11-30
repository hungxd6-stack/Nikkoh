import React from 'react';
import { X, Award, Clock, Briefcase, Lock, Phone, Mail } from 'lucide-react';
import { Project, UserAccount } from '../types/nikkoh';
import { formatVND, getRoleLabel } from '../utils/formatters';
import { canViewStaffSalaryAndEvaluation, getProjectTabStatus } from '../utils/permissions';

interface StaffProfileModalProps {
  staff: UserAccount;
  viewer: UserAccount;
  projects: Project[];
  onClose: () => void;
}

export const StaffProfileModal: React.FC<StaffProfileModalProps> = ({
  staff,
  viewer,
  projects,
  onClose,
}) => {
  const canSeeSensitive = canViewStaffSalaryAndEvaluation(viewer);
  const activeProjects = projects.filter(
    (p) =>
      getProjectTabStatus(p) === 'ACTIVE' &&
      (p.directorId === staff.id || p.leadPmId === staff.id || p.teamMemberIds.includes(staff.id))
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-profile-title"
        className="bg-white border border-slate-200 rounded-xl w-full max-w-xl overflow-hidden shadow-xl"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 id="staff-profile-title" className="text-lg font-bold text-slate-900">
              Hồ sơ năng lực nhân sự
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {getRoleLabel(staff.role)} · {staff.specialty}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hồ sơ nhân sự"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Basic Info */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <p className="text-base font-bold text-slate-900">{staff.name}</p>
              <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  {staff.email}
                </span>
                <span className="inline-flex items-center gap-1 font-mono-tabular">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  {staff.phone}
                </span>
              </div>
            </div>
            <div className="text-right text-xs text-slate-500">
              <span>Đã hoàn thành </span>
              <span className="font-bold text-slate-900 font-mono-tabular">{staff.completedCount}</span>
              <span> công trình</span>
            </div>
          </div>

          {/* Performance & Sensitive Salary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <span>Tỷ lệ đúng tiến độ</span>
              </div>
              <p className="text-xl font-bold text-slate-900 font-mono-tabular mt-1.5">
                {canSeeSensitive ? `${staff.onTimeRate}%` : 'Đã bảo mật'}
              </p>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Award className="w-3.5 h-3.5 text-amber-600" />
                <span>Điểm nghiệm thu QA</span>
              </div>
              <p className="text-xl font-bold text-slate-900 font-mono-tabular mt-1.5">
                {canSeeSensitive ? `${staff.qaScore}/100` : 'Đã bảo mật'}
              </p>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                <span>Mức lương cơ bản</span>
              </div>
              {canSeeSensitive ? (
                <p className="text-base font-bold text-amber-700 font-mono-tabular mt-1.5">
                  {formatVND(staff.salary)}
                </p>
              ) : (
                <p className="text-xs font-medium text-slate-500 mt-2">
                  Chỉ Giám đốc &amp; GĐDA được xem
                </p>
              )}
            </div>
          </div>

          {!canSeeSensitive && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
              <Lock className="w-4 h-4 text-slate-500 shrink-0" />
              <span>
                Theo quy tắc bảo mật Phương án A, dữ liệu mức lương và đánh giá năng lực chi tiết chỉ hiển thị với Giám đốc công ty và Giám đốc dự án.
              </span>
            </div>
          )}

          {/* Active Projects */}
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 mb-2.5">
              <Briefcase className="w-4 h-4 text-slate-500" />
              <span>Dự án đang tham gia ({activeProjects.length})</span>
            </div>
            {activeProjects.length === 0 ? (
              <p className="text-xs text-slate-500 py-3 px-4 rounded-lg border border-slate-200 bg-slate-50">
                Hiện tại nhân sự này chưa tham gia công trình đang thi công nào.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {activeProjects.map((p) => (
                  <div key={p.id} className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{p.name}</p>
                      <p className="text-slate-500 truncate">{p.code} · {p.location}</p>
                    </div>
                    <span className="font-mono-tabular text-slate-600 whitespace-nowrap">
                      {p.leadPmId === staff.id ? 'PM phụ trách' : p.directorId === staff.id ? 'GĐDA' : 'Thành viên'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
