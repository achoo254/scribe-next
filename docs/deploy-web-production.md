# Deploy Guide — Scribe Web (prod .65)

Hướng dẫn build + deploy **Scribe** (web + backend dùng chung với app iPhone) (BE axum musl + FE React) lên box prod `.65`. **Deploy bình thường = gọi workflow `deploy`** (`tools/deploy-prod.sh` của workspace) khi xong việc, và mỗi tối 22:20 nó tự chạy nếu `main` đi trước lần deploy gần nhất; push chỉ chạy CI. Workflow không chờ CI mà build ngay, đẩy và kích hoạt bản mới (§Deploy); script local `deploy/deploy.sh` chỉ dùng khi CI hỏng. Chuẩn chung của mọi repo: `docs/deploy-standard.md` ở workspace hoandat-app. Mục đích: AI Agent / dev có full context deploy mà không cần dò lại hạ tầng.

## Tên trên prod

Prod chạy đúng theo hai file mẫu trong `deploy/` (`scribe-be.service`, `nginx-scribe.conf`):

| Biến trong `.env.production` | Giá trị trên prod |
|---|---|
| `DEPLOY_DOMAIN` | `scribe.hoandat.com` (Cloudflare → nginx) |
| `DEPLOY_SERVICE` | `scribe-be` — systemd unit, cũng là tên file binary trong `DEPLOY_APP_DIR` |
| `DEPLOY_USER` | `scribe` — user hệ thống chạy BE |
| `DEPLOY_APP_DIR` | `/opt/scribe-be` (binary, `scribe-be.prev`, `data/`, `ci-incoming/`, các tệp bí mật — xem §Tệp bí mật trên server) |
| `DEPLOY_WEB_ROOT` | `/var/www/scribe/dist` |
| `DEPLOY_NGINX_CONF` | `/etc/nginx/conf.d/scribe.conf` |

Database: `scribe` trên mongod chung `27017`, user Mongo riêng `scribe` (chỉ `readWrite` + `dbAdmin` trên db `scribe`). mongod dùng chung cho team theo chủ đích: cổng `27017` mở ra ngoài và mật khẩu chia sẻ là **cố ý**, KHÔNG firewall về localhost, KHÔNG rotate (team cần kết nối trực tiếp). `.env.production` chứa các biến `DEPLOY_*` trên cùng biến build của BE (xem bên dưới). Các lệnh dưới đây giả định đã nạp: `set -a; . "$(scripts/env-dir.sh)/.env.production"; set +a`.

> **Env nằm trên iCloud, không trong repo** (quy tắc bắt buộc, từ 23/10/2026). Env của Scribe nằm trên iCloud (`…/ENV production/one-scribe/`: `.env.production`, `.env.development`, `web/.env`), không bao giờ để trong repo; máy Mac và máy Windows đọc chung bản đó. `scripts/env-dir.sh` in ra thư mục này (đặt `SCRIBE_ENV_DIR` nếu để chỗ khác); Vite tìm cùng chỗ (`web/vite.config.ts`). Trên Mac, tệp iCloud bị dọn khỏi đĩa thì đọc qua SSH báo `Resource deadlock avoided`: chạy `brctl download <tệp>` rồi đọc lại.

## Môi trường

Scribe web có đúng **hai** môi trường (chốt 2026-10-15; khái niệm staging đã bỏ):

| Môi trường | Ở đâu | Dùng để |
|---|---|---|
| **Dev local** | Máy dev: BE `127.0.0.1:8787` + `cd web && pnpm run dev` (`:5173`, proxy `/api` → BE) | Phát triển và kiểm chứng trước khi đẩy prod |
| **Prod** | Box `.65`, `https://scribe.hoandat.com` | Người dùng thật — mọi deploy hay đổi cấu hình ở đây là thay đổi prod |

Không dựng thêm môi trường xem trước (tunnel, preview) trên `.65`.

### Chạy dev local

- **Mongo dev:** database dev trên mongod lab **176** (cần VPN lab; địa chỉ trong skill `inet-lab-ops`), user dev chỉ có `readWrite` trên đúng database đó. 176 là máy khác với prod nên không đụng dữ liệu thật. Tạo ngày 2026-10-15; đã kiểm cách ly: user này không thấy database nào khác.
- **Biến BE dev** nằm trong `.env.development` ở thư mục env trên iCloud (`scripts/env-dir.sh`): `MONGO_URI`, `PORT`, `DB_NAME`, `SESSION_KEY_PATH`, `DATA_DIR`, `PUBLIC_URL`, `OIDC_ISSUER`, `OIDC_WEB_CLIENT_ID`, `OIDC_WEB_CLIENT_SECRET_PATH`, `USER_KEYS_SECRET_PATH` (AI chỉ chạy bằng key riêng: thử chép lời, biên bản… trên dev thì thêm key của mình ở "Key riêng") (các đường dẫn tệp trỏ vào thư mục dev trong home, vì thư mục prod không ghi được trên macOS). BE đọc biến **lúc build** (`option_env!`), nên nạp env rồi mới build/chạy:

  ```bash
  set -a; . "$(scripts/env-dir.sh)/.env.development"; set +a
  cargo run -p scribe-be             # → 127.0.0.1:8787, kiểm: curl 127.0.0.1:8787/api/health
  cd web && pnpm run dev              # → http://localhost:5173
  ```
- **Đăng nhập ở dev:** qua auth-next với client confidential riêng `scribe-web-dev` (IdP bật bằng `SCRIBE_WEB_DEV_URL` + `SCRIBE_WEB_DEV_CLIENT_SECRET` trong `.env` của auth-next). Redirect loopback phải khớp **đúng cổng**, nên `PUBLIC_URL` trong `.env.development` phải bằng origin đã khai ở IdP. Secret dev nằm trong tệp `OIDC_WEB_CLIENT_SECRET_PATH` trên máy dev (600).

## Server

| Server | IP | SSH port | Vai trò | Ghi chú |
|---|---|---|---|---|
| **Prod single-box `.65`** | `<SERVER_65_IP>` | `<SSH_PORT>` | BE axum `:8787` + FE static + MongoDB **co-located** | Box SHARED (~15 vhost + MongoDB, chỉ ~3Gi RAM free). |

**Credentials SSH (.65):** trong tệp credential lab (biến môi trường `ALL_IN_ONE_STAGING_DEV`), entry `name = "SSH_SERVER_STAGING"`, trường `private_key` (PEM inline). Cách dùng: ghi ra file tạm + `chmod 600` → `ssh -i <tmp.pem> -p <SSH_PORT> <user>@<SERVER_65_IP>`:

```bash
KEY=$(mktemp); chmod 600 "$KEY"
jq -r '.servers[]|select(.name=="SSH_SERVER_STAGING")|.private_key' "$ALL_IN_ONE_STAGING_DEV" > "$KEY"
```

## Deploy topology

