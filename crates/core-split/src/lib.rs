//! core-split — thuật toán cắt media thuần (ffmpeg segment muxer, `-c copy` lossless).
//!
//! Spawn ffmpeg/ffprobe qua `tokio::process`, tiến độ báo qua callback. Caller truyền tường minh `ffmpeg_path` +
//! `ffprobe_path` (bắt buộc — `probe_file`/`size_cut_times` spawn ffprobe, không phải ffmpeg).
//!
//! Người dùng: server (SplitWorker).

mod probe;
mod split;

pub use probe::{probe_file, size_cut_times};
pub use split::{remux_copy_to_mkv, remux_copy_to_webm, split_file, split_file_into, SplitCriterion};

use std::path::Path;

/// Metadata media đọc từ ffprobe.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct MediaInfo {
    pub duration_s: f64,
    pub bitrate_bps: u64,
    pub codec: String,  // codec audio (hiển thị)
    pub vcodec: String, // codec video — quyết định ép tag hvc1 khi cắt HEVC vào mp4/mov
    pub ext: String,
}

/// Một file đoạn đầu ra.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct OutFile {
    pub name: String,
    pub path: String,
}

/// Tiến độ cắt (báo qua callback thay cho `app.emit`).
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct SplitProgress {
    pub file_pct: f64,
}

/// Quy đổi tiêu chí cắt → `segment_time` (giây). Thuần số học, không I/O → unit-test được.
///
/// - `minutes`: value phút → giây.
/// - `megabytes`: ước lượng theo bitrate trung bình (fallback khi không lấy được keyframe thực tế).
/// - `parts`: chia đều duration cho K đoạn.
/// - `timeline`: không có bước đều — mốc cắt do người dùng chọn ([`timeline_cut_times`]) → lỗi.
pub fn compute_segment_time(
    criterion: SplitCriterion,
    value: f64,
    info: &MediaInfo,
) -> Result<f64, String> {
    if value <= 0.0 {
        return Err("Giá trị phải > 0".into());
    }
    let secs = match criterion {
        SplitCriterion::Minutes => value * 60.0,
        SplitCriterion::Megabytes => {
            if info.bitrate_bps == 0 {
                return Err("Không xác định được bitrate để cắt theo MB".into());
            }
            value * 8_000_000.0 / info.bitrate_bps as f64
        }
        SplitCriterion::Parts => {
            if info.duration_s <= 0.0 {
                return Err("Không xác định được thời lượng để chia".into());
            }
            let k = value.round();
            if k < 1.0 {
                return Err("Số đoạn phải ≥ 1".into());
            }
            info.duration_s / k
        }
        SplitCriterion::Timeline => return Err("Cắt theo mốc thời gian không có bước đều".into()),
    };
    if secs < 1.0 {
        return Err("Mỗi đoạn quá nhỏ (< 1 giây)".into());
    }
    Ok(secs)
}

/// Mốc cắt cho tiêu chí "Số phần": đúng K−1 mốc `duration·i/K`.
///
/// Không dùng `-segment_time duration/K`: ffmpeg cắt ở MỌI bội số của nó, và sai số làm tròn đặt
/// bội thứ K ngay trước cuối tệp → thêm một đoạn cuối gần rỗng (đã gặp: đoạn 880 byte hỏng).
pub fn parts_cut_times(duration_s: f64, parts: f64) -> Vec<f64> {
    let k = parts.round() as u32;
    (1..k).map(|i| duration_s * f64::from(i) / f64::from(k)).collect()
}

/// Phần cuối ngắn hơn mức này thì gộp vào đoạn trước thay vì thành một đoạn riêng.
const MIN_TAIL_S: f64 = 1.0;

/// Mốc cắt mỗi `step_s` giây của một tệp dài `duration_s`, bỏ mốc cuối nếu phần còn lại ngắn hơn
/// [`MIN_TAIL_S`] (tệp 120,02 giây cắt mỗi phút → 2 đoạn, không có đoạn thứ ba 0,02 giây). Cùng lý do với
/// [`parts_cut_times`]: `-segment_time` cắt ở mọi bội số kể cả sát cuối tệp.
pub fn step_cut_times(duration_s: f64, step_s: f64) -> Vec<f64> {
    (1u32..)
        .map(|k| step_s * f64::from(k))
        .take_while(|t| duration_s - t >= MIN_TAIL_S)
        .collect()
}

/// Số mốc cắt tối đa một lần cắt theo timeline (chặn job quá lớn).
pub const MAX_TIMELINE_CUTS: usize = 200;

/// Mốc cắt theo timeline: sắp xếp, bỏ trùng, chỉ giữ mốc cách đầu/cuối tệp và mốc trước ít nhất
/// [`MIN_TAIL_S`] (không sinh đoạn gần rỗng). Không biết thời lượng (`duration_s ≤ 0`) thì chỉ bỏ cận đầu.
/// Lỗi khi không còn mốc nào hoặc vượt [`MAX_TIMELINE_CUTS`].
pub fn timeline_cut_times(duration_s: f64, marks: &[f64]) -> Result<Vec<f64>, String> {
    if marks.len() > MAX_TIMELINE_CUTS {
        return Err(format!("Tối đa {MAX_TIMELINE_CUTS} mốc cắt"));
    }
    let mut sorted: Vec<f64> = marks.iter().copied().filter(|t| t.is_finite()).collect();
    sorted.sort_by(f64::total_cmp);
    let mut times: Vec<f64> = Vec::with_capacity(sorted.len());
    for t in sorted {
        let after_prev = times.last().map_or(t >= MIN_TAIL_S, |prev| t - prev >= MIN_TAIL_S);
        let before_end = duration_s <= 0.0 || duration_s - t >= MIN_TAIL_S;
        if after_prev && before_end {
            times.push(t);
        }
    }
    if times.is_empty() {
        return Err("Chưa có mốc cắt nào nằm trong tệp".into());
    }
    Ok(times)
}

pub(crate) fn stem_of(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("output")
        .to_string()
}

/// Tạo `tokio::process::Command`; trên Windows set `CREATE_NO_WINDOW` để không nháy console. No-op trên Linux/macOS (server chạy Linux).
pub(crate) fn new_command(program: &str) -> tokio::process::Command {
    #[allow(unused_mut)]
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[cfg(test)]
mod cut_time_tests {
    use super::{step_cut_times, timeline_cut_times};

    #[test]
    fn timeline_marks_are_sorted_deduplicated_and_kept_inside_the_file() {
        assert_eq!(timeline_cut_times(300.0, &[120.0, 30.0, 120.4, 299.5, 0.2]).unwrap(), vec![30.0, 120.0]);
        assert_eq!(timeline_cut_times(0.0, &[10.0, 5.0]).unwrap(), vec![5.0, 10.0]);
        assert!(timeline_cut_times(300.0, &[]).is_err());
        assert!(timeline_cut_times(300.0, &[0.5, 299.9, f64::NAN]).is_err());
        assert!(timeline_cut_times(300.0, &vec![1.0; super::MAX_TIMELINE_CUTS + 1]).is_err());
    }

    #[test]
    fn a_tail_shorter_than_a_second_joins_the_last_part() {
        assert_eq!(step_cut_times(120.02, 60.0), vec![60.0]);
        assert_eq!(step_cut_times(121.5, 60.0), vec![60.0, 120.0]);
        assert_eq!(step_cut_times(600.0, 120.0), vec![120.0, 240.0, 360.0, 480.0]);
        assert!(step_cut_times(59.0, 60.0).is_empty());
    }
}

