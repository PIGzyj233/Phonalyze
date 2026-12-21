//! Local inference for UVR MDX-Net Voc_FT. Only the explicit install action
//! downloads a model. Analysis uses the verified local file and bundled DLL.
use ort::{session::Session, value::Tensor};
use rustfft::{num_complex::Complex32, FftPlanner};
use sha2::{Digest, Sha256};
use std::{
    f32::consts::TAU,
    fs,
    path::{Path, PathBuf},
    thread,
};

const FFT: usize = 7680;
const HOP: usize = 1024;
const BINS: usize = 3072;
const STEPS: usize = 256;
const PLANE: usize = BINS * STEPS;
const SEGMENT: usize = HOP * (STEPS - 1);
const GUARD: usize = 8 * HOP;
const FADE: usize = 15 * HOP;
const STRIDE: usize = SEGMENT - 2 * GUARD - FADE;
const MODEL: &str = "UVR-MDX-NET-Voc_FT.onnx";
const MODEL_HASH: &str = "534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111";
#[cfg(any(windows, target_os = "macos"))]
const MODEL_URLS: [&str; 2] = [
    "https://github.com/lululu0515/Phonalyze/releases/download/v1.0.0/UVR-MDX-NET-Voc_FT.onnx",
    "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx",
];

fn model_write_dir(home: &Path) -> Result<PathBuf, String> {
    #[cfg(target_os = "macos")]
    {
        let _ = home;
        let user_home = std::env::var_os("HOME").ok_or("无法获取 macOS 用户目录")?;
        Ok(PathBuf::from(user_home).join("Library/Application Support/Phonalyze/models"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(home.join("models"))
    }
}

fn model_read_path(home: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        if let Ok(dir) = model_write_dir(home) {
            let primary = dir.join(MODEL);
            if primary.is_file() {
                return primary;
            }
            let local = home.join("models").join(MODEL);
            if local.is_file() {
                return local;
            }
            return primary;
        }
    }
    home.join("models").join(MODEL)
}

#[cfg(any(windows, target_os = "macos"))]
pub fn install(home: &Path) -> Result<(), String> {
    use std::process::Command;
    #[cfg(windows)]
    use std::os::windows::process::CommandExt;

    runtime_path(home)?;
    let dir = model_write_dir(home)?;
    fs::create_dir_all(&dir).map_err(|_| "无法写入模型目录")?;
    let dest = dir.join(MODEL);
    if dest.exists() {
        return checked_model(home).map(|_| ());
    }
    let tmp = dir.join(format!("voc-{}.part", std::process::id()));
    #[cfg(windows)]
    let curl = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows 系统目录不可用")?)
        .join("System32/curl.exe");
    #[cfg(target_os = "macos")]
    let curl = PathBuf::from("/usr/bin/curl");

    let result = (|| {
        let mut downloaded = false;
        for url in MODEL_URLS {
            let _ = fs::remove_file(&tmp);
            let mut cmd = Command::new(&curl);
            #[cfg(windows)]
            cmd.creation_flags(0x08000000);
            let status = cmd
                .args([
                    "-q",
                    "--fail",
                    "--silent",
                    "--location",
                    "--proto",
                    "=https",
                    "--connect-timeout",
                    "20",
                    "--max-time",
                    "360",
                    "--max-filesize",
                    "70000000",
                    "-o",
                ])
                .arg(&tmp)
                .arg(url)
                .status()
                .map_err(|_| {
                    if cfg!(target_os = "macos") {
                        "未找到系统 curl，请手动安装模型"
                    } else {
                        "未找到 Windows curl，请手动安装模型"
                    }
                })?;
            if status.success() {
                downloaded = true;
                break;
            }
        }
        if !downloaded {
            return Err("下载未完成，请检查 GitHub 连接或手动安装模型".to_string());
        }
        let bytes = fs::read(&tmp).map_err(|_| "无法读取下载文件")?;
        if format!("{:x}", Sha256::digest(&bytes)) != MODEL_HASH {
            return Err("下载文件校验失败，请检查网络后重新下载模型".into());
        }
        fs::rename(&tmp, &dest).map_err(|_| "无法保存模型文件".to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

pub fn available(home: &Path) -> bool {
    runtime_path(home).is_ok() && model_read_path(home).is_file()
}

fn runtime_path(home: &Path) -> Result<PathBuf, String> {
    #[cfg(target_os = "macos")]
    {
        let candidates = [
            home.join("../Frameworks/libonnxruntime.dylib"),
            home.join("../Frameworks/libonnxruntime.1.23.2.dylib"),
            home.join("libonnxruntime.dylib"),
            home.join("libonnxruntime.1.23.2.dylib"),
        ];
        if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
            return Ok(found);
        }
        Err("应用包缺少 libonnxruntime.dylib。请重新下载完整安装包，或先使用快速分离。".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let dll = home.join("onnxruntime.dll");
        if !dll.is_file() {
            return Err("程序目录缺少 onnxruntime.dll。请重新解压完整便携包或重新安装 Phonalyze。仍可使用快速分离。".into());
        }
        Ok(dll)
    }
}

fn checked_model(home: &Path) -> Result<PathBuf, String> {
    let path = model_read_path(home);
    let bytes = fs::read(&path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => {
            "找不到人声模型。请重启后选择「AI 人声分离」下载模型，或使用快速分离。".to_owned()
        }
        _ => format!("无法读取 {}，请检查文件权限。", path.display()),
    })?;
    if format!("{:x}", Sha256::digest(&bytes)) != MODEL_HASH {
        return Err(format!(
            "模型校验失败。请手动移除 {}，重启后选择「AI 人声分离」重新下载。",
            path.display()
        ));
    }
    Ok(path)
}
fn ort_error(e: ort::Error) -> String {
    format!("ONNX Runtime 错误：{e}")
}

/// Fixed guard bands avoid using the most context-starved network predictions.
/// Within each overlapping zone, complementary linear weights sum to one.
pub fn separate(
    home: &Path,
    left: &[f32],
    right: &[f32],
    progress: &mut dyn FnMut(f32) -> bool,
) -> Result<Vec<f32>, String> {
    let dll = runtime_path(home)?;
    let path = checked_model(home)?;
    ort::init_from(dll.to_string_lossy())
        .commit()
        .map_err(ort_error)?;
    let threads = thread::available_parallelism()
        .map_or(2, usize::from)
        .saturating_sub(1)
        .clamp(1, 6);
    let mut session = Session::builder()
        .map_err(ort_error)?
        .with_intra_threads(threads)
        .map_err(ort_error)?
        .commit_from_file(path)
        .map_err(ort_error)?;
    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(FFT);
    let inv = planner.plan_fft_inverse(FFT);
    let mut scratch = vec![
        Complex32::default();
        fft.get_inplace_scratch_len()
            .max(inv.get_inplace_scratch_len())
    ];
    let mut frame = vec![Complex32::default(); FFT];
    let win: Vec<f32> = (0..FFT)
        .map(|i| 0.5 - 0.5 * (TAU * i as f32 / FFT as f32).cos())
        .collect();
    let mut norm = vec![0.0; SEGMENT + FFT];
    for t in 0..STEPS {
        for (j, w) in win.iter().enumerate() {
            norm[t * HOP + j] += w * w;
        }
    }
    let mut voice = vec![0.0; left.len()];
    let mut output = vec![0.0; SEGMENT + FFT];
    for base in (0..left.len()).step_by(STRIDE) {
        if !progress(base as f32 / left.len() as f32) {
            return Err("已取消".into());
        }
        let mut input = vec![0.0f32; 4 * PLANE];
        for (channel, signal) in [left, right].into_iter().enumerate() {
            for t in 0..STEPS {
                let idx = base as isize + (t * HOP) as isize - (GUARD + FFT / 2) as isize;
                for (j, z) in frame.iter_mut().enumerate() {
                    let v = signal
                        .get((idx + j as isize) as usize)
                        .copied()
                        .unwrap_or(0.0);
                    *z = Complex32::new(v * win[j], 0.0);
                }
                fft.process_with_scratch(&mut frame, &mut scratch);
                for (bin, z) in frame.iter().enumerate().take(BINS).skip(3) {
                    let k = 2 * channel * PLANE + bin * STEPS + t;
                    input[k] = z.re;
                    input[k + PLANE] = z.im;
                }
            }
        }
        let tensor = Tensor::from_array(([1, 4, BINS, STEPS], input)).map_err(ort_error)?;
        let outputs = session.run(ort::inputs![tensor]).map_err(ort_error)?;
        let (_, pred) = outputs[0].try_extract_tensor::<f32>().map_err(ort_error)?;
        if pred.len() != 4 * PLANE {
            return Err("模型输出与预期尺寸不符".into());
        }
        output.fill(0.0);
        for t in 0..STEPS {
            frame.fill(Complex32::default());
            for bin in 1..BINS {
                let k = bin * STEPS + t;
                let z = Complex32::new(
                    pred[k] + pred[k + 2 * PLANE],
                    pred[k + PLANE] + pred[k + 3 * PLANE],
                ) * 0.5;
                frame[bin] = z;
                frame[FFT - bin] = z.conj();
            }
            inv.process_with_scratch(&mut frame, &mut scratch);
            for (j, z) in frame.iter().enumerate() {
                output[t * HOP + j] += z.re * win[j];
            }
        }
        let len = (left.len() - base).min(STRIDE + FADE);
        for i in 0..len {
            let pos = i + GUARD + FFT / 2;
            let value = output[pos] * (1.021 / FFT as f32) / norm[pos];
            let mix = if base == 0 {
                1.0
            } else {
                (i as f32 / FADE as f32).min(1.0)
            };
            voice[base + i] += mix * (value - voice[base + i]);
        }
    }
    if !progress(1.0) {
        return Err("已取消".into());
    }
    if voice.iter().any(|v| !v.is_finite()) {
        return Err("人声模型返回异常数值".into());
    }
    Ok(voice)
}