```
Cloudflare (DNS proxied, SSL "Full")
        │  scribe.hoandat.com (HTTPS tới origin)
        ▼
   nginx :443 ssl  (/etc/nginx/conf.d/scribe.conf — SHARED, chỉ thêm server block của Scribe;
        │           chứng chỉ tự ký chung /etc/pki/nginx/server.{crt,key}; :80 → 301 https)
        ├─ /api/  → proxy 127.0.0.1:8787  (BE axum, systemd scribe-be)
        └─ /      → /var/www/scribe/dist  (FE React SPA, try_files → index.html)
                          │
   BE ─ /opt/scribe-be/scribe-be  (static musl, user scribe, chmod 700)
        ├─ tệp bí mật trong /opt/scribe-be (§Tệp bí mật trên server)
        └─ /opt/scribe-be/data/{userId}/   (upload/recording/output)
   MongoDB chung 27017 (database scribe)        IdP: https://auth.hoandat.com (auth-next, pm2 `hoandat-auth`, cùng máy)
```

| Thành phần | Path trên .65 | Nguồn (repo) |
|---|---|---|
| BE binary | `/opt/scribe-be/scribe-be` (bản trước: `scribe-be.prev`) | `cargo build --target x86_64-unknown-linux-musl` trong `deploy.yml`, hoặc `cargo zigbuild` trong `deploy/deploy.sh` (§Deploy) |
| systemd unit | `/etc/systemd/system/scribe-be.service` | `deploy/scribe-be.service` |
| Bước kích hoạt release | `/usr/local/sbin/scribe-activate-incoming` (user `scribe-deploy` chỉ sudo được lệnh này) | `deploy/activate-incoming.sh`, cài bằng `deploy/setup-deploy-user.sh` |
| nginx vhost | `/etc/nginx/conf.d/scribe.conf` | `deploy/nginx-scribe.conf` |
| nginx header bảo mật | `/etc/nginx/scribe/security-headers.inc` | `deploy/nginx-scribe-security-headers.inc` (§Header bảo mật) |
| nginx phần chung (`/api/`, `/mcp`, `/.well-known/oauth-protected-resource*`, web tĩnh, `/assets/`) | `/etc/nginx/scribe/locations.inc` | `deploy/nginx-scribe-locations.inc` |
| FE static | `/var/www/scribe/dist` (bản trước: `dist.prev`; `RELEASE` = mã release) | `web/` → `vite build` → `web/dist` |

### Tệp bí mật trên server

Tất cả trong `/opt/scribe-be`, chủ `scribe`, quyền 600, ghi bằng stdin (không qua argv), không bao giờ in. Đường dẫn là biến build; nội dung đọc lúc khởi động, nên đổi tệp xong phải restart. Binary và artifact build **không chứa bí mật nào** (repo public, artifact tải về được): biến build chỉ là đường dẫn, URL công khai, id và cờ.

| Tệp | Biến build | Ghi chú |
|---|---|---|
| `.mongo-uri` | `MONGO_URI_PATH` | URI Mongo prod (user `scribe`, db `scribe`), một dòng. BE dừng lúc khởi động nếu thiếu tệp, sai dạng hoặc quyền rộng hơn 600; bước kích hoạt từ chối deploy khi chưa có tệp. Tạo một lần (từ 12/11/2026), giá trị là `MONGO_URI` trong `.env.production`: `printf '%s\n' "$MONGO_URI" \| ssh … 'test -e /opt/scribe-be/.mongo-uri \|\| install -m 600 -o scribe -g scribe /dev/stdin /opt/scribe-be/.mongo-uri'`. Đổi mật khẩu Mongo thì ghi lại tệp rồi restart |
| `.session-key` | `SESSION_KEY_PATH` | BE tự sinh nếu chưa có; khoá mã hoá refresh token IdP của thiết bị |
| `.oidc-web-secret` | `OIDC_WEB_CLIENT_SECRET_PATH` | Secret của client `scribe-web`; phía IdP là `SCRIBE_WEB_CLIENT_SECRET` trong `/var/www/hoandat-auth/.env` — đổi thì đổi cả hai |
| `.user-keys-secret` | `USER_KEYS_SECRET_PATH` | 32 byte ngẫu nhiên mã hoá "Key riêng" (key API người dùng tự nhập), §Key riêng. Thiếu tệp hoặc quyền khác 600 ⟹ tính năng tắt, giao diện báo |
| `.notify-bot-token` | `NOTIFY_BOT_TOKEN_PATH` | Token bot `@bot_scribe_bot`: báo động, liên kết chat và gửi biên bản (§Deploy) |

## ⚠️ Ràng buộc then chốt — cấu hình bake **compile-time**

`server/scribe-be/src/config.rs` đọc config bằng **`option_env!`** (compile-time, KHÔNG phải runtime) + `build.rs` bake vào binary. Hệ quả:

- **Binary KHÔNG đọc env lúc chạy** → KHÔNG dùng systemd `EnvironmentFile`.
- **Danh sách biến là `server/scribe-be/build.rs`** (biến nào không có ở đó thì không vào binary); mặc định và ý nghĩa ở `server/scribe-be/src/config.rs`.
- **Bắt buộc lúc build:** `DB_NAME`, `PUBLIC_URL`, `SESSION_KEY_PATH`, `DATA_DIR`, `OIDC_WEB_CLIENT_SECRET_PATH`. Thiếu biến nào thì binary **dừng ngay khi khởi động** và log tên biến thiếu (để không bao giờ chạy với database hay thư mục sai).
- **URI Mongo:** prod đặt `MONGO_URI_PATH` (tệp đọc lúc khởi động). `MONGO_URI` (nhúng cả URI vào binary) chỉ còn cho dev; `build.rs` dừng build khi đặt cả hai, không đặt cái nào thì dùng `mongodb://127.0.0.1:27017`. `.env.production` vẫn giữ `MONGO_URI` cho script mongosh của skill `scribe-ops-prod`; `deploy/deploy.sh` bỏ nó trước khi build.
- **Tuỳ chọn:** `PORT` (`8787`), `ALLOWED_DOMAINS`, `ALLOWED_EMAILS`, các biến OIDC, `TRANSCRIBE_CONCURRENCY`, `USER_KEYS_SECRET_PATH`, các biến báo động và liên kết chat (bảng dưới).

> Đổi bất kỳ biến nào = **build lại binary** rồi redeploy; sửa env trên server vô tác dụng.

### Biến build của BE

