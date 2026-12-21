//! Bounded MP4 output for the desktop WebView. Append encoded packets as they
//! arrive. Publish a file only after the complete index has been written.
use std::{
    fs::{self, File},
    io::{self, Seek, Write},
    path::PathBuf,
    sync::Mutex,
};

static ACTIVE: Mutex<Option<Movie>> = Mutex::new(None);
static LAST_EXPORT: Mutex<Option<PathBuf>> = Mutex::new(None);
#[cfg(target_os = "macos")]
static AAC: Mutex<Option<(u64, crate::aac::MacAacEncoder)>> = Mutex::new(None);
const MAX_CHUNK: usize = 16 * 1024 * 1024;

struct Movie {
    id: u64,
    root: PathBuf,
    temp: PathBuf,
    file: Option<File>,
    stem: String,
    reserve: usize,
    written: usize,
    sequence: usize,
}

impl Drop for Movie {
    fn drop(&mut self) {
        self.file.take();
        let _ = fs::remove_file(&self.temp);
    }
}

impl Movie {
    fn begin(id: u64, root: PathBuf, stem: String, reserve: usize) -> io::Result<Self> {
        fs::create_dir_all(&root)?;
        let temp = root.join(format!(".phonalyze-{}-{id}.part", std::process::id()));
        let file = File::create_new(&temp)?;
        let mut job = Self {
            id,
            root,
            temp,
            file: Some(file),
            stem,
            reserve,
            written: 0,
            sequence: 0,
        };
        job.file
            .as_mut()
            .unwrap()
            .seek(io::SeekFrom::Start(reserve as u64))?;
        Ok(job)
    }

    fn append(&mut self, sequence: usize, data: &[u8]) -> Result<(), String> {
        if sequence != self.sequence
            || data.is_empty()
            || data.len() > MAX_CHUNK
            || self.reserve + self.written + data.len() > u32::MAX as usize
        {
            return Err("视频数据包不完整或超出大小限制".into());
        }
        self.file
            .as_mut()
            .unwrap()
            .write_all(data)
            .map_err(|e| format!("写入视频失败，检查磁盘空间。{e}"))?;
        self.written += data.len();
        self.sequence += 1;
        Ok(())
    }

    fn finish(mut self, sequence: usize, header: &[u8]) -> Result<String, String> {
        if sequence != self.sequence
            || self.written == 0
            || header.len() != self.reserve
            || header.get(4..8) != Some(b"ftyp")
            || !header.ends_with(b"mdat")
            || header[self.reserve - 8..self.reserve - 4]
                != ((self.written + 8) as u32).to_be_bytes()
        {
            return Err("视频索引与音视频数据不匹配".into());
        }
        let mut file = self.file.take().unwrap();
        file.rewind()
            .and_then(|_| file.write_all(header))
            .and_then(|_| file.sync_all())
            .map_err(|e| format!("保存视频索引失败。{e}"))?;
        drop(file);
        for i in 0..10000 {
            let suffix = if i == 0 {
                String::new()
            } else {
                format!(" ({i})")
            };
            let path = self
                .root
                .join(format!("Phonalyze - {}{suffix}.mp4", self.stem));
            // Hard linking is atomic and cannot overwrite existing exports.
            // Use exclusive creation on file systems without hard links.
            match fs::hard_link(&self.temp, &path) {
                Ok(()) => (),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(_) => {
                    let mut dst = match File::create_new(&path) {
                        Ok(f) => f,
                        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                        Err(e) => return Err(e.to_string()),
                    };
                    let copied = File::open(&self.temp)
                        .and_then(|mut src| io::copy(&mut src, &mut dst))
                        .and_then(|_| dst.sync_all());
                    if let Err(e) = copied {
                        drop(dst);
                        let _ = fs::remove_file(&path);
                        return Err(e.to_string());
                    }
                }
            }
            let saved = path.to_string_lossy().into_owned();
            *LAST_EXPORT.lock().unwrap() = Some(path);
            return Ok(saved);
        }
        Err("同名视频过多".into())
    }
}

pub fn shutdown() {
    ACTIVE.lock().unwrap().take();
    #[cfg(target_os = "macos")]
    AAC.lock().unwrap().take();
}

#[cfg(target_os = "macos")]
fn clear_aac(id: u64) {
    let mut slot = AAC.lock().unwrap();
    if slot.as_ref().map(|(job_id, _)| *job_id) == Some(id) {
        slot.take();
    }
}

