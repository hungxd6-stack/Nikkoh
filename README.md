<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Nikkoh ERP

Hệ thống quản lý thi công và nội thất Nikkoh. Thông báo việc trong app có thể đẩy thêm lên Zalo cá nhân hoặc nhóm Zalo để tài khoản mở link và vào xử lý hồ sơ.

## Run Locally

**Prerequisites:** Node.js

1. Install dependencies:
   `npm install`
2. Optional: set `GEMINI_API_KEY` in `.env.local` if you use the AI features.
3. Run the app:
   `npm run dev`

Without Supabase, the app starts from seed accounts. The director login is `admin@nikkoh.vn`.

## Thông báo Zalo

Zalo không cho phần mềm tự gửi từ một tài khoản cá nhân sang tài khoản khác. Nikkoh gửi qua Official Account của công ty:

- Zalo cá nhân: OA gửi tin tới `zalo user id` của nhân sự, hoặc gửi mẫu tin ZBS theo số điện thoại khi đã có `template id`.
- Nhóm Zalo: OA gửi vào nhóm do OA quản lý, theo `group id`.

Khi chưa có access token, thông báo trong app vẫn được lưu. Màn hình Thông báo Zalo soạn sẵn nội dung và link xử lý, nhưng chưa gửi ra Zalo.

Giám đốc mở menu tài khoản, chọn **Thông báo Zalo**, rồi dán:

- OA access token, refresh token, app id, app secret
- Group id của nhóm nhận việc
- Template id nếu muốn gửi theo số điện thoại

Mỗi tài khoản lưu Zalo user id của mình và có thể tắt nhận việc qua Zalo. Có thể đặt sẵn trên máy chủ:

- `ZALO_OA_ACCESS_TOKEN`
- `ZALO_OA_REFRESH_TOKEN`
- `ZALO_APP_ID`
- `ZALO_APP_SECRET`
- `ZALO_GROUP_ID`
- `ZALO_TEMPLATE_ID`
- `ZALO_APP_ORIGIN`
- `ZALO_NOTIFY_PERSONAL`
- `ZALO_NOTIFY_GROUP`

Nếu chạy local và chưa đặt biến môi trường, cấu hình lưu tạm trong `.zalo-runtime.json`. File này không đưa lên git.

Link trong tin Zalo mở đúng thông báo, dự án và tab cần xử lý.
