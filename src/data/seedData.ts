import {
  AppNotification,
  MaterialRequisition,
  Project,
  UserAccount,
  WarehouseItem,
} from '../types/nikkoh';
import { hashPassword } from '../utils/authCrypto';

export const IMG_WALNUT = '/src/assets/images/sample_walnut_laminate_1796010280020.jpg';
export const IMG_TERRAZZO = '/src/assets/images/sample_terrazzo_stone_1796010280021.jpg';
export const IMG_LACQUER = '/src/assets/images/sample_matte_lacquer_1796010280459.jpg';
export const IMG_BOUCLE = '/src/assets/images/sample_boucle_fabric_1796010281428.jpg';
export const IMG_BRASS = '/src/assets/images/sample_brushed_brass_1796010281548.jpg';

/**
 * Production Initial Account Seed:
 * Duy nhất 01 tài khoản Super Admin gốc (Nguyễn Duy Hưng).
 * Toàn bộ tài khoản nhân sự mẫu đã được xóa sạch.
 * isFirstLogin = true bắt buộc đổi mật khẩu ngay lần đăng nhập đầu tiên.
 */
export function createSeedUsers(): UserAccount[] {
  return [
    {
      id: 'u-sa',
      name: 'Nguyễn Duy Hưng',
      email: 'admin@nikkoh.vn',
      passwordHash: hashPassword('Admin@123'),
      isFirstLogin: true,
      position: 'Tổng Giám đốc',
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
      createdBy: 'SYSTEM',
      createdAt: '2026-01-01',
      phone: '0903 888 999',
      salary: 85_000_000,
      onTimeRate: 100,
      qaScore: 100,
      completedCount: 0,
      specialty: 'Điều hành chiến lược & Hợp đồng tổng',
      personalTaxRate: 10,
    },
  ];
}

/** Production mode: 0 demo projects. */
export function createSeedProjects(): Project[] {
  return [];
}

/** Production mode: 0 demo notifications. */
export function createSeedNotifications(): AppNotification[] {
  return [];
}

/** Production mode: 0 demo material requisitions. */
export function createSeedRequisitions(): MaterialRequisition[] {
  return [];
}

/**
 * Giữ lại duy nhất danh mục Kho Vật Tư Công Ty (KCT) thực tế của Nikkoh.
 */
