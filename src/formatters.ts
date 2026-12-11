import { RoleId } from '../types/nikkoh';

export interface RoleMeta {
  id: RoleId;
  name: string;
  shortName: string;
  description: string;
}

export const ALL_ROLES: RoleMeta[] = [
  {
    id: 'SUPER_ADMIN',
    name: 'Giám đốc công ty (Super Admin)',
    shortName: 'Giám đốc',
    description: 'Toàn quyền quản trị hệ thống, phê duyệt tài khoản, dự án và tài chính cấp cao.',
  },
  {
    id: 'PROJECT_DIRECTOR',
    name: 'Giám đốc dự án (GĐDA)',
    shortName: 'GĐDA',
    description: 'Nhận và điều phối dự án, tạo tài khoản PM/Giám sát chờ duyệt, kiểm soát chi phí.',
  },
  {
    id: 'PM',
    name: 'Quản lý dự án (PM)',
    shortName: 'PM',
    description: 'Điều hành thi công trực tiếp tại công trình, quản lý vật tư, tiến độ và nhân sự.',
  },
  {
    id: 'SITE_SUPERVISOR',
    name: 'Giám sát công trình',
    shortName: 'Giám sát',
    description: 'Theo dõi hiện trường, cập nhật tiến độ thi công, kiểm tra vật tư tại công trường.',
  },
  {
    id: 'ACCOUNTANT',
    name: 'Kế toán',
    shortName: 'Kế toán',
    description: 'Kiểm soát thuế VAT/TNCN, tạm ứng, phụ lục hợp đồng và quyết toán dự án hoàn thành.',
  },
  {
    id: 'ADMIN',
    name: 'Admin (Hành chính dự án)',
    shortName: 'Admin',
    description: 'Quản lý hồ sơ trình mẫu, chứng từ hành chính và điều phối thông báo nội bộ.',
  },
  {
    id: 'PURCHASING',
    name: 'Purchasing (Mua hàng)',
    shortName: 'Mua hàng',
    description: 'Đặt hàng nhà cung cấp, theo dõi thời gian sản xuất và lịch giao vật tư.',
  },
  {
    id: 'QS',
    name: 'QS (Khối lượng & Quyết toán)',
    shortName: 'QS',
    description: 'Kiểm soát khối lượng dự toán, phát sinh thầu phụ và hồ sơ thanh quyết toán.',
  },
  {
    id: 'DESIGN_MARKETING',
    name: 'Thiết kế & Marketing',
    shortName: 'Thiết kế / MKT',
    description: 'Quản lý bản vẽ tham chiếu, hồ sơ trình duyệt mẫu vật liệu và hình ảnh hoàn thiện.',
  },
];

export const EXTERNAL_PARTNER_ROLES: {
  id: 'CLIENT_OWNER' | 'CLIENT_DESIGNER' | 'CLIENT_CONSULTANT';
  name: string;
  shortName: string;
  description: string;
}[] = [
  {
    id: 'CLIENT_OWNER',
    name: 'Chủ đầu tư',
    shortName: 'Chủ đầu tư',
    description:
      'Xem tiến độ, Daily Report PDF, duyệt mẫu vật tư, xác nhận nghiệm thu/defect, bảo hành và tiến độ thanh toán hợp đồng CĐT.',
  },
  {
    id: 'CLIENT_DESIGNER',
    name: 'Đơn vị Thiết kế',
    shortName: 'Đơn vị Thiết kế',
    description:
      'Xem tiến độ, Daily Report PDF và phê duyệt / yêu cầu chỉnh sửa Mẫu vật tư & Shopdrawing.',
  },
  {
    id: 'CLIENT_CONSULTANT',
    name: 'Tư vấn Giám sát',
    shortName: 'Tư vấn Giám sát',
    description:
      'Xem tiến độ, Daily Report PDF, xác nhận nghiệm thu kỹ thuật, review Defect & theo dõi bảo hành.',
  },
];

export function getRoleLabel(role: RoleId): string {
  return (
    ALL_ROLES.find((r) => r.id === role)?.name ??
    EXTERNAL_PARTNER_ROLES.find((r) => r.id === role)?.name ??
    role
  );
}

export function getRoleShortLabel(role: RoleId): string {
  return (
    ALL_ROLES.find((r) => r.id === role)?.shortName ??
    EXTERNAL_PARTNER_ROLES.find((r) => r.id === role)?.shortName ??
    role
  );
}

export function formatVND(amount: number): string {
  const rounded = Math.round(amount);
  const formatted = new Intl.NumberFormat('vi-VN').format(rounded);
  return `${formatted} ₫`;
}

export function formatDateVN(dateStr?: string): string {
  if (!dateStr) return '—';
  const parts = dateStr.split('T')[0].split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatCountdown(deadlineIso: string | undefined, nowMs: number = Date.now()): {
  label: string;
  isExpired: boolean;
  isUrgent: boolean;
  remainingMs: number;
} {
  if (!deadlineIso) {
    return { label: 'Không giới hạn', isExpired: false, isUrgent: false, remainingMs: 0 };
  }
  const diff = new Date(deadlineIso).getTime() - nowMs;
  if (diff <= 0) {
    return { label: 'Đã hết hạn', isExpired: true, isUrgent: true, remainingMs: 0 };
  }
  const totalMinutes = Math.floor(diff / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const isUrgent = hours < 6;
  return {
    label: `${hours}g ${String(minutes).padStart(2, '0')}p`,
    isExpired: false,
    isUrgent,
    remainingMs: diff,
  };
}

export function addHoursIso(baseIso: string, hours: number): string {
  return new Date(new Date(baseIso).getTime() + hours * 3600 * 1000).toISOString();
}
