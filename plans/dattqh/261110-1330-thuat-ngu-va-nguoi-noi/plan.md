---
title: Từ điển thuật ngữ theo tài khoản và nhớ người nói giữa các buổi
status: pending
created: 2026-11-10
tier: L
---

# Từ điển thuật ngữ theo tài khoản và nhớ người nói giữa các buổi

Bản chép lời hiện sai tên riêng và thuật ngữ kỹ thuật (ví dụ nghe "OneDash" thành "Onedask", "OneShield" thành "Oneseal",
"cpguard" thành "CV World"), và nhãn người nói `s0/s1/s2` phải đặt tên tay ở mỗi buổi họp. Plan này giảm hai lỗi đó cho
**mọi tài khoản**, không riêng chủ dự án.

Nguồn: buổi họp 10/11/2026 do chủ dự án ghi bằng Scribe, bản dịch tay đã được xác nhận lưu ở repo `project-management`
(`nhat-ky-cong-viec/vudm/2026-11-10-demo-n8n-cve-va-huong-onedash-agent.md`, mục "Chưa chắc chắn" liệt kê từng lỗi nghe sai).

## Kết quả mong muốn

1. Thuật ngữ và tên riêng người dùng đã dạy một lần thì các bản chép sau đúng ngay từ lượt chép.
2. Người dùng không phải tự gõ từ điển: từ điển tự gợi ý từ chính các câu họ sửa.
3. Cùng một thuật ngữ không còn xuất hiện nhiều cách viết trong một bản chép.
4. Tên người nói được đề xuất sẵn ở buổi họp sau, người dùng chỉ xác nhận.

## Ngoài phạm vi (cố ý)

- Từ điển mẫu theo ngành, cài sẵn trong mã. App desktop cũ từng cứng từ điển DevOps cho mọi file và làm sai tên riêng của
  ghi âm ngoài ngành (plan `260708-0859-transcript-improvements`).
- Từ điển dùng chung cả nhóm. App chưa có khái niệm nhóm, và chia sẻ cần quyết định quyền riêng tư riêng.
- Nhận dạng người nói theo giọng (voice embedding). ElevenLabs không trả dữ liệu giọng; tự làm cần mô hình nhúng giọng
  chạy riêng, không hợp binary Rust tĩnh hiện tại. Xem lại nếu phase 4 chưa đủ.
- Ô "ngữ cảnh" riêng cho từng bản ghi (dán chương trình họp để rút từ khoá). Để sau nếu từ điển tự học chưa đủ.
- Sửa chép lời của OpenAI/Gemini: giai đoạn đầu chỉ gửi từ điển cho ElevenLabs. OpenAI nhận `prompt`, Gemini nhận lời nhắc;
  nối thêm khi có nhu cầu.

## Ràng buộc có sẵn

- AI chỉ chạy bằng key riêng của người dùng, server không có key AI (README, chốt 02/11/2026). Mọi lượt dùng model chữ
  (phase 3, 4) trả 403 `NO_USER_KEY` khi chưa có key; dùng đúng đường chọn nhà cung cấp và model của `summary/`.
- Phần sửa câu gắn với `runId` của lượt chép (`models/transcript_doc.rs`): chép lại thì phần sửa cũ hết hiệu lực. Mọi bước
  ghi sửa trong plan này đi qua đúng cơ chế đó, không tạo kho sửa thứ hai.
- Test hiện khẳng định request ElevenLabs không có `keyterms` và `num_speakers`
  (`transcribe/elevenlabs.rs`, test `posts_the_documented_fields_and_retries_when_busy`). Phase 1 đổi test này có chủ đích.
- Backend đọc cấu hình lúc build; hai môi trường dev local và prod, deploy prod làm tay.

## Điểm chưa kiểm chứng (kiểm trước khi viết mã phase 1)

Tài liệu ElevenLabs và SDK mâu thuẫn về giới hạn `keyterms` của Scribe v2 batch: hướng dẫn chính thức ghi tối đa 1000
từ, SDK `elevenlabs-js` 2.39.0 và tài liệu plugin LiveKit ghi tối đa 100 từ, mỗi từ dưới 50 ký tự và không quá 5 từ.
Chưa rõ tên trường multipart (lặp trường hay mảng JSON) và có tính thêm phí không. Thiết kế dùng mức thấp (100 từ) làm
trần; sau khi gọi thử bằng key thật thì chỉnh hằng số trần và ghi kết quả vào `docs/codebase-summary.md`.