| Biến | Giá trị / nguồn |
|---|---|
| `MONGO_URI_PATH` | `/opt/scribe-be/.mongo-uri` (§Tệp bí mật trên server). Dev có thể đặt `MONGO_URI` thay (nhúng lúc build), không cả hai |
| `PORT` | `8787` (khớp systemd + nginx proxy) |
| `DB_NAME` | `scribe` |
| `PUBLIC_URL` | `https://scribe.hoandat.com` — origin trình duyệt thấy: dựng redirect OIDC `/api/auth/callback`; `https://` thì cookie là `__Host-scribe` + `Secure` |
| `SESSION_KEY_PATH`, `DATA_DIR` | `/opt/scribe-be/.session-key`, `/opt/scribe-be/data` |
| `OIDC_WEB_CLIENT_SECRET_PATH` | `/opt/scribe-be/.oidc-web-secret` |
| `OIDC_ISSUER`, `OIDC_WEB_CLIENT_ID`, `OIDC_MOBILE_CLIENT_ID`, `OIDC_MOBILE_REDIRECT_URI` | Prod dùng mặc định: `https://auth.hoandat.com`, `scribe-web`, `scribe-mobile`, `com.hoandat.scribe:/auth/callback` |
| `TRANSCRIBE_CONCURRENCY` | Số lượt chép lời chạy cùng lúc (mỗi lượt bằng key riêng của chủ bản ghi), mặc định `3`, trần `12` (gói ElevenLabs Starter cho 12 request đồng thời). `1` = chạy lần lượt như trước 27/10/2026. Mỗi lượt (một tệp hoặc cả phiên iPhone) chỉ chạy ở một vòng worker. Đo 27/10/2026: một lượt 53 phút audio dùng dưới 160 MB RAM của `scribe-be` |
| `UNVERIFIED_EMAIL_SUBS` | Tài khoản auth-next (`sub`, ví dụ `acc_…`, cách nhau dấu phẩy) được đăng nhập dù email chưa xác minh. Chỉ dùng cho tài khoản duyệt App Store (`app_review`, ADR 0010 của auth-next): theo `sub` vì email chưa xác minh thì ai cũng khai được. Rỗng = mọi email phải được Google/GitHub/Apple xác minh. Gỡ khi tắt đăng nhập duyệt |
| `NOTIFY_BOT_API`, `NOTIFY_BOT_TOKEN_PATH`, `NOTIFY_CHAT_ID` | Báo động qua bot (§Deploy) |
| `NOTIFY_BOT_RESOLVE` | Tuỳ chọn: một địa chỉ IP (không kèm cổng; cổng lấy từ `NOTIFY_BOT_API`) thay DNS cho host của `NOTIFY_BOT_API`. Prod đặt `127.0.0.1`: chat chạy cùng máy, Bot API (long-poll liên kết chat, gửi biên bản, báo động) đi thẳng nginx nội bộ thay vì vòng qua Cloudflare; TLS (SNI, chứng chỉ) và Host vẫn là `chat.hoandat.com`. Trống = phân giải DNS như thường. Sai dạng thì BE dừng lúc khởi động. Kiểm: `ss -tnp \| grep scribe-be` thấy kết nối tới `127.0.0.1:443` |
| `USER_KEYS_SECRET_PATH` | `/opt/scribe-be/.user-keys-secret` (§Key riêng). Không đặt = tính năng Key riêng tắt |
| `CHAT_LINK_POLL` | `1`/`true` = chạy task long-poll của bot để liên kết chat. **Chỉ bật trên prod**, không bao giờ ở dev (§Deploy) |
| `CHAT_BOT_USERNAME` | Tên bot trong deep link; prod để trống, BE hỏi `/bot/v1/me` |
| `IDP_DISPLAY_NAME` | Tên tài khoản đăng nhập trả ở `GET /api/idp`; giao diện ghép vào câu chữ ("Đăng nhập bằng …", "Tài khoản …", trang pháp lý; từ điển ở `web/src/i18n/messages/vi/`). Mặc định `hoandat.com` (tên thương hiệu của IdP auth-next, từ 26/10/2026; trước đó `Auth Next`); prod đặt `IDP_DISPLAY_NAME=hoandat.com` cho tường minh. Web dùng domain tenant chính trong `web/brand.config.json` làm tên mặc định tới khi BE trả lời. Không còn hỏi API nội bộ của IdP |

- `ALLOWED_DOMAINS` / `ALLOWED_EMAILS`: **KHÔNG set** → fallback rỗng = mở cho mọi tài khoản auth-next có email đã xác minh (quyết định hiện tại). Muốn siết → thêm `ALLOWED_DOMAINS=<domain>` rồi build lại.
- Mốc gửi nguyên bản ghi cho hỏi đáp **không phải biến build**: hằng `FULL_CONTEXT_CHARS` (`server/scribe-be/src/search/ask.rs`), dưới 120.000 ký tự; dài hơn thì chỉ gửi các câu liên quan.
- **Không có key AI của server (chủ dự án chốt 02/11/2026).** Mọi việc AI chạy bằng key riêng của người dùng. Lưu trữ mặc định 200 MB, tệp ≤ 200 MB, giữ 7 ngày; tài khoản quản trị 2 GB (`server/scribe-be/src/models/storage.rs`). Các biến đã bỏ: `OPENAI_KEY_PATH`, `ELEVENLABS_KEY_PATH`, `GEMINI_KEY_PATH`, `ANTHROPIC_KEY_PATH`, `TRANSCRIBE_PROVIDER`, `REALTIME_PROVIDER`, `LLM_PROVIDER`, `LLM_MODEL`, `SUMMARY_MODEL`, `ELEVENLABS_MONTHLY_HOURS`, `ELEVENLABS_RESET_DAY`, `TRANSCRIBE_EMAILS`, `TRANSCRIBE_OPEN`, `REALTIME_EMAILS`, `TRANSCRIBE_FREE_MINUTES`, `TRANSCRIBE_PLUS_MINUTES`, `TRANSCRIBE_FREE_POOL_USD`, `TRANSCRIBE_MONTHLY_CAP_USD`, `TRANSCRIBE_FREE_DAILY_MINUTES`, `TRANSCRIBE_FREE_DELAY_HOURS`, `SUMMARY_FREE_DAILY`, `SUMMARY_PAID_DAILY`, `SUMMARY_FREE_MONTHLY_MINUTES`, `SUMMARY_PAID_MONTHLY_MINUTES`, `ASK_FREE_DAILY`, `ASK_PAID_DAILY`, `TRANSLATE_FREE_DAILY`, `TRANSLATE_PAID_DAILY`. Còn đặt trong env lúc build thì bị bỏ qua (không lỗi). Tệp key cũ trên server (`.openai-key`, `.elevenlabs-key`, `.gemini-key`, `.anthropic-key`) không còn được đọc.

### Đăng nhập auth-next

Hai client trên IdP `https://auth.hoandat.com` (tenant duy nhất; đa tenant theo domain đã bỏ, [ADR 0001](./decisions/0001-tenants-by-domain.md) superseded):

