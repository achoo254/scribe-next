//! Giới hạn lưu trữ. Mặc định mỗi tài khoản: tổng 200 MB, mỗi tệp tối đa 200 MB, tệp mới tự xoá sau 7 ngày. Quản trị
//! nâng riêng cho từng tài khoản (vd 2 GB) bằng `scribe-be admin set-storage` (trường `storageLimitBytes` trong `users`);
//! mức đó thay cả tổng lẫn cỡ mỗi tệp, không bao giờ thấp hơn mặc định.
//!
//! Tài khoản đang dùng quá giới hạn không bị xoá gì, chỉ không ghi hay tải lên thêm được tới khi xoá bớt. Việc AI chạy
//! bằng key riêng của người dùng nên không có phút hay lượt AI nào.

use crate::error::AppError;
use mongodb::Database;

const MIB: u64 = 1024 * 1024;

/// Giới hạn lưu trữ: tổng, mỗi tệp, số ngày giữ tệp mới.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Storage {
    pub quota_bytes: u64,
    pub max_file_bytes: u64,
    pub retention_days: i64,
}

/// Giới hạn mặc định của mọi tài khoản.
pub const LIMITS: Storage = Storage { quota_bytes: 200 * MIB, max_file_bytes: 200 * MIB, retention_days: 7 };

/// Giới hạn áp cho một user: mặc định, hoặc mức quản trị đã nâng riêng cho tài khoản đó.
pub async fn for_user(db: &Database, user_id: &str) -> Result<Storage, AppError> {
    Ok(LIMITS.raised_to(crate::models::user::storage_limit_bytes(db, user_id).await?))
}

impl Storage {
    /// Nâng tổng và cỡ mỗi tệp lên `limit` (không hạ dưới mức hiện có); hạn giữ tệp giữ nguyên.
    pub fn raised_to(self, limit: Option<u64>) -> Storage {
        match limit {
            Some(limit) => Storage {
                quota_bytes: self.quota_bytes.max(limit),
                max_file_bytes: self.max_file_bytes.max(limit),
                ..self
            },
            None => self,
        }
    }

    /// Câu báo hết dung lượng (413) cho người dùng đọc; iPhone hiện nguyên câu này.
    pub fn quota_message(&self) -> String {
        format!("Đã hết dung lượng lưu trữ ({}). Xoá bớt bản ghi hoặc tệp để ghi và tải lên tiếp.", size_label(self.quota_bytes))
    }

    /// Câu báo tệp vượt cỡ tối đa (413).
    pub fn file_too_large_message(&self) -> String {
        format!("Mỗi tệp tối đa {}.", size_label(self.max_file_bytes))
    }
}

/// "200 MB", "2 GB" (đơn vị 1024, khớp cách web hiện dung lượng).
pub fn size_label(bytes: u64) -> String {
    const GIB: u64 = 1024 * MIB;
    if bytes >= GIB && bytes.is_multiple_of(GIB) {
        format!("{} GB", bytes / GIB)
    } else {
        format!("{} MB", bytes.div_ceil(MIB))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everyone_gets_two_hundred_megabytes_for_seven_days() {
        assert_eq!((LIMITS.quota_bytes, LIMITS.max_file_bytes, LIMITS.retention_days), (200 << 20, 200 << 20, 7));
        assert!(LIMITS.quota_message().contains("200 MB"));
        assert_eq!(LIMITS.file_too_large_message(), "Mỗi tệp tối đa 200 MB.");
        assert_eq!(size_label(1), "1 MB");
        assert_eq!(size_label(2 << 30), "2 GB");
    }

    #[test]
    fn admin_limit_raises_quota_and_file_size_but_never_lowers_them() {
        let raised = LIMITS.raised_to(Some(2 << 30));
        assert_eq!((raised.quota_bytes, raised.max_file_bytes, raised.retention_days), (2 << 30, 2 << 30, 7));
        assert!(raised.quota_message().contains("2 GB"));
        assert_eq!(LIMITS.raised_to(Some(1)), LIMITS);
        assert_eq!(LIMITS.raised_to(None), LIMITS);
    }
}