Nguồn:
- https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/batch/keyterm-prompting
- https://cdn.jsdelivr.net/npm/@elevenlabs/elevenlabs-js@2.39.0/api/resources/speechToText/client/requests/BodySpeechToTextV1SpeechToTextPost.d.ts
- https://docs.livekit.io/agents/models/stt/elevenlabs.md

## Phase 1 — Từ điển theo tài khoản gửi lên ElevenLabs (tier M)

- **Dữ liệu**: collection `user_glossary` `{userId, terms: [{term, source: "manual"|"learned", addedAt}]}`, `userId` unique,
  mặc định rỗng. Xoá cùng lúc xoá tài khoản (theo cách `account.rs` đã dọn các collection khác).
- **API**: `GET /api/me/glossary`, `POST /api/me/glossary` `{term}`, `DELETE /api/me/glossary/{term}`. Chuẩn hoá: cắt
  khoảng trắng, không rỗng, dưới 50 ký tự, không quá 5 từ, không trùng không phân biệt hoa thường, tối đa theo trần ở trên
  (quá thì 400 kèm câu cho người đọc).
- **Gửi lên ElevenLabs**: `transcribe/elevenlabs.rs` thêm `keyterms` từ ảnh chụp từ điển. Ảnh chụp lấy một lần lúc xếp
  lượt chép và lưu trên lượt (thử lại, hoặc worker nhận lại lượt, gửi cùng danh sách). Từ điển rỗng thì không gửi trường.
  Khi nhiều hơn trần: ưu tiên từ nhập tay, rồi từ mới thêm.
- **Giao diện**: hộp "Từ điển" cạnh "Key riêng" trong account menu, thêm/xoá từ, hiện số đã dùng trên trần; chuỗi vào
  `i18n/messages/vi` và `en`.
- **Kiểm**:
  - Unit: chuẩn hoá và trần; request có đúng một trường `keyterms` khi có từ điển và không có khi rỗng; ảnh chụp không đổi
    khi từ điển sửa giữa chừng một lượt.
  - Thực: chép lại buổi 10/11 với từ điển gồm OneDash, OneShield, OneShield+, OnePanel, cpguard, glibc, Cloudflare Zero Wire.
    Đếm số lỗi trong danh sách nghe sai đã biết trước và sau; ghi kết quả vào báo cáo của plan.

## Phase 2 — Gợi ý thêm từ từ chính các câu người dùng sửa (tier M)

- **Cách tìm ứng viên**: không dùng AI. Khi lưu `SegmentEdit`, so từng từ giữa câu máy và câu đã sửa; token nào bị thay và
  trông như tên riêng/thuật ngữ (có chữ hoa giữa từ, có chữ số, toàn chữ hoa, hoặc cụm viết hoa) thì thành ứng viên. Bỏ
  ứng viên chỉ là sửa chính tả thường, từ đã có trong từ điển, hoặc đã bị người dùng bỏ qua trước đó.
- **Trả về**: `GET /api/me/glossary/suggestions` trả ứng viên kèm số lần sửa và một câu ví dụ; `POST` chấp nhận (vào
  từ điển, `source: "learned"`) hoặc bỏ qua (lưu để không gợi ý lại). Ứng viên bị loại khi phần sửa hết hiệu lực do chép lại.
- **Giao diện**: ở trang đọc, sau khi sửa câu hiện thanh "Thêm OneDash vào từ điển?" với hai nút; có danh sách gợi ý
  trong hộp Từ điển.
- **Kiểm**: unit cho bộ lọc ứng viên trên các cặp thật từ buổi 10/11 (Onedask→OneDash, Oneseal→OneShield, unseal→OneShield,
  "Đại Nguyên"→"tài nguyên" không được gợi ý vì là từ thường); xem bộ lọc có gợi ý rác trên một bản sửa dài không.

## Phase 3 — Thống nhất cách viết thuật ngữ trong một bản chép (tier M)

- **Hành vi**: nút "Rà thuật ngữ" ở trang đọc, chạy khi người dùng bấm (không tự chạy). Model chữ của key riêng nhận từ
  điển và bản chép, trả danh sách đề xuất `{from, to, count, ví dụ kèm giây}`.
- **Áp dụng**: người dùng tích chọn từng đề xuất; áp dụng ghi vào phần sửa câu hiện có, không ghi đè phần đã sửa tay. Không
  tự đổi gì.