- **Web — `scribe-web` (confidential):** BE là BFF, chạy Code + PKCE phía server (`/api/auth/login` → IdP → `/api/auth/callback`), không token IdP nào tới JavaScript. Secret ở `OIDC_WEB_CLIENT_SECRET_PATH` trên server và `SCRIBE_WEB_CLIENT_SECRET` trong `/var/www/hoandat-auth/.env`. IdP gọi back-channel logout tới `/api/auth/backchannel-logout`.
- **iPhone — `scribe-mobile` (public):** xem [ios-app.md](./ios-app.md); BE đổi code ở `/api/auth/native/exchange`, làm mới ở `/api/auth/native/refresh`.
- **Hồ sơ lấy từ `userinfo`:** với code flow, ID token của auth-next chỉ có `sub`; email, `email_verified`, tên lấy từ userinfo endpoint và `sub` của userinfo phải khớp ID token (`server/scribe-be/src/oidc.rs`). Email chưa xác minh thì từ chối.
- **User cũ thời Firebase** được ghép theo email đã xác minh ở lần đăng nhập IdP đầu tiên (gắn `idpSub` vào user có `firebaseUid`), sau đó khoá theo `idpSub` (`server/scribe-be/src/models/user.rs`).
- **Xoá tài khoản** (auth-next ADR 0018): tài khoản chỉ xoá ở `auth.hoandat.com/account`; IdP gửi SET tới `POST https://scribe.hoandat.com/api/idp/account-deleted` (`aud` phải đúng bằng `PUBLIC_URL` + `/api/idp/account-deleted`, nên `PUBLIC_URL` nhúng lúc build phải là `https://scribe.hoandat.com`) và Scribe xoá mọi dữ liệu của tài khoản (`server/scribe-be/src/account.rs`). Bật: thêm URL đó vào `ACCOUNT_DELETED_URLS` trong `.env` của IdP. nginx đã chuyển mọi `/api/` nên không đổi.
- **Phiên** lưu trong Mongo, thu hồi được (`sessions`, `devices`, `auth_states`, `logout_jtis` — `server/scribe-be/src/models/session.rs`); cookie `__Host-scribe` trên https.

### MCP cho công cụ AI

Endpoint `https://scribe.hoandat.com/mcp` (chỉ đọc, [ADR 0002](./decisions/0002-mcp-endpoint.md)) nhận access token của IdP, không phiên:

- **Không có biến build mới.** Resource là `PUBLIC_URL` + `/mcp`, IdP là `OIDC_ISSUER`; token được xác minh offline bằng JWKS mà BE đã tải cho đăng nhập.
- **Thứ tự deploy:** auth-next phải có resource `https://scribe.hoandat.com/mcp` và scope `scribe:read` trước (auth-next `src/oidc/resources.ts`); deploy Scribe trước thì client MCP nhận `invalid_target` ở IdP.
- **nginx:** `deploy/nginx-scribe-locations.inc` có hai location mới, `= /mcp` và `^~ /.well-known/oauth-protected-resource`, cùng proxy tới `127.0.0.1:8787`. Chép file vào `/etc/nginx/scribe/locations.inc`, `nginx -t`, `systemctl reload nginx`. Thiếu location thứ hai thì metadata rơi vào SPA fallback (trả `index.html`) và client MCP không tìm được IdP.
- **Kiểm sau deploy:**

```bash
curl -s https://scribe.hoandat.com/.well-known/oauth-protected-resource/mcp   # JSON: resource .../mcp, authorization_servers [https://auth.hoandat.com], scopes_supported [scribe:read]
curl -si -X POST https://scribe.hoandat.com/mcp -d '{}' | grep -i '^www-authenticate'   # 401, Bearer ... resource_metadata="https://scribe.hoandat.com/.well-known/oauth-protected-resource/mcp"
curl -si https://scribe.hoandat.com/mcp | head -1   # 405 (không có luồng SSE)
claude mcp add --transport http scribe https://scribe.hoandat.com/mcp   # rồi /mcp trong Claude Code: đăng nhập IdP, duyệt scribe:read, gọi scribe_list_transcripts
```

### FE build env

FE đọc **lúc build** từ `web/.env` trong thư mục env trên iCloud (mẫu ở `web/.env.example`): chỉ `VITE_NATIVE_API_ORIGIN=https://scribe.hoandat.com` (origin backend mà app iPhone gọi, `web/src/lib/api.ts`; trang web dùng cùng origin nên không cần). `pnpm run ios:device` cũng nhúng giá trị này vào Info.plist của app. Thiếu biến thì `vite build` dừng và báo tên biến (`web/vite.config.ts`).

Tuỳ chọn: `VITE_SUPPORT_EMAIL` — email hỗ trợ ở mục "Liên hệ" của `/privacy` và `/terms` (App Store cần một cách liên hệ thật); bỏ trống thì trang ghi "người vận hành Scribe qua tài khoản hoandat.com". Có giá trị mà không phải email thì build dừng.

Tuỳ chọn: `VITE_IDP_ORIGIN` — origin auth-next cho link "Tài khoản hoandat.com" và "Ứng dụng" ở account menu và footer; bỏ trống thì dùng `https://auth.hoandat.com` (`web/src/lib/idp.ts`). Có giá trị mà không phải origin http(s) thì build dừng (`web/vite.config.ts`).

## CI và repo

