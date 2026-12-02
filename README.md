# Scribe

Ghi âm, cắt file audio/video và chép lời tiếng Việt, chạy tại <https://scribe.hoandat.com>. Một app trong hệ sinh thái hoandat (cùng Chat, Localman…), đăng nhập qua IdP `auth-next` (`auth.hoandat.com`).

Các ứng dụng dùng chung một backend:

| App | Vị trí | Ghi chú |
|-----|--------|---------|
| Web | `web/` | React + Vite, cài được lên màn hình chính như app |
| iPhone | `web/ios/` | Capacitor bọc bản build của `web/` + plugin Swift để ghi khi khoá màn hình — [docs/ios-app.md](./docs/ios-app.md) |
| Android | `web/android/` | Capacitor, cùng bản build `web/` + plugin Kotlin giữ đúng contract JS của iOS; trạng thái phát hành ở [docs/android-app.md](./docs/android-app.md) |
| Backend | `server/scribe-be/` + `crates/core-split/` | Rust/axum, một binary tĩnh, MongoDB; workspace ở [`Cargo.toml`](./Cargo.toml) |

## Quyết định và ràng buộc

- **Đơn tenant.** Scribe chỉ phục vụ `hoandat.com`. Đa tenant theo domain đã chạy rồi bị bỏ ([ADR 0001](./docs/decisions/0001-tenants-by-domain.md), superseded); dữ liệu vẫn mang `tenantId: "primary"` và giữ shape `GET /api/idp` vì app di động đã phát hành đọc nó.
- **AI chỉ chạy bằng key riêng của người dùng.** Chủ dự án chốt 02/11/2026: Scribe không trả tiền AI thay người dùng, server không có key AI nào. Chép lời (cả phiên iPhone), chép trực tiếp, biên bản, hỏi đáp (cả `scribe_ask` của MCP) và dịch chỉ chạy bằng key người dùng thêm ở "Key riêng"; chưa có key thì API trả 403 `NO_USER_KEY`. Không có phút hay hạn mức AI. Lưu trữ mặc định mỗi tài khoản 200 MB, tệp ≤ 200 MB, giữ 7 ngày; quản trị nâng riêng cho tài khoản quản trị lên 2 GB bằng `scribe-be admin set-storage` (`server/scribe-be/src/models/storage.rs`). Quy tắc ở đầu `server/scribe-be/src/user_keys/mod.rs`.
- **Backend đọc cấu hình lúc build** (`option_env!`), không phải lúc chạy: đổi biến là phải build lại. Chi tiết ở mục "Ràng buộc then chốt" của [docs/deploy-web-production.md](./docs/deploy-web-production.md).
- **Hai môi trường: dev local và prod.** Không có staging, không dựng môi trường xem trước; deploy prod làm tay.
- **Env nằm ngoài repo.** [`scripts/env-dir.sh`](./scripts/env-dir.sh) in ra thư mục chứa env (dùng chung giữa các máy của chủ dự án); mẫu biến web ở [`web/.env.example`](./web/.env.example).
- **Brand ở một file.** Tên, màu, icon, bundle id, URL scheme và mẫu host chỉ khai trong [`web/brand.config.json`](./web/brand.config.json), kiểm theo schema của gói dùng chung `@achoo254/brand` (repo `shared-next`; mã thương hiệu chỉ sửa ở đó rồi nâng tag). Asset sinh bằng `pnpm run brand:gen` trong `web/`; `pnpm run lint` chặn tên sản phẩm viết cứng và mã màu ngoài file token của gói `@achoo254/app-shell` (khung trang chưa đăng nhập dùng chung của các app hoandat.com). Icon app iPhone (AppIcon, vẽ bằng AI như icon brand) và tên trong `Info.plist` không sinh từ brand: AppIcon thay tay khi đổi icon ([docs/ios-app.md](./docs/ios-app.md)).

## MCP cho công cụ AI

Thêm `https://scribe.hoandat.com/mcp` vào công cụ AI (Claude Code: `claude mcp add --transport http scribe https://scribe.hoandat.com/mcp`) làm MCP server rồi duyệt quyền `scribe:read` ở trang consent của IdP. Tool **chỉ đọc**, với đúng quyền của tài khoản trong app: liệt kê bản ghi và tệp, đọc bản chép lời, biên bản, bản dịch, người nói, dấu mốc, xuất txt/srt/vtt/md/docx, tìm kiếm, xem dung lượng và key riêng đang dùng. `scribe_ask` (hỏi đáp) chạy bằng key riêng của tài khoản như hỏi trong app; chưa có key thì trả lỗi `NO_USER_KEY`. Không có tool tải lên, chép lời, sửa hay xoá. Quyết định: [ADR 0002](docs/decisions/0002-mcp-endpoint.md); mã ở [`server/scribe-be/src/mcp/`](server/scribe-be/src/mcp/).

## Chạy và kiểm tra

- Dev local (nạp env, chạy backend rồi web): mục "Chạy dev local" của [docs/deploy-web-production.md](./docs/deploy-web-production.md).
- Lệnh web: `scripts` trong [`web/package.json`](./web/package.json). Lệnh backend: `cargo clippy` và `cargo test` trên workspace.
- CI ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) chạy bộ kiểm của web, Rust (gồm test trên Mongo thật, `--skip live_` bỏ các test gọi API trả tiền) và Android. Trước khi deploy web chạy `pnpm run lint`, `pnpm run typecheck`, `pnpm test` và `pnpm run build` trong `web/`.
- **Chỉ unit test, không e2e.** Bỏ Playwright e2e 02/11/2026 cho nhanh: hành vi được khoá bằng unit test cạnh code (`web/src/**/*.test.ts(x)`, Vitest) và test Rust. Playwright chỉ còn dùng làm trình duyệt vẽ icon trong `pnpm run brand:gen`.
- AAB Android cho Play do [`.github/workflows/android-release.yml`](./.github/workflows/android-release.yml) ký.

## Tài liệu

- [docs/codebase-summary.md](./docs/codebase-summary.md) — kiến trúc, module backend/frontend, API, MongoDB, storage
- [docs/deploy-web-production.md](./docs/deploy-web-production.md) — chạy dev, build và deploy prod
- [docs/ios-app.md](./docs/ios-app.md) — app iPhone, cài lên máy và phát hành
- [docs/android-app.md](./docs/android-app.md) — app Android
- [docs/app-store/](./docs/app-store/) — metadata và ảnh cho store
- [docs/project-roadmap.md](./docs/project-roadmap.md) — lộ trình và backlog (bản ghi theo thời gian)
- [docs/decisions/](./docs/decisions/) — quyết định kiến trúc