- **Giới hạn**: chỉ đề xuất đổi giữa các cách viết cùng một thuật ngữ hoặc theo từ điển; không viết lại câu. Bản chép dài
  gửi theo khúc có cùng từ điển. 403 `NO_USER_KEY` khi chưa có key.
- **Kiểm**: unit cho phần phân tích kết quả và áp dụng; thử thực trên buổi 10/11 xem có đề xuất sai nào (đề xuất làm hỏng
  nghĩa phải bị loại ở bước xem của người dùng, ghi lại số lần).

## Phase 4 — Danh sách người họp và đề xuất tên người nói (tier M)

- **Dữ liệu**: collection `speaker_roster` `{userId, people: [{name}]}`, mặc định rỗng, theo tài khoản, xoá cùng tài khoản.
  Giao diện quản lý danh sách ở hộp Từ điển (hoặc tab riêng cùng hộp).
- **Đề xuất**: nút "Gợi ý tên người nói" khi bản chép đã xong. Model chữ của key riêng đọc bản chép và danh sách, trả
  `{s0: {name, tin cậy, câu dẫn chứng với giây}, ...}` dựa vào cách xưng hô và nội dung (ví dụ lời gọi tên, người trình bày).
- **Xác nhận**: người dùng xem dẫn chứng rồi xác nhận từng nhãn; ghi bằng `PATCH /api/transcript-docs/{key}/speakers` sẵn có.
  Nhãn không có dẫn chứng thì để trống, không đoán.
- **Kiểm**: thử thực trên buổi 10/11 (Người 1 = vudm, Người 2 = kienvt, Người 3 = dattqh đã xác nhận); ghi nhãn đúng,
  nhãn để trống và nhãn sai. Buổi nào không ai gọi tên nhau thì kết quả rỗng là đúng.

## Tài liệu và dọn dẹp

- Cập nhật `docs/codebase-summary.md` (bảng API mới, collection mới, trường `keyterms`, trần đã kiểm) và `docs/project-roadmap.md`.
- Không cần ADR riêng trừ khi kết quả kiểm giới hạn `keyterms` làm đổi thiết kế phase 1.

## Thứ tự và phụ thuộc

Phase 1 độc lập, làm trước. Phase 2 cần phase 1 (đích ghi từ gợi ý). Phase 3 cần phase 1 (đọc từ điển). Phase 4 độc lập
với 1–3 nhưng dùng cùng hộp giao diện nên làm sau. Phase 3 và 4 cùng cần đường gọi model chữ bằng key riêng.

## Tiêu chí hoàn thành

- Buổi 10/11 chép lại với từ điển: các tên đã xác nhận (OneDash, OneShield, OneShield+, OnePanel, cpguard, Cloudflare
  Zero Wire, glibc) hầu hết đúng, số lỗi giảm rõ so với bản chép hiện tại; số liệu ghi vào báo cáo.
- Tài khoản mới không từ điển, không danh sách người họp vẫn chép như cũ (request không đổi so với trước).
- Mọi lượt dùng model chữ không có key riêng trả 403 `NO_USER_KEY`, server không giữ key AI nào.
- Lint, typecheck, unit test của `web/` và `cargo test` của workspace xanh; ghi số cảnh báo và số test thực chạy.

## Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Giới hạn/giá `keyterms` khác tài liệu | Kiểm bằng key thật trước phase 1; trần là hằng số dễ đổi |
| Từ điển sai làm lệch kết quả chép | Người dùng xoá được từng từ; ảnh chụp theo lượt để tái hiện lỗi |
| Bộ lọc ứng viên gợi ý rác | Chỉ gợi ý token giống tên riêng; có "bỏ qua" nhớ lại; đo trên bản sửa thật |
| Model chữ bịa đề xuất thuật ngữ/tên người nói | Người dùng xác nhận từng mục; bắt buộc dẫn chứng kèm giây |
| Chép lại làm mất phần sửa | Đã có `runId`; gợi ý từ phần sửa chỉ lấy phần còn hiệu lực |

## Câu hỏi còn mở

1. Tên tham số và định dạng `keyterms` trong multipart, và giới hạn thật (100 hay 1000), cần gọi thử khi bắt đầu phase 1.
2. `keyterms` có tính thêm phí trên ElevenLabs không (chưa thấy trong nguồn đã đọc).
3. Hộp "Từ điển" và danh sách người họp nằm chung một hộp hay hai hộp riêng, chốt khi làm giao diện.