- **Repo duy nhất là GitHub** (`origin` = `achoo254/scribe-next`, **public**: không ghi IP, cổng SSH hay user máy chủ vào repo). GitLab đã bỏ hoàn toàn ngày 2026-10-16.
- **CI** `.github/workflows/ci.yml` (tên workflow `CI`) chạy mỗi lần push `main` và mỗi pull request: job `web` (`pnpm install --frozen-lockfile`, `lint` gồm `check:brand` và `check:tokens`, `typecheck`, `test`, `vite build`), job `rust` (`cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, có ffmpeg cho test cắt file thật). CI build với `VITE_NATIVE_API_ORIGIN=https://scribe.hoandat.com` khai trong workflow.
- **Deploy** `.github/workflows/deploy.yml` chạy khi được gọi và mỗi tối 22:20, chỉ cho commit có `CI` xanh (§Deploy). Secret GitHub: `SCRIBE_BUILD_ENV` (cấp repo; nội dung dotenv gồm biến build của BE như `.env.production` bỏ `MONGO_URI` và `DEPLOY_*`, thêm `MONGO_URI_PATH`, cộng các biến `VITE_*` của `web/.env`; không có giá trị bí mật nào, đổi biến build thì cập nhật cả secret này: `gh secret set SCRIBE_BUILD_ENV < <tệp>`), `DEPLOY_HOST`, `DEPLOY_PORT`, `DEPLOY_SSH_KEY` (khoá ed25519 riêng của `scribe-deploy`), `DEPLOY_KNOWN_HOSTS`; environment `production`.

### SSH source-IP allowlist

`.65` chặn cổng SSH theo iptables chain **`CP_SSH_ACL`** (allowlist source IP). Máy deploy phải có IP nằm trong allowlist. Chain này là hardening ops có chủ đích — KHÔNG gỡ; chỉ thêm IP khi cần:

```bash
iptables -C CP_SSH_ACL -s <IP>/32 -j ACCEPT 2>/dev/null || \
  iptables -I CP_SSH_ACL 1 -s <IP>/32 -j ACCEPT
service iptables save   # → /etc/sysconfig/iptables
```

## Setup 1 lần trên `.65` (bootstrap — trước lần deploy đầu)

Deploy **giả định** đã có sẵn: user, systemd unit, nginx vhost, MongoDB, thư mục. Làm 1 lần (SSH vào .65, đã có các biến `DEPLOY_*` trong shell):

```bash
# 1) User + thư mục (session key + data ghi được; ProtectSystem=full chừa /opt)
useradd --system --home "$DEPLOY_APP_DIR" --shell /usr/sbin/nologin "$DEPLOY_USER" || true
mkdir -p "$DEPLOY_APP_DIR/data" "$DEPLOY_WEB_ROOT"
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$DEPLOY_APP_DIR"

# 2) systemd unit: từ mẫu deploy/scribe-be.service (thay tên/thư mục cho khớp DEPLOY_*)
#    → /etc/systemd/system/$DEPLOY_SERVICE.service
systemctl daemon-reload
systemctl enable "$DEPLOY_SERVICE"   # --now sẽ fail tới khi lần deploy đầu đưa binary lên

# 3) nginx vhost: deploy/nginx-scribe.conf → $DEPLOY_NGINX_CONF
#    (443 ssl với chứng chỉ chung /etc/pki/nginx/server.{crt,key}, zone Cloudflare SSL "Full"; 80 → 301)
nginx -t && systemctl reload nginx

# 4) MongoDB: mongod chung 27017 có auth → tạo user riêng chỉ có readWrite + dbAdmin trên $DB_NAME
#    (cần tài khoản quản trị mongo_admin_* của entry SSH_SERVER_STAGING, mật khẩu qua stdin),
#    rồi cập nhật MONGO_URI trong .env.production và ghi /opt/scribe-be/.mongo-uri (§Tệp bí mật trên server).

# 5) Tệp bí mật (§Tệp bí mật trên server): ghi bằng stdin, chown $DEPLOY_USER, chmod 600.
#    Client scribe-web phải có cùng secret trong /var/www/hoandat-auth/.env (SCRIBE_WEB_CLIENT_SECRET).

# 6) User deploy của CI: chép deploy/ lên server rồi (khoá công khai ed25519 mới qua stdin)
#      bash deploy/setup-deploy-user.sh < scribe-deploy.pub
#    → user scribe-deploy (khoá có tiền tố `restrict`: không forward cổng, không pty), chỉ ghi được
#    /opt/scribe-be/ci-incoming (750), sudoers đúng một lệnh /usr/local/sbin/scribe-activate-incoming
#    (cài từ deploy/activate-incoming.sh). Khoá riêng vào secret DEPLOY_SSH_KEY.
```

> Chỉ THÊM server block nginx cho Scribe — KHÔNG sửa 14 vhost khác trên box shared. `nginx -t` trước mọi reload.

## Deploy

**Deploy khi gọi (từ 25/11/2026):** push lên `main` chỉ chạy `ci`. Xong một việc thì chạy `tools/deploy-prod.sh` của workspace `hoandat-app` (hoặc `gh workflow run deploy.yml`); mỗi tối 22:20 workflow tự chạy nếu `main` đi trước lần deploy thành công gần nhất. Workflow lấy đầu `main` (không chờ `ci`) rồi build và kích hoạt. Không chạy script deploy từ máy khi CI còn chạy được.

`deploy.yml` có hai job:

1. **build** (không thấy khoá deploy): checkout đúng commit CI đã kiểm, nạp `SCRIBE_BUILD_ENV`, `cargo build --release --target x86_64-unknown-linux-musl -p scribe-be` (musl-tools trên ubuntu), `pnpm exec vite build`, `deploy/pack-release.sh` đóng gói `scribe-be` + `web/` vào `release/` (từ chối binary có URI Mongo kèm mật khẩu), upload artifact. Mã release `YYYYMMDD-HHMMSS-<sha 12 ký tự>` (UTC).
2. **deploy** (`environment: production`, `concurrency: deploy-prod`, không huỷ giữa chừng): `rsync` artifact vào `scribe-deploy@<server>:/opt/scribe-be/ci-incoming/<id>/`, chạy `sudo -n /usr/local/sbin/scribe-activate-incoming <id>`, rồi kiểm từ ngoài: `https://scribe.hoandat.com/` 200, `/api/health` `ok`, `/RELEASE` đúng mã release.

**Bước kích hoạt** (`deploy/activate-incoming.sh`, cài thành `/usr/local/sbin/scribe-activate-incoming`, chạy bằng root):

- kiểm mã release, giữ khoá `flock /run/scribe-activate.lock` (CI và đường dự phòng xếp hàng, chờ tối đa 10 phút);
- từ chối khi chưa có `/opt/scribe-be/.mongo-uri` (báo cách tạo);
- chuyển `ci-incoming/<id>` sang thư mục staging của root (`/var/lib/scribe-release/incoming`), từ chối link và file đặc biệt, đòi có `scribe-be` và `web/index.html`;
- đặt binary mới cạnh binary đang chạy (`scribe-be.new`, chủ `scribe`, 700) và chạy **`scribe-be.new admin busy`** bằng user `scribe`: bản mới phải khởi động được với cấu hình và Mongo của server. Còn phiên ghi đang sống, phiên tải lên hay lượt chép lời đang mở thì hỏi lại mỗi 15 giây, tối đa 10 phút; vẫn bận thì thoát 1, **bản đang chạy không bị đụng** (push lại hoặc chạy lại workflow sau);
- sao lưu binary (`/opt/scribe-be/scribe-be.prev`) và web root (`/var/www/scribe/dist.prev`), thay binary bằng `mv -f` (atomic), web: `assets/` mới chép trước **không** `--delete` (tab đang mở bản cũ vẫn tải được chunk cũ; tệp cũ trong `assets/` dọn ở lần sau khi cần), phần còn lại `--delete --exclude /assets/`, ghi mã release vào `RELEASE` của web root;
- `systemctl restart scribe-be`, đợi `http://127.0.0.1:8787/api/health` tối đa 30 giây; hỏng thì trả binary `.prev` và web root `.prev` về, restart, thoát 1.

nginx và systemd unit **không** đổi theo mỗi lần deploy: đổi chúng vẫn làm tay (§Setup, §Header bảo mật).

**`scribe-be admin busy`** (cùng binary, chạy bằng user của service): in JSON `busy`, `recordingSessions` (phiên ghi **đang sống** trong `recording_sessions`: vừa mở hoặc `.part` nhận chunk trong 2 phút qua, cùng định nghĩa với chặn xoá tài khoản, `recordings::count_live`), `uploadSessions` (`upload_sessions`), `transcriptsActive` (`transcripts` của tenant `primary` ở `queued`, `running` hoặc `held` thoáng qua lúc xếp một lượt nhiều tệp); thoát 0 khi tất cả bằng 0, 3 khi bận, khác (2) khi lỗi. Phiên ghi bỏ dở (đóng tab giữa chừng) còn doc tới khi retention dọn (sau một ngày, sweep mỗi giờ) nhưng **không chặn deploy** (từ 12/11/2026): sau 2 phút không có chunk thì không còn tính là đang ghi.

**Quay lại bản trước** (trên server, root): `install -o scribe -g scribe -m 700 /opt/scribe-be/scribe-be.prev /opt/scribe-be/scribe-be.new && mv -f /opt/scribe-be/scribe-be.new /opt/scribe-be/scribe-be && rsync -a --delete /var/www/scribe/dist.prev/ /var/www/scribe/dist/ && systemctl restart scribe-be`. Hoặc revert commit rồi push. Rollback code không đảo ngược dữ liệu.

> **AI chỉ chạy bằng key riêng của người dùng (chủ dự án chốt 02/11/2026).** Server không có key AI nào: chép lời (cả phiên iPhone), chép trực tiếp, biên bản, hỏi đáp (cả `scribe_ask` của MCP) và dịch chạy bằng key người dùng thêm ở "Key riêng"; chưa có key hợp lệ cho việc đó thì API trả 403 `NO_USER_KEY` (app iPhone/Android dừng chép trực tiếp với câu đó, bản ghi vẫn tiếp tục). Không còn phút, lượt ngày, quỹ free, trần tổng, sổ giờ ElevenLabs, cờ tạm ngưng hay allow-list email AI; dung lượng, cỡ tệp và rate limit vẫn áp. Lượt chép lời cũ thời key server còn dở lúc deploy dừng với câu bảo thêm key rồi chép lại. Tệp `.openai-key`, `.elevenlabs-key`, `.gemini-key`, `.anthropic-key` trên server không còn được đọc (gỡ được). Doc sổ cũ (`transcribe_usage` `u:`/`free:`/`all:`/`d:`/`el:`, `summary_usage`, `transcribe_marks`) để nguyên, không còn đọc hay ghi.
>
> **Restart BE khi đang chép lời:** lượt đang chạy được xếp lại và chạy từ đầu (audio gửi lại bị tính tiền lần nữa trên key của người dùng); lượt đã bị cắt ngang một lần thì dừng hẳn. Bước kích hoạt tự chờ hàng đợi rỗng (`admin busy`); restart tay ngoài deploy thì tự chạy `admin busy` trước.
>
> Chép lời bằng ElevenLabs: một tệp (bản ghi trình duyệt, tệp tải lên) = một request; **phiên iPhone = một request cho cả phiên**: ffmpeg ghép các đoạn theo thứ tự rồi chia câu về lại từng đoạn, nhãn người nói nhất quán cả phiên. Audio gửi đi là Opus mono 16 kHz 32 kbps (khoảng 14 MB mỗi giờ); tệp hay phiên hoàn toàn im lặng (đỉnh < −30 dB) không gửi. Đoạn tải lên muộn (sau khi phiên đã chép) làm lần bấm chép tiếp theo **chép lại cả phiên**. OpenAI (`gpt-transcribe`) và Gemini chép theo mảnh ≤45 giây.
>
> **Key riêng** (key API người dùng tự nhập: ElevenLabs, OpenAI, Gemini, Claude; từ 19/10/2026). Key lưu trong collection `user_keys`, mã hoá AES-256-GCM bằng bí mật 32 byte ở tệp `USER_KEYS_SECRET_PATH`. Tạo tệp **một lần**, trên server, bí mật không bao giờ rời máy, không in ra:
> `ssh -i "$KEY" -p <SSH_PORT> <user>@<SERVER_65_IP> 'test -e /opt/scribe-be/.user-keys-secret || head -c 32 /dev/urandom | install -m 600 -o scribe -g scribe /dev/stdin /opt/scribe-be/.user-keys-secret'`
> (đăng nhập root như các bước deploy — §Server; lệnh trong nháy đơn chạy hết trên server nên không phụ thuộc biến của máy mình hay sudo; `test -e` để không bao giờ ghi đè bí mật đang dùng; `scribe` là user của service; BE từ chối tệp không đúng 32 byte hoặc quyền rộng hơn 600). Thêm `USER_KEYS_SECRET_PATH=/opt/scribe-be/.user-keys-secret` vào `.env.production`, build và restart; journal có "Key riêng bật".
> **Sao lưu:** sao lưu tệp này riêng với bản sao lưu Mongo (không để chung một chỗ). Mất hoặc đổi tệp ⟹ mọi key đã lưu không giải mã được nữa (trạng thái "unreadable"), người dùng phải nhập lại; không có cách khôi phục. Đừng tạo lại tệp khi tệp cũ còn.
> Số giây chép bằng key riêng ở sổ `b:<userId>:<tháng>` (`transcribe_usage`) chỉ để người dùng xem; sổ chi tiết `transcribe_runs`, `summary_runs`/`ask_runs`/`translate_runs` có `byok` và token. Key lỗi lúc dùng (sai, thu hồi, hết credit) chỉ đánh dấu key đó (audit `user_key.failed`). Thiếu tệp bí mật ⟹ tính năng Key riêng tắt và **mọi việc AI bị từ chối**. Audit `user_key.save|delete|rejected|prefs` không có key.
>
> **Dung lượng** (`server/scribe-be/src/models/storage.rs`, không phải biến build): mặc định mỗi tài khoản tổng 200 MB, mỗi tệp tối đa 200 MB, tệp mới tự xoá sau 7 ngày. Tài khoản quản trị được nâng lên 2 GB (cả tổng lẫn mỗi tệp) bằng `admin set-storage` bên dưới; hạn giữ tệp vẫn 7 ngày. Hạn tệp ghi lúc tạo (`expiresAt`) và sweep chỉ xoá theo hạn đó. User đang vượt giới hạn giữ tệp, chỉ bị chặn ghi và tải mới (413, cả đoạn iPhone tải lên) tới khi xoá bớt. `DELETE /api/files` ("Xoá tất cả") xoá mọi bản ghi và tệp tải lên của user cùng bản chép lời, biên bản, dấu mốc và câu trong index.
> Lệnh quản trị (chạy trên `.65` bằng user của service, cấu hình nhúng trong binary): `sudo -u $DEPLOY_USER $DEPLOY_APP_DIR/$DEPLOY_SERVICE admin shorten-retention [--apply]`: tệp của mọi user có hạn dài hơn 7 ngày về `expiresAt = min(expiresAt, createdAt + 7 ngày)`. Không tự chạy; không `--apply` thì chỉ in số tệp, số user và số tệp sẽ bị sweep xoá ở vòng kế tiếp (tối đa một giờ); sao lưu trước khi `--apply` (audit `admin.shorten_retention`). Việc đang mở (bước kích hoạt dùng): `… admin busy` (§Deploy). Khoá tài khoản: `… admin block <email> [--reason <lý do>]` (chặn đăng nhập và mọi việc AI, xoá phiên; server đang chạy còn nhớ phiên tối đa 30 giây) / `… admin unblock <email>`. Nâng giới hạn lưu trữ một tài khoản: `… admin set-storage <email> 2GB` (cả tổng lẫn mỗi tệp, áp ngay ở request kế tiếp, audit `admin.set-storage`); `… admin set-storage <email> reset` về mặc định 200 MB.
>
> **Kênh báo qua bot chat.hoandat.com** (`@bot_scribe_bot`, nhắn vào chat riêng của chủ sản phẩm): biến build `NOTIFY_CHAT_ID` (chat id của chủ sản phẩm, lấy từ `GET /bot/v1/updates` sau khi bấm "Bắt đầu" với bot) + `NOTIFY_BOT_TOKEN_PATH` (`/opt/scribe-be/.notify-bot-token`, chủ `$DEPLOY_USER`, 600, ghi bằng stdin); `NOTIFY_BOT_API` mặc định `https://chat.hoandat.com/bot/v1`. Các báo động về quỹ, trần và key server đã bỏ cùng key server. Thử: `… admin notify-test`.
>
> **Biên bản (tóm tắt) và liên kết chat** (gói "Sau cuộc họp"): biên bản chỉ viết khi người dùng bấm "Tóm tắt", bằng model chữ của key riêng (nhà cung cấp và model người dùng chọn ở Key riêng). Mỗi người tối đa 6 lần bấm mỗi phút và một lượt mỗi phiên. `admin block` gỡ luôn liên kết chat của tài khoản.
>

> Liên kết chat dùng chung token bot ở `NOTIFY_BOT_TOKEN_PATH`, không thêm endpoint public: BE long-poll `GET {NOTIFY_BOT_API}/updates`. Mỗi bot chỉ có một poll, poll mới làm poll cũ nhận 409, mà dev và prod dùng chung token: **chỉ prod build với `CHAT_LINK_POLL=1`**; backend dev bật cờ này sẽ lấy mất `/start` và nút xác nhận của người dùng prod. Tắt cờ thì không tạo được liên kết mới (`POST /api/chat/link` trả 503 `CHAT_LINK_DISABLED`, web ẩn mục liên kết với người chưa liên kết); liên kết đã có vẫn gửi biên bản được.
>
> **Tìm kiếm và hỏi đáp** (gói "Kho bản ghi"): tìm kiếm không gọi model và không tính tiền. Hỏi đáp dùng model chữ của key riêng như biên bản (10 câu mỗi phút, một câu đang chạy mỗi người). Lần khởi động đầu tiên của bản có index tìm kiếm dựng index cho mọi phiên đã chép xong rồi ghi doc `search.backfill` vào `kv`; có doc đó thì không chạy lại. Phiên dựng lỗi do retention đối soát mỗi giờ dựng lại. Muốn dựng lại cả kho: xoá doc `search.backfill` rồi restart.
>
> **Dịch lời chép**: dịch cả phiên khi người dùng bấm "Dịch", bằng model chữ của key riêng. Một lượt gọi model theo từng lô 100 câu trong task nền (`translate_runs` ghi token). Bản dịch lưu ở collection `transcript_translations` (index unique `{userId, key, lang}` tạo lúc khởi động, lỗi thì dừng khởi động). Khởi động lại giữa lượt thì lượt đó báo "bị ngắt", người dùng bấm dịch tiếp.
>
> **Đơn tenant:** BE chỉ phục vụ tenant chính, không có migration gắn `tenantId` lúc khởi động. Dữ liệu giữ `tenantId: "primary"` và index `users.tenantId_idpSub_unique` (BE không tạo lại `idpSub_unique`); worker cắt và chép lời chỉ nhận lượt `tenantId: "primary"`. `GET /api/idp` giữ shape cũ vì app di động đã phát hành đọc nó.
>
> **Đổi dữ liệu chép lời (`transcripts`):** chạy `scripts/transcripts-audit.js` (chỉ đọc) trước, và `mongodump --db "$DB_NAME" --collection transcripts` vào thư mục sao lưu ngay trước deploy. Khôi phục khi dữ liệu hỏng: `mongorestore --drop --nsInclude "$DB_NAME.transcripts" <thư mục sao lưu>`.

### Đường dự phòng: `deploy/deploy.sh`

Chỉ khi GitHub Actions không deploy được. Chạy từ máy dev (macOS cần `brew install zig`, `rustup target add x86_64-unknown-linux-musl`, `cargo install cargo-zigbuild --locked`; SSH root qua `prod-ssh.sh` của skill `scribe-ops-prod`):

```bash
bash deploy/deploy.sh
```

Script từ chối khi worktree còn thay đổi, `HEAD` chưa nằm trên `origin/main`, hoặc commit chưa có lần `CI` xanh (máy dev không chạy full test). Rồi nạp `.env.production` bỏ `MONGO_URI` (đòi có `MONGO_URI_PATH`), `cargo zigbuild` musl, `pnpm run build` (đọc `web/.env` trên iCloud), đóng gói bằng `deploy/pack-release.sh`, đẩy lên `ci-incoming/<id>` bằng root, cài `deploy/activate-incoming.sh` của commit đó và chạy **cùng bước kích hoạt** như CI (chung khoá, chờ hết bận, tự quay lại khi health hỏng), cuối cùng kiểm `/RELEASE` từ ngoài.

> **Thay binary đang chạy:** dùng `mv` (atomic rename) — tránh `ETXTBSY` khi ghi đè executable đang chạy.

## Verify sau deploy

```bash
# Trên .65:
systemctl is-active "$DEPLOY_SERVICE"          # → active
journalctl -u "$DEPLOY_SERVICE" -n 30 --no-pager
curl -s http://127.0.0.1:8787/api/health       # → liveness OK

# Từ ngoài:
curl -sI "https://$DEPLOY_DOMAIN/"             # 200, FE index
curl -s  "https://$DEPLOY_DOMAIN/api/health"   # liveness
curl -s  "https://$DEPLOY_DOMAIN/RELEASE"      # mã release đang phục vụ (YYYYMMDD-HHMMSS-<sha12>)
```

- [ ] Service active, không restart-loop (`systemctl status` restart count).
- [ ] `/api/health` trả OK. Thiếu biến build bắt buộc → BE dừng ngay, journal ghi "thiếu biến build bắt buộc: …".
- [ ] FE load, đăng nhập qua auth-next được (`/api/auth/login` → 303 sang `auth.hoandat.com` với `client_id=scribe-web`; allowlist mở → mọi email đã xác minh).
- [ ] `/api/auth/native/config` trả client `scribe-mobile` (app iPhone đăng nhập được).
- [ ] Ghi/cắt file → upload + phát lại (Range) hoạt động.
- [ ] Index tìm kiếm: lần khởi động đầu của bản có index, journal có dòng `đã dựng index tìm kiếm cho dữ liệu cũ` kèm `sessions`, `sentences`, `failed`; `db.kv.findOne({_id: "search.backfill"})` có `doneAt`. Các lần khởi động sau không có dòng này (đã có cờ). `failed` lớn hơn 0 thì xem dòng `dựng index lỗi` cùng lúc; retention dựng lại các phiên đó ở lượt quét kế.

## Header bảo mật

nginx gắn bộ header bảo mật cho mọi response của Scribe (FE, `/assets/`, `/api/`, cả trang lỗi); BE Rust không tự đặt header nào. Nguồn duy nhất: `deploy/nginx-scribe-security-headers.inc`; `deploy/nginx-scribe.conf` include nó ở mức server (cho `/api/`), và `deploy/nginx-scribe-locations.inc` include lại trong `/assets/` và `/` — hai location này có `add_header Cache-Control` riêng nên nginx không thừa kế header của mức server. File include nằm ngoài `conf.d/` vì `conf.d/*.conf` nạp ở mức http, sẽ áp cho mọi vhost của box shared.

| Header | Giá trị |
|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` (không preload) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), geolocation=(), microphone=(self), display-capture=(self)` — ghi âm micro và chia sẻ màn hình/âm thanh hệ thống (`web/src/features/recorder/media-capture.ts`) |
| `Content-Security-Policy` | mọi nguồn `'self'`; script thêm hash của script inline áp theme trong `web/index.html` (script của `@achoo254/app-shell`); `style-src 'unsafe-inline'` vì Radix chèn thẻ `<style>`; `object-src 'none'`, `form-action 'self'`, `frame-ancestors 'none'`, `manifest-src 'self'`. Lý do từng directive ghi trong file include |

**Kiểm:** không còn test trình duyệt cho CSP (e2e Playwright bỏ 02/11/2026); sau khi đổi header, mở site thật và xem Console không có lỗi CSP. Script inline trong `web/index.html` là `themeBootstrapScript` của gói `@achoo254/app-shell` (`web/src/lib/theme-bootstrap.ts`, `vite.config.ts` chèn vào): nâng gói hay đổi tuỳ chọn thì hash đổi, `web/scripts/theme-bootstrap.test.ts` (chạy trong `pnpm test`) báo hash mới cần ghi vào file include.

**Lưu ý Cloudflare:** CSP chặn mọi script mà Cloudflare tự chèn, trừ Web Analytics: `script-src` cho `https://static.cloudflareinsights.com` (beacon) và `connect-src` cho `https://cloudflareinsights.com` (nơi beacon gửi số liệu); trang quyền riêng tư ghi rõ trang web dùng Cloudflare Web Analytics, không đặt cookie. Bật tính năng khác như vậy (Rocket Loader…) cho `scribe.hoandat.com` thì phải thêm origin của nó vào CSP trước.

**Deploy lên `.65`** (đổi cấu hình nginx của Scribe trên máy dùng chung: luôn `nginx -t` trước khi reload). Từ máy deploy, `KEY` như §Deploy:

```bash
# 1) Đẩy file include + vhost (thư mục /etc/nginx/scribe/ tạo lần đầu)
ssh -i "$KEY" -p <SSH_PORT> <user>@<SERVER_65_IP> 'mkdir -p /etc/nginx/scribe && cp -a /etc/nginx/conf.d/scribe.conf /root/scribe.conf.bak-$(date +%Y%m%d-%H%M%S)'
scp -i "$KEY" -P <SSH_PORT> deploy/nginx-scribe-security-headers.inc <user>@<SERVER_65_IP>:/etc/nginx/scribe/security-headers.inc
scp -i "$KEY" -P <SSH_PORT> deploy/nginx-scribe-locations.inc <user>@<SERVER_65_IP>:/etc/nginx/scribe/locations.inc
scp -i "$KEY" -P <SSH_PORT> deploy/nginx-scribe.conf <user>@<SERVER_65_IP>:$DEPLOY_NGINX_CONF
# 2) Kiểm cú pháp rồi mới reload; nginx -t lỗi thì chép lại bản .bak, KHÔNG reload
ssh -i "$KEY" -p <SSH_PORT> <user>@<SERVER_65_IP> 'nginx -t && systemctl reload nginx'
# 3) Xác nhận từ ngoài
curl -sI "https://$DEPLOY_DOMAIN/" | grep -iE 'strict-transport|content-security|permissions-policy|referrer-policy|x-content-type'
curl -sI "https://$DEPLOY_DOMAIN/api/health" | grep -i content-security
```

Sau reload: mở web, đăng nhập, ghi thử vài giây và phát lại, mở account menu; DevTools Console không được có dòng `Refused to … Content Security Policy`.

## Log và audit

BE ghi hai lớp (thêm 2026-10-15):

- **Access log** ra journal (`target=access`): mỗi request `/api` một dòng `method`, `path`, `status`, `ms`, `ip` (từ `X-Real-IP` do nginx đặt), `user` (id Mongo, `-` khi chưa đăng nhập). Chunk upload/ghi thành công ở mức debug (khi ghi âm ≈1 request/giây); `/api/health` không log. Xem: `journalctl -u "$DEPLOY_SERVICE" -o cat | grep "access: request"`.
- **`audit_events`** trong Mongo (database `$DB_NAME`): một doc cho mỗi hành vi `auth.login`, `auth.login_denied`, `auth.logout`, `auth.link` (ghép user cũ theo email), `auth.backchannel_logout`, `auth.device_revoked`, `recording.start`, `recording.finish`, `upload.start`, `upload.finish`, `job.create`, `job.done`, `job.failed`, `job.download`, `file.play`, `file.download`, `file.delete`, `file.delete_all`, `recordings.archive`, `transcript.create`, `transcript.rerun`, `transcript.done`, `transcript.failed`, `transcript.rename`, `transcript.edit`, `transcript.delete`, `transcript.blocked`, `transcript.cap_50`, `transcript.cap_80`, `transcript.cap_reached`, `transcript.key_invalid`, `transcript.share`, `realtime.token`, `realtime.blocked`, `summary.create`, `summary.failed`, `summary.blocked`, `summary.key_invalid`, `chat.link`, `chat.unlink`, `ask.create`, `ask.blocked`, `ask.failed`, `admin.set_plan`, `admin.usage_recompute`, `admin.shorten_free_retention`, `admin.block`, `admin.unblock`, `account.delete` (xoá tài khoản theo thông báo của IdP, `source: "idp"`: chỉ số tệp, byte, doc đã xoá) — kèm `at`, `userId`, `ip` và chi tiết (fileId, tên, kích thước…; sự kiện transcript chỉ ghi khoá phiên, id file và số câu/độ dài tên, không ghi tiêu đề hay câu; sự kiện tóm tắt và gửi chat không ghi nội dung biên bản; sự kiện hỏi đáp không ghi câu hỏi hay câu trả lời, câu tìm kiếm không vào audit). TTL 180 ngày trên `at`; index `{userId, at}` để tra theo user. Khi user xoá tài khoản, audit của họ ở lại tới hết TTL nhưng bị bỏ `name`, `email`, `title`, `chatId`, `error` (và `reason` của `admin.block`) (`server/scribe-be/src/account.rs`). Chính sách `/privacy` nói bản sao lưu `/root/scribe-backup-*` được xoá khi bản cập nhật đã ổn định: dọn các thư mục cũ sau mỗi đợt deploy ổn định. Ghi nền: Mongo lỗi chỉ log warn, không làm hỏng request.

## Ghi chú vận hành

- **Preview/level meter khi ghi** chỉ hiện lúc đang ghi (`LiveMonitor` trong `web/src/pages/record/record-page.tsx`) — reload trang idle không thấy; phải bấm Bắt đầu ghi.

Bản ghi deploy cũ: git log của file này.