#[cfg(target_os = "macos")]
pub fn aac_request(
    id: u64,
    command: &str,
    n: usize,
    data: &[u8],
) -> Result<(&'static str, Vec<u8>), String> {
    if id == 0 {
        return Err("无效的视频任务".into());
    }
    let mut slot = AAC.lock().unwrap();
    match command {
        "aac-begin" => {
            if slot.is_some() {
                return Err("已有音频编码任务运行中".into());
            }
            let rate = u32::try_from(n).map_err(|_| "采样率无效")?;
            let enc = crate::aac::MacAacEncoder::new(rate)?;
            let meta = serde_json::json!({
                "description": enc.description(),
                "priming": enc.priming(),
            });
            let body = serde_json::to_vec(&meta).map_err(|e| e.to_string())?;
            *slot = Some((id, enc));
            Ok(("application/json", body))
        }
        "aac-chunk" => {
            let Some((job_id, mut enc)) = slot.take() else {
                return Err("AAC 编码任务已结束".into());
            };
            if job_id != id {
                *slot = Some((job_id, enc));
                return Err("AAC 编码任务不匹配".into());
            }
            let bytes = enc.encode_chunk(n, data)?;
            *slot = Some((job_id, enc));
            Ok(("application/octet-stream", bytes))
        }
        "aac-flush" => {
            let Some((job_id, mut enc)) = slot.take() else {
                return Err("AAC 编码任务已结束".into());
            };
            if job_id != id {
                *slot = Some((job_id, enc));
                return Err("AAC 编码任务不匹配".into());
            }
            let bytes = enc.flush(n)?;
            Ok(("application/octet-stream", bytes))
        }
        "aac-cancel" => {
            if slot.as_ref().map(|(job_id, _)| *job_id) == Some(id) {
                slot.take();
            }
            Ok(("text/plain; charset=utf-8", b"ok".to_vec()))
        }
        _ => Err("无效的音频编码操作".into()),
    }
}

// Only open the folder selected on the Rust side by a completed export.
// No executable, command-line options or path come from the WebView.
pub fn show_folder() -> Result<(), String> {
    let path = LAST_EXPORT
        .lock()
        .unwrap()
        .clone()
        .ok_or("还没有生成视频")?;
    let folder = path
        .parent()
        .filter(|p| p.is_dir())
        .ok_or("视频目录已移走")?;
    if cfg!(feature = "smoke") {
        return Ok(());
    }
    crate::platform::reveal_export(&path, folder)
}

pub fn request(
    id: u64,
    command: &str,
    n: usize,
    data: &[u8],
    roots: Vec<PathBuf>,
) -> Result<String, String> {
    let mut active = ACTIVE.lock().unwrap();
    if id == 0 {
        return Err("无效的视频任务".into());
    }
    if command == "begin" {
        if active.is_some() {
            return Err("已有视频正在生成".into());
        }
        if !(4096..=32 * 1024 * 1024).contains(&n) || data.len() > 1024 {
            return Err("视频参数无效".into());
        }
        let name = std::str::from_utf8(data).map_err(|_| "无效的文件名")?;
        let stem = crate::desktop::export_stem(name);
        let mut errors = Vec::new();
        for root in roots.into_iter().filter(|p| p.is_absolute()) {
            match Movie::begin(id, root.clone(), stem.clone(), n) {
                Ok(job) => {
                    *active = Some(job);
                    return Ok(String::new());
                }
                Err(e) => errors.push(format!("{}（{}）", root.display(), e)),
            }
        }
        return Err(format!("没有可写的导出目录。{}", errors.join("、")));
    }
    if active.as_ref().map(|job| job.id) != Some(id) {
        #[cfg(target_os = "macos")]
        if command == "cancel" {
            clear_aac(id);
        }
        return Err("视频任务已结束".into());
    }
    let mut job = active.take().unwrap();
    match command {
        "append" => {
            job.append(n, data)?;
            *active = Some(job);
            Ok(String::new())
        }
        "finish" => {
            #[cfg(target_os = "macos")]
            clear_aac(id);
            job.finish(n, data)
        }
        "cancel" => {
            #[cfg(target_os = "macos")]
            clear_aac(id);
            Ok(String::new())
        }
        _ => Err("无效的视频操作".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "opens native file manager for a local exported video"]
    fn reveal_existing_video() {
        let path = PathBuf::from(std::env::var_os("PHONALYZE_TEST_VIDEO").unwrap());
        assert!(path.is_file());
        crate::platform::reveal_export(&path, path.parent().unwrap()).unwrap();
    }
    #[test]
    fn interrupted_and_duplicate_video_exports() {
        let root = std::env::temp_dir().join(format!("phonalyze-mux-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let run = |id, cmd, n, body: &[u8]| request(id, cmd, n, body, vec![root.clone()]);
        let begin = |id| run(id, "begin", 4096, b"../test").unwrap();
        begin(1);
        assert!(run(2, "cancel", 0, &[]).is_err());
        assert!(run(2, "begin", 4096, b"other").is_err());
        assert!(run(1, "append", 2, b"order").is_err());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        begin(3);
        run(3, "append", 0, b"test").unwrap();
        run(3, "cancel", 0, &[]).unwrap();
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        let mut header = [0u8; 4096];
        header[4..8].copy_from_slice(b"ftyp");
        header[4092..].copy_from_slice(b"mdat");
        begin(4);
        run(4, "append", 0, b"test").unwrap();
        assert!(run(4, "finish", 1, &header).is_err());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        header[4088..4092].copy_from_slice(&12u32.to_be_bytes());
        for id in 5..7 {
            begin(id);
            run(id, "append", 0, b"te").unwrap();
            run(id, "append", 1, b"st").unwrap();
            let path = PathBuf::from(run(id, "finish", 2, &header).unwrap());
            assert_eq!(path.parent().unwrap(), root);
            let bytes = fs::read(path).unwrap();
            assert_eq!(&bytes[..4096], &header);
            assert_eq!(&bytes[4096..], b"test");
        }
        assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
        for entry in fs::read_dir(&root).unwrap() {
            fs::remove_file(entry.unwrap().path()).unwrap();
        }
        fs::remove_dir(root).unwrap();
    }
}