export function createSeedWarehouseItems(): WarehouseItem[] {
  return [
    {
      id: 'wh-1',
      sku: 'KCT-GO-001',
      name: 'Ván MDF lõi xanh chống ẩm An Cường 17mm (1220x2440)',
      category: 'Gỗ & Ván công nghiệp',
      unit: 'Tấm',
      stockQuantity: 145,
      minStockThreshold: 40,
      unitPrice: 540_000,
      warehouseLocation: 'Kệ A1 · Kho Tổng Hoàng Văn Thái, Hà Nội',
      supplier: 'Gỗ An Cường',
      approvalStatus: 'Đã duyệt',
      lastUpdated: '2026-11-28',
    },
    {
      id: 'wh-2',
      sku: 'KCT-GO-002',
      name: 'Tấm Laminate An Cường LK 4424 D vân Óc Chó (0.8mm)',
      category: 'Gỗ & Ván công nghiệp',
      unit: 'Tấm',
      stockQuantity: 18,
      minStockThreshold: 25,
      unitPrice: 465_000,
      warehouseLocation: 'Kệ A2 · Kho Tổng Hoàng Văn Thái, Hà Nội',
      supplier: 'Gỗ An Cường',
      approvalStatus: 'Đã duyệt',
      lastUpdated: '2026-11-27',
    },
    {
      id: 'wh-3',
      sku: 'KCT-SON-001',
      name: 'Sơn nội thất Dulux EasyClean Mờ 45YY 74/073 (Thùng 18L)',
      category: 'Sơn & Hóa chất',
      unit: 'Thùng',
      stockQuantity: 34,
      minStockThreshold: 12,
      unitPrice: 2_380_000,
      warehouseLocation: 'Khu B1 · Kho Tổng Hà Nội',
      supplier: 'Dulux AkzoNobel',
      approvalStatus: 'Đã duyệt',
      lastUpdated: '2026-11-26',
    },
    {
      id: 'wh-4',
      sku: 'KCT-DA-001',
      name: 'Đá Terrazzo mài mờ TRZ-W08 khổ 600x600x20mm',
      category: 'Gạch & Đá hoàn thiện',
      unit: 'm²',
      stockQuantity: 112,
      minStockThreshold: 35,
      unitPrice: 790_000,
      warehouseLocation: 'Bãi C1 · Kho Tổng Hà Nội',
      supplier: 'Vietceramics',
      approvalStatus: 'Đã duyệt',
      lastUpdated: '2026-11-25',
    },
    {
      id: 'wh-5',
      sku: 'KCT-PK-001',
      name: 'Bản lề giảm chấn Inox 304 Häfele (Bộ 2 chiếc)',
      category: 'Phụ kiện & Kim khí',
      unit: 'Bộ',
      stockQuantity: 280,
      minStockThreshold: 80,
      unitPrice: 145_000,
      warehouseLocation: 'Tủ D1 · Kho Phụ kiện Hà Nội',
      supplier: 'Häfele Việt Nam',
      approvalStatus: 'Đã duyệt',
      lastUpdated: '2026-11-28',
    },
    {
      id: 'wh-6',
      sku: 'KCT-PK-002',
      name: 'Nẹp chỉ L & Tay nắm âm tủ Inox mạ PVD Đồng Xước 200mm',
      category: 'Phụ kiện & Kim khí',
      unit: 'Thanh',
      stockQuantity: 16,
      minStockThreshold: 20,
      unitPrice: 290_000,
      warehouseLocation: 'Tủ D2 · Kho Phụ kiện Hà Nội',
      supplier: 'Häfele Việt Nam',
      approvalStatus: 'Đã duyệt',
      lastUpdated: '2026-11-24',
    },
    {
      id: 'wh-7',
      sku: 'KCT-DIEN-001',
      name: 'Đèn rọi ray LED Philips 20W 4000K CRI>90 vỏ đen mờ',
      category: 'Thiết bị điện & Chiếu sáng',
      unit: 'Chiếc',
      stockQuantity: 96,
      minStockThreshold: 30,
      unitPrice: 410_000,
      warehouseLocation: 'Kệ E1 · Kho Thiết bị Hà Nội',
      supplier: 'Philips Lighting',
      approvalStatus: 'Đã duyệt',
      lastUpdated: '2026-11-28',
    },
    {
      id: 'wh-8',
      sku: 'KCT-MEP-001',
      name: 'Tấm thạch cao chống ẩm Gyproc Vĩnh Tường 12.5mm (1220x2440)',
      category: 'Vật tư MEP & Thạch cao',
      unit: 'Tấm',
      stockQuantity: 210,
      minStockThreshold: 60,
      unitPrice: 185_000,
      warehouseLocation: 'Khu F1 · Kho Tổng Hà Nội',
      supplier: 'Saint-Gobain Vĩnh Tường',
      approvalStatus: 'Đã duyệt',
      lastUpdated: '2026-11-27',
    },
    {
      id: 'wh-9',
      sku: 'KCT-MEP-002',
      name: 'Cáp điện Cadivi CVV 3x2.5mm² (Cuộn 100m)',
      category: 'Vật tư MEP & Thạch cao',
      unit: 'Cuộn',
      stockQuantity: 24,
      minStockThreshold: 8,
      unitPrice: 1_920_000,
      warehouseLocation: 'Khu F2 · Kho Thiết bị Hà Nội',
      supplier: 'Cadivi Việt Nam',
      approvalStatus: 'Đã duyệt',
      lastUpdated: '2026-11-26',
    },
  ];
}
