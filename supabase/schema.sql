-- =============================================================================
-- NIKKOH ERP — SUPABASE PRODUCTION SCHEMA (6 BẢNG ĐỘC LẬP + STORAGE + REALTIME)
-- CÔNG TY CỔ PHẦN XÂY DỰNG & THƯƠNG MẠI NIKKOH (MST: 0107745076)
-- Chạy script này trong Supabase SQL Editor để khởi tạo toàn bộ CSDL & Storage
-- =============================================================================

-- 1. Bảng NHÂN SỰ (Đăng nhập, 9 vai trò, đổi mật khẩu, lưu trữ nghỉ việc 365 ngày)
create table if not exists public.nhan_su (
  id text primary key,
  ho_ten text not null,
  email text not null unique,
  so_dien_thoai text not null default '',
  mat_khau text not null,
  doi_mat_khau_lan_dau boolean not null default true,
  vai_tro text not null,
  bo_phan_chuyen_mon text,
  chuc_vu text,
  trang_thai text not null default 'Đã kích hoạt',
  ngay_nghi_viec text,
  ly_do_nghi_viec text,
  muc_luong numeric not null default 20000000,
  ty_le_thue_tncn numeric not null default 10,
  chuyen_mon text not null default '',
  ty_le_dung_han numeric not null default 100,
  diem_qa numeric not null default 100,
  so_du_an_hoan_thanh integer not null default 0,
  nguoi_tao text not null default 'SYSTEM',
  ngay_tao text not null,
  zalo_user_id text,
  zalo_notify boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.nhan_su add column if not exists zalo_user_id text;
alter table public.nhan_su add column if not exists zalo_notify boolean not null default true;

-- 2. Bảng DỰ ÁN (Thông tin dự án, phân luồng GĐDA / khong_can_gdda, team, vật tư, tiến độ, bảo hành)
create table if not exists public.du_an (
  id text primary key,
  ma_du_an text not null,
  ten_du_an text not null,
  chu_dau_tu text not null,
  dia_diem text not null default '',
  ngay_bat_dau text not null,
  ngay_ket_thuc text not null,
  ngay_du_kien_hoan_thanh text,
  ngay_hoan_thanh text,
  han_quyet_toan_ngay integer not null default 30,
  ngay_quyet_toan_thuc_te text,
  gia_tri_hop_dong numeric not null default 0,
  du_toan_thau_phu numeric not null default 0,
  du_toan_vat_tu numeric not null default 0,
  chi_phi_quan_ly numeric not null default 0,
  chi_phi_ngoai_giao numeric not null default 0,
  ty_le_loi_nhuan_du_kien numeric not null default 25,
  ty_le_quy_thuong numeric not null default 12,
  nha_cung_cap jsonb not null default '[]'::jsonb,
  khong_can_gdda boolean not null default false,
  du_an_nho_tu_dong boolean not null default false,
  ghi_chu_giao_thang_pm text not null default '',
  nguoi_tao_id text not null,
  vai_tro_nguoi_tao text not null,
  giai_doan text not null,
  gdda_id text,
  han_nhan_viec_gdda text,
  gdda_tu_choi jsonb not null default '[]'::jsonb,
  team_thanh_vien jsonb not null default '[]'::jsonb,
  lead_pm_id text,
  quest_slots jsonb not null default '[]'::jsonb,
  vat_tu_hoan_thien jsonb not null default '[]'::jsonb,
  sample_header jsonb not null default '{}'::jsonb,
  trinh_duyet_mau jsonb not null default '[]'::jsonb,
  tien_do_chi_tiet jsonb not null default '[]'::jsonb,
  bao_cao_ngay jsonb not null default '[]'::jsonb,
  su_co_bao_hanh jsonb not null default '[]'::jsonb,
  da_nghiem_thu_ban_giao boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 3. Bảng CHI PHÍ (Chi phí trực tiếp, đề xuất chi phí, phát sinh HĐ CĐT, chi phí xuất kho KCT)
create table if not exists public.chi_phi (
  id text primary key,
  du_an_id text not null,
  loai_ban_ghi text not null default 'CHI_PHI',
  hang_muc text not null,
  dien_giai text not null,
  so_tien_truoc_thue numeric not null default 0,
  thue_vat numeric not null default 0,
  thue_tncn numeric not null default 0,
  tong_tien_sau_thue numeric generated always as (
    round(so_tien_truoc_thue * (1 + thue_vat / 100.0 + thue_tncn / 100.0))
  ) stored,
  trang_thai_duyet text not null default 'Đã duyệt',
  nguoi_nhap text not null,
  vai_tro_nguoi_nhap text not null,
  chung_tu_ten text not null default '',
  chung_tu_url text,
  ngay_chi text not null,
  la_phat_sinh boolean not null default false,
  ghi_chu text not null default '',
  updated_at timestamptz not null default now()
);

-- 4. Bảng NGHIỆM THU (Nghiệm thu vật tư đầu vào & 7 hạng mục thi công kèm checklist, hạn sửa, ảnh)
create table if not exists public.nghiem_thu (
  id text primary key,
  du_an_id text not null,
  loai_nghiem_thu text not null,
  hang_muc text not null,
  tieu_de text not null,
  trang_thai text not null default 'Chờ nghiệm thu',
  checklist jsonb not null default '[]'::jsonb,
  han_chinh_sua text,
  hinh_anh_urls jsonb not null default '[]'::jsonb,
  nguoi_tao_id text not null,
  nguoi_tao_ten text not null,
  nguoi_duyet_ten text,
  ngay_nghiem_thu text not null,
  ghi_chu text not null default '',
  updated_at timestamptz not null default now()
);

-- 5. Bảng KHO VẬT TƯ CÔNG TY (KCT) với cột gia_tri_ton tự động tính
create table if not exists public.kho_vat_tu (
  id text primary key,
  ma_sku text not null unique,
  ten_vat_tu text not null,
  nhom_vat_tu text not null,
  don_vi_tinh text not null,
  so_luong_ton numeric not null default 0,
  dinh_muc_toi_thieu numeric not null default 0,
  don_gia numeric not null default 0,
  gia_tri_ton numeric generated always as (round(so_luong_ton * don_gia)) stored,
  vi_tri_kho text not null,
  nha_cung_cap text not null,
  trang_thai_duyet text not null default 'Đã duyệt',
  de_xuat_boi text,
  de_xuat_so_luong_them numeric,
  de_xuat_don_gia_moi numeric,
  ngay_cap_nhat text not null,
  updated_at timestamptz not null default now()
);

-- 6. Bảng YÊU CẦU XUẤT KHO DỰ ÁN (Tạo khi bấm "Sử dụng", duyệt xuất kho trừ thẳng tồn kho)
create table if not exists public.yeu_cau_xuat_kho (
  id text primary key,
  ma_phieu text not null,
  du_an_id text not null,
  vat_tu_id text not null,
  ma_sku text not null,
  ten_vat_tu text not null,
  don_vi_tinh text not null,
  so_luong numeric not null,
  don_gia numeric not null,
  thanh_tien numeric generated always as (round(so_luong * don_gia)) stored,
  thoi_gian_can_tai_cong_truong text not null,
  muc_dich_vi_tri text not null,
  nguoi_yeu_cau_id text not null,
  nguoi_yeu_cau_ten text not null,
  vai_tro_nguoi_yeu_cau text not null,
  ngay_yeu_cau text not null,
  trang_thai text not null default 'Chờ duyệt xuất kho',
  nguoi_duyet_ten text,
  ngay_duyet text,
  ly_do_tu_choi text,
  updated_at timestamptz not null default now()
);

-- Indexes tối ưu truy vấn
create index if not exists idx_chi_phi_du_an on public.chi_phi (du_an_id);
create index if not exists idx_nghiem_thu_du_an on public.nghiem_thu (du_an_id);
create index if not exists idx_xuat_kho_du_an on public.yeu_cau_xuat_kho (du_an_id);

-- Bật Row Level Security (RLS) cho toàn bộ 6 bảng
alter table public.nhan_su enable row level security;
alter table public.du_an enable row level security;
alter table public.chi_phi enable row level security;
alter table public.nghiem_thu enable row level security;
alter table public.kho_vat_tu enable row level security;
alter table public.yeu_cau_xuat_kho enable row level security;

drop policy if exists "nhan_su_rw" on public.nhan_su;
create policy "nhan_su_rw" on public.nhan_su for all using (true) with check (true);

drop policy if exists "du_an_rw" on public.du_an;
create policy "du_an_rw" on public.du_an for all using (true) with check (true);

drop policy if exists "chi_phi_rw" on public.chi_phi;
create policy "chi_phi_rw" on public.chi_phi for all using (true) with check (true);

drop policy if exists "nghiem_thu_rw" on public.nghiem_thu;
create policy "nghiem_thu_rw" on public.nghiem_thu for all using (true) with check (true);

drop policy if exists "kho_vat_tu_rw" on public.kho_vat_tu;
create policy "kho_vat_tu_rw" on public.kho_vat_tu for all using (true) with check (true);

drop policy if exists "yeu_cau_xuat_kho_rw" on public.yeu_cau_xuat_kho;
create policy "yeu_cau_xuat_kho_rw" on public.yeu_cau_xuat_kho for all using (true) with check (true);

-- 7. Bảng THÔNG BÁO (Thông báo nội bộ, Web Push & Nhật ký gửi Email tự động)
create table if not exists public.thong_bao (
  id text primary key,
  tieu_de text not null,
  noi_dung text not null,
  loai text not null default 'info',
  vai_tro_nhan jsonb not null default '[]'::jsonb,
  nguoi_nhan_ids jsonb not null default '[]'::jsonb,
  du_an_id text,
  target_tab text,
  target_entity_id text,
  target_sub_tab text,
  da_doc boolean not null default false,
  trang_thai_email text not null default 'FALLBACK_LOGGED',
  email_nguoi_nhan jsonb not null default '[]'::jsonb,
  ngay_tao text not null,
  updated_at timestamptz not null default now()
);

alter table public.thong_bao add column if not exists target_tab text;
alter table public.thong_bao add column if not exists target_entity_id text;
alter table public.thong_bao add column if not exists target_sub_tab text;

create index if not exists idx_thong_bao_du_an on public.thong_bao (du_an_id);

alter table public.thong_bao enable row level security;
drop policy if exists "thong_bao_rw" on public.thong_bao;
create policy "thong_bao_rw" on public.thong_bao for all using (true) with check (true);

-- 8. Bảng DANH BẠ ĐỐI TÁC TẬP TRUNG (Nhà thầu phụ, Nhà cung cấp vật tư, Tổ thợ / Nhân công)
create table if not exists public.danh_ba_doi_tac (
  id text primary key,
  nhom_doi_tac text not null default 'SUBCONTRACTOR',
  ma_doi_tac text not null default '',
  ten_doi_tac text not null,
  chuyen_mon text not null default '',
  ma_so_thue text not null default '',
  nguoi_dai_dien text not null default '',
  chuc_vu_dai_dien text not null default '',
  nguoi_lien_he text not null default '',
  so_dien_thoai text not null default '',
  email text not null default '',
  dia_chi text not null default '',
  ngay_sinh text not null default '',
  so_cccd text not null default '',
  ngay_cap_cccd text not null default '',
  noi_cap_cccd text not null default '',
  anh_cccd_truoc text not null default '',
  anh_cccd_sau text not null default '',
  so_tai_khoan text not null default '',
  chu_tai_khoan text not null default '',
  ten_ngan_hang text not null default '',
  ghi_chu text not null default '',
  truong_da_sua jsonb not null default '{}'::jsonb,
  du_an_nguon jsonb not null default '[]'::jsonb,
  tu_dong_dong_bo boolean not null default false,
  nguoi_tao_id text not null default 'SYSTEM',
  nguoi_tao_ten text not null default 'Hệ thống',
  ngay_tao text not null,
  nguoi_cap_nhat_ten text,
  updated_at timestamptz not null default now()
);

create index if not exists idx_danh_ba_nhom on public.danh_ba_doi_tac (nhom_doi_tac);

alter table public.danh_ba_doi_tac enable row level security;
drop policy if exists "danh_ba_doi_tac_rw" on public.danh_ba_doi_tac;
create policy "danh_ba_doi_tac_rw" on public.danh_ba_doi_tac for all using (true) with check (true);

-- Kích hoạt Supabase Realtime trên tất cả 8 bảng
alter publication supabase_realtime add table public.nhan_su;
alter publication supabase_realtime add table public.du_an;
alter publication supabase_realtime add table public.chi_phi;
alter publication supabase_realtime add table public.nghiem_thu;
alter publication supabase_realtime add table public.kho_vat_tu;
alter publication supabase_realtime add table public.yeu_cau_xuat_kho;
alter publication supabase_realtime add table public.thong_bao;
alter publication supabase_realtime add table public.danh_ba_doi_tac;

-- =============================================================================
-- SUPABASE STORAGE BUCKET: nikkoh_files (Public Read & Workspace Upload)
-- =============================================================================
insert into storage.buckets (id, name, public)
values ('nikkoh_files', 'nikkoh_files', true)
on conflict (id) do update set public = true;

drop policy if exists "nikkoh_files_public_read" on storage.objects;
create policy "nikkoh_files_public_read"
  on storage.objects for select
  using (bucket_id = 'nikkoh_files');

drop policy if exists "nikkoh_files_insert" on storage.objects;
create policy "nikkoh_files_insert"
  on storage.objects for insert
  with check (bucket_id = 'nikkoh_files');

drop policy if exists "nikkoh_files_update" on storage.objects;
create policy "nikkoh_files_update"
  on storage.objects for update
  using (bucket_id = 'nikkoh_files');
