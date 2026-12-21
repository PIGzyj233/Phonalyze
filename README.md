# Phonalyze · 音高工作台

在 Windows 与 macOS（Apple Silicon）上听一段歌，看清每个音从哪里起、在哪里滑动、最后落在哪个音高。Phonalyze 把人声分离、音高曲线、同步歌词和片段循环放在同一条时间轴上。进入「视频制作」还可以把分析结果生成横屏或竖屏 MP4。Rust 引擎在本机处理音频，无需注册账号。

**[下载 Windows x64 安装版](https://github.com/lululu0515/Phonalyze/releases/latest/download/Phonalyze-Setup-x64.exe)**　·　[便携 ZIP](https://github.com/lululu0515/Phonalyze/releases/latest/download/Phonalyze-Windows-x64.zip)　·　[版本说明与校验值](https://github.com/lululu0515/Phonalyze/releases/latest)　·　[AI 人声分离模型（可选，约 67 MB）](https://github.com/lululu0515/Phonalyze/releases/download/v1.0.0/UVR-MDX-NET-Voc_FT.onnx)

![音高曲线、音符、频谱、同步歌词与分轨试听](assets/workspace.png)

> 公开版内置原创练习曲《暮色回声》。导入自己的歌曲后可分析人声音高、查看内嵌歌词和封面，并切换原曲、人声和伴奏。左上角 Phonalyze 旁显示版本号。

## 第一次打开

1. **Windows 10 / 11 (x64)**：运行安装程序，或将便携包完整解压到可写目录，双击 `Phonalyze.exe`。程序需要 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。发布文件未做代码签名，可将 `Get-FileHash` 结果与同一版本的 `SHA256SUMS.txt` 对照。
   **macOS 14+ (Apple Silicon)**：打开 `Phonalyze-macOS-arm64.dmg`，将 `Phonalyze.app` 拖入「应用程序」文件夹后启动。公开版默认采用未公证的 ad-hoc 签名，首次打开如遇系统拦截，请在「系统设置 → 隐私与安全性」中点击「仍要打开」，或对照 `SHA256SUMS-macOS.txt` 校验 `shasum -a 256`。使用实时测音/跟唱时按提示授予麦克风权限。
2. 按空格听示例，按 L 显示或隐藏歌词。暂停后将鼠标放到曲线上读出音名、频率和偏差。点击左侧钢琴键试听基准音。切换歌曲后，可从「曲库」选择示例音频，或在帮助中点击「载入示例音频」。
3. 从顶栏选择分析模式。拖入一首歌，也可以把同名歌词文件一起拖入。支持 WAV、MP3、FLAC、M4A 等音频以及带音轨的 MP4、WebM，实际可解码格式取决于 WebView2 和系统。批量导入时可在「曲库」检查或取消排队任务。
4. 播放时切换原曲、人声和伴奏。试听切换不会改变分析结果。需要更换分析模式时，请选好模式后重新导入原文件。
5. 点击顶部「视频制作」，在独立页面中预览画面和声音。默认点击「一键生成视频」即可导出全曲。

### 一键生成音乐分析视频

![视频制作页的成片预览、波形选段与画面设置](assets/video-studio.jpg)

从「视频制作」直接导入歌曲，或沿用工作台中的当前歌曲。左侧显示成片预览和整曲波形，右侧可设置作品信息、画幅、音轨和画面内容。默认输出为横屏 1920 × 1080、30 帧/秒、原曲立体声 MP4，视频采用 H.264，音频采用 AAC。也可以在音高分析页点击「导出 → 分析视频」直接生成默认全曲版。

- **预览和截取**　空格播放或暂停，点击波形定位，左右方向键跳转 5 秒，按住 Shift 可微调 0.1 秒。按 I 和 O 设定片段起点和终点，也可以直接输入 `01:07.40` 或 `67.4`。有练习循环时，可选择「使用 A–B」。视频选段独立于练习循环，最短 0.1 秒。F 放大预览，Esc 退出放大或返回工作台。
- **画面**　支持 16∶9 横屏和 9∶16 竖屏、720p 和 1080p、30 和 60 帧/秒。自动读取 MP3 的曲名、歌手、内嵌封面和同步歌词，曲名和歌手可单独编辑。同步歌词、频谱、封面、音符置信度可分别开关。无时间戳的歌词请先在工作台打点。
- **分析内容**　演唱段显示音高曲线、音符、音名、基频、音分偏差和音高分布。开启音名后，短音块也会显示标注，密集音符会错开排列。长前奏和尾奏会显示全曲旋律或音高统计。调性、转调和 BPM 使用当前分析结果。导出沿用工作台的调音基准、低音过滤、音符置信度门限和歌词偏移。
- **音轨**　默认使用原曲。分离后可选人声或伴奏，画面仍跟随人声音高。预览音量、静音、工作台的倍速、节拍器和跟唱录音都不会写入视频。对峰值过高的音频会统一降低增益，给 AAC 编码预留余量。
- **保存**　视频在本机后台生成，无需录屏或额外安装 FFmpeg。生成时可切回音高分析，也可以取消任务。请保持程序开启，完成后点击「打开文件夹」或「复制路径」。保存目录与分轨相同，已有文件自动编号。视频设置在当前歌曲打开期间保留，切换页面不会改变原曲播放位置。

Windows 端编码需要 WebView2 提供 H.264 和 AAC 支持；macOS 14/15 端自动由系统 WebKit 提供 H.264、由本机内置 `AudioToolbox` 提供 AAC 编码（macOS 26+ 优先使用原生 WebCodecs），均无需安装 FFmpeg。遇到编码器不可用的提示时，检查系统媒体组件或改用 720p、30 帧/秒。单个 MP4 需小于 4 GiB，超长录音请分段导出。使用浏览器打开单文件版时，导出受浏览器编码支持和可用内存限制。

### 节拍器

点击播放区的节拍器图标查看自动估算的 BPM。勾选「跟随播放打拍」后，节拍随播放速度变化。也可以输入 30–300 BPM、按节奏连续点击「点按测速」，或点击「自动」恢复检测值。定位到强拍后点「将当前位置设为第一拍」可校正节拍起点。「独立练习」可暂停歌曲单独打拍。节拍音量受总音量控制，不写入导出音频。

自动检测按整首歌估算固定速度，可能出现半速、倍速，变速歌曲可能逐渐偏离。无法识别时可手动设置，初始值为 120 BPM。

### 调性和转调

载入歌曲后，轨迹上方会显示播放位置所在的调性。点击「调性」查看各段的起始时间和大小调，点击分段即可跳到相应位置。金色竖线标出预计转调位置，底部波形可以查看整首歌的变化。

调性根据原曲的和声估算。程序按秒汇总音级能量，比较十二个大调和十二个小调。分段至少持续 14 秒，短歌按整首估算。短暂离调可能不会标出，关系大小调、复杂和声或清唱也可能导致误判。没有足够证据时会显示「调性不明确」。

### 双轨演唱对比

先打开参考曲，建议选用分离后的人声轨迹。青色为参考，橙色为自己的演唱。切到伴奏试听时仍保留参考曲线。

- **导入演唱**　选择同一首歌的录音。干声用「原音 · 清唱」，带伴奏的翻唱可选快速或 AI 分离。程序按旋律估算整体时间偏移，适合同一编曲和速度。可用加减按钮每次微调 50 毫秒，或直接输入秒数，正值表示演唱向后移。自动对齐不改变录音速度或音高。
- **实时跟唱**　戴好耳机，定位到想练习的段落，点击「实时跟唱」并允许麦克风权限。跟唱默认请求设备消除外放回声，戴耳机时可关闭以保留原始音色。回声消除只作用于新录音，无法去掉已录进音轨的声音。暂停、跳转、变速或录满 5 分钟会结束本次录音。结束后可保存单独的 WAV。耳机、声卡和麦克风的延迟可用偏移量校正。
- **回放切换**　导入或结束跟唱后，默认「只听自己」。按空格回放，也可以直接点击「只听原曲」「只听自己」或「合听」。播放中切换会保留当前位置，点击演唱名可跳到录音起点。只听自己时，录音播完会暂停，再按播放即可重听。
- **合听**　底部可以选择原曲、人声或伴奏作为参考。合听时参考音量默认设为总音量的 25%，可拖动「合听参考」单独调整。想听自己的歌声配上参考曲的伴奏，就选「伴奏」和「合听」。
- **分离人声与导入原音**　对带伴奏的录音做分离后，默认试听这份录音的分离人声。如果人声被削弱，可切换到「导入原音」听分离前的录音，不影响音高分析。程序会适度提升偏轻的分离人声和跟唱回放音量，保存的跟唱 WAV 保持原始音量。
- **音准统计**　音分差为演唱减去参考，正值表示偏高。统计只计算两轨同时有音高的时间，给出相差不超过 50 音分的比例和平均绝对偏差。不同八度会计入偏差。参考轨的置信度门限会影响统计。

演唱对比仅保留在当前会话。关闭对比、切换参考歌曲或退出前请保存需要的跟唱录音。独立的「实时测音」仍可在没有参考曲时使用。

### MP3 封面与歌词

导入或从曲库重新打开 MP3 时，程序会读取 ID3v2 的 APIC / PIC 封面，优先显示正封面。同步歌词支持 SYLT，以及 USLT、TXXX 中带时间戳的 LRC。没有时间戳的内嵌文本可点「词」查看并标记时间。同批导入的同步歌词文件和已保存的编辑优先于内嵌文本。点击「编辑」可以恢复内嵌歌词，原文件保持不变。

### 导出分轨

macOS 版优先保存在 `~/Downloads/Phonalyze`，不可写时回退至 `~/Library/Application Support/Phonalyze/Exports`。Windows 便携版先尝试程序旁的 `Exports` 文件夹，安装版以及便携目录不可写时使用 `%USERPROFILE%\Downloads\Phonalyze`，仍无法写入时尝试 `%LOCALAPPDATA%\Phonalyze\Exports`。保存成功后显示实际文件路径。已有同名文件时自动编号。

使用「AI 人声分离」或「快速分离」导入后，点击「导出」里的「人声」或「伴奏」保存单轨 WAV。选择「全部分轨」可一次下载包含两个 WAV 的 ZIP。导出使用整首歌的原始时长，试听音量、倍速和循环区间不影响文件。使用原音分析导入的曲目需要先用分离模式重新导入。

### 选择分析模式

| 模式 | 适用素材 | 处理过程 |
| --- | --- | --- |
| AI 人声分离 | 有明显伴奏的歌曲 | 本地 MDX-Net 模型分段提取人声后检测音高，耗时取决于 CPU |
| 快速分离 | 居中演唱的立体声录音 | 无模型，用声道与频谱特征减弱部分伴奏，首次安装默认可用 |
| 原音分析 | 清唱、讲话或单音乐器 | 直接分析原始混音，不生成分轨 |

### 安装 AI 人声分离模型（可选）

「AI 人声分离」需要一份约 67 MB 的 `UVR-MDX-NET-Voc_FT.onnx` 权重文件。安装包和便携包都不包含它；不安装也能使用「快速分离」和「原音分析」。模型只需安装一次，之后可完全离线使用。

**第一步：下载模型**

从本项目 Releases 下载 [UVR-MDX-NET-Voc_FT.onnx](https://github.com/lululu0515/Phonalyze/releases/download/v1.0.0/UVR-MDX-NET-Voc_FT.onnx)（推荐），或从 [UVR 原始模型仓库](https://github.com/TRvlvr/model_repo/releases/tag/all_public_uvr_models) 获取同一份权重。两者内容完全相同，SHA-256 均为 `534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111`。

**第二步：放到正确目录**

把下载的文件放进 `Phonalyze.exe` 所在目录下的 `models` 文件夹，保留文件名 `UVR-MDX-NET-Voc_FT.onnx`，然后重启 Phonalyze：

```
程序目录\
├── Phonalyze.exe
├── Install-Model.ps1
└── models\
    └── UVR-MDX-NET-Voc_FT.onnx   ← 模型放这里
```

| 平台 / 安装方式 | 运行库目录 | 模型完整路径 |
| --- | --- | --- |
| Windows 安装版（默认） | `%LOCALAPPDATA%\Programs\Phonalyze` | `%LOCALAPPDATA%\Programs\Phonalyze\models\UVR-MDX-NET-Voc_FT.onnx` |
| Windows 便携版 | 解压 ZIP 的目录，例如 `D:\Phonalyze` | `D:\Phonalyze\models\UVR-MDX-NET-Voc_FT.onnx` |
| macOS（Apple Silicon） | `Phonalyze.app/Contents/Frameworks` | `~/Library/Application Support/Phonalyze/models/UVR-MDX-NET-Voc_FT.onnx` |

也可以自动安装：Windows 在程序目录中运行 `.\Install-Model.ps1`，macOS 在终端运行 `./packaging/macos/install-model.sh`，脚本会下载到对应 `models` 目录并校验 SHA-256。程序内首次选择「AI 人声分离」时点击「下载并启用」同样可用。

**第三步：启用并校验**

打开 Phonalyze，在顶栏选择「AI 人声分离」，重新导入原文件即可。若下载后想核对文件，在程序目录运行：

```powershell
Get-FileHash .\models\UVR-MDX-NET-Voc_FT.onnx -Algorithm SHA256
```

输出应为 `534B2070FCC7DF514B13EF660DC8CBB328679C2374D04354A5C42BB14ECCE111`。若校验不符，请移走该文件后重新下载。模型版权归原发布方所有，使用和再分发请遵守其条款。

## 读图与练习

- **音高分析**　青绿色是连续音高，紫色块是近似半音。正音分表示高于最近的十二平均律音，负值表示偏低。顶部显示当前音名、基频、MIDI 编号、音分和整曲音域。
- **导航**　滚轮缩放，拖动音高图浏览，点击波形定位。底部波形的浅色方框对应当前视窗。点「全曲」查看旋律整体走向。按住 Shift 拖选片段或分两次点击 A–B 循环练习。支持 0.5 至 2 倍速播放。
- **同步歌词**　按 L 或点「词」切换显示，点歌词栏逐句跳转、编辑或导出 LRC。支持 LRC、带逐字时间标记的增强 LRC、SRT 和 TXT。无时间戳的文本可以逐行打点或均分时间，再以 0.1 秒步长调整整段偏移。软件不自动听写歌词。
- **实时测音**　允许麦克风后，可边唱边看音高。单次最长 5 分钟，结束后可重算、回放和导出。切换曲目或关闭程序前请自行保存录音。
- **音高置信度**　音名上方显示整块音符的平均置信度，未形成音符块的片段显示当前帧的置信度，不代表音准或判断正确的概率。音高轨迹固定显示全曲音域。直接拖动轨迹工具栏的「最低置信度」滑块即可实时过滤，步长 1%，默认 0%。点击「% 标注」在轨迹音名正上方显示音符的平均置信度，标注密集时可放大时间轴查看。门限按整块音符生效。例如标注 87% 的音符在门限 87% 时完整保留，调到 88% 时整块隐藏。门限大于 0% 时仅保留达标音符块及其曲线，统计与 MIDI 同步更新，CSV 保留时间并将隐藏的音高留空。调回 0% 恢复未成块的短滑音。原始音频和频谱不变，调低门限即可恢复。
- **设置与导出**　可调 A4 标准频率、升降号、曲线平滑和低音过滤，按需显示频谱和电平。可导出分析视频 MP4、当前音高图 PNG、逐帧 CSV、近似单旋律 MIDI，以及可用的录音和分轨 WAV。

### 定位一个音

![音高时长分布、常用音符和音分偏差统计](assets/insights.png)

顶部音域与音高分布共用过滤后的稳定音域边界，范围之外的短暂跳音不计入分布。没有稳定音符块时，使用剩余有效帧的范围。「音域统计」按范围内的有效时长加权。主要音域取第 5 至 95 百分位，减少极短的高低音对范围的影响。点击音柱或常用音符可跳到这个音持续最久的位置。音分偏差相对最近的半音计算，滑音和颤音也算在内，不能单独用作演唱评分。

| 操作 | 快捷键 |
| --- | --- |
| 播放或暂停 | 空格 |
| 前后跳转 5 秒 / 0.1 秒 | ← → / Shift + ← → |
| 歌词 / 专注模式 | L / F |
| 单曲循环 / 静音 | R / M |
| 收起菜单、退出专注模式或清除区间 | Esc |
| 帮助 | ? |

## 本地数据与边界

在程序旁新建空文件 `portable.ini` 可使用独立配置。此模式下曲库、设置和歌词保存在同级 `UserData` 文件夹，临时文件保存在 `RuntimeTemp`。请勿分享这两个目录。移走标记并重新启动即可切回系统目录，两个曲库不会自动同步。

- 应用不上传音频、录音或歌词。用户主动选择安装模型时才会向 GitHub 请求模型文件。WebView2 运行时由系统管理。
- 默认在本机曲库缓存导入文件副本、分析结果和可用的人声轨。Windows 桌面端的曲库、歌词、进度和偏好位于 `%LOCALAPPDATA%\Phonalyze\WebView`（带有 `portable.ini` 的便携版使用程序旁的 `UserData` 目录）；macOS 桌面端由系统 WebKit 持久化于 `~/Library/WebKit/io.github.lululu0515.phonalyze`。关闭「导入后保存在本地曲库」后，新导入的单曲和配套歌词仅留在当前会话。曲库中移除歌曲不会删除原始文件。卸载程序会保留用户数据和另行下载的模型。
- 每个时刻估计一个主导音高。和声、强混响、居中的乐器和失真可能造成漏检、误检或八度跳变。提取的人声为单声道，伴奏由原声道减去该人声估算。分轨可能有残留和相位伪影。
- 导入文件会解码到内存。送入 Rust 的 PCM 上限为 512 MiB，长录音建议分段。检测的目标基频约为 58 至 1250 Hz，分析步长 16 ms。低音过滤会影响音域统计和导出，曲线平滑用于显示。

## 开发与构建

Windows x64 构建需要 Rust stable 的 MSVC 工具链、Visual Studio C++ 构建工具、Windows SDK、Node.js 22 或更高版本、WebView2 和 PowerShell。前端无 npm 依赖。

```powershell
node build.cjs
cargo build --release --locked --bin Phonalyze
.\target\release\Phonalyze.exe
```

`build.cjs` 将 HTML、CSS 和 JavaScript 打成 `Phonalyze.html`，Rust 在编译时嵌入它。修改界面后需要重新执行该步骤。也可以用桌面浏览器打开这个单文件体验 JavaScript 版的音高分析，Rust 和人声分离需要桌面程序。

```powershell
node --test tests/*.test.cjs
cargo test --release --locked
cargo clippy --release --locked --all-targets -- -D warnings
cargo run --release --locked --features smoke --bin Phonalyze
```

最后一条命令在独立的临时 WebView2 目录中验证导入、播放、统计、歌词、曲库、视频预览、生成与取消。若 `target\release` 下同时有运行库和有效模型，也会测试 AI 分离。带 `smoke` 特性的构建仅用于测试。

若要用本地 MP3 验证完整视频流程，可在运行 `smoke` 前将环境变量 `PHONALYZE_VIDEO_TEST` 设为文件的绝对路径。可选的 `PHONALYZE_VIDEO_CLIP` 接受起止秒数组，如 `[67.4,124.4]`。该测试从视频制作页导入歌曲，设置 100 Hz 低音过滤，生成全曲横屏版和指定的竖屏片段，在控制台打印输出路径。测试使用临时目录，不会将音频写入公开构建。

### 生成发布包

Windows x64：
```powershell
.\packaging\release.ps1
```

脚本构建正式版，按需获取并校验 ONNX Runtime 1.23.2 和 NSIS 3.13，生成依赖声明、当前用户安装包、便携 ZIP 和 SHA-256 清单。输出目录为 `dist`。公开包通过文件清单构建，排除本地模型和测试媒体。

macOS Apple Silicon（`aarch64-apple-darwin`，需在 macOS 14+ 与 Xcode Command Line Tools、Rust stable、Node.js 22+ 环境下运行）：
```bash
node build.cjs
node --test tests/*.test.cjs
cargo test --release --locked
cargo clippy --release --locked --all-targets -- -D warnings
cargo run --release --locked --features smoke --bin Phonalyze
./packaging/macos/release.sh
```

`release.sh` 会自动下载并校验 `onnxruntime-osx-arm64-1.23.2.tgz`，生成 macOS 依赖声明，组装 `dist/Phonalyze.app`，产出 `dist/Phonalyze-macOS-arm64.dmg`、`dist/Phonalyze-macOS-arm64.zip` 及 `dist/SHA256SUMS-macOS.txt`（可通过 `CODESIGN_IDENTITY` 指定开发者证书，默认 ad-hoc 签名）。

- `src/main.rs` 与 `src/platform.rs` 管理 Windows / macOS 窗口、WebView2 / WKWebView、原生菜单栏、进度与取消。界面通过进程内协议分块传输二进制 PCM，无需监听本机端口。
- `src/aac.rs` 封装 macOS 系统 `AudioToolbox` AAC-LC 兜底编码与 ESDS 配置提取，保证 macOS 14/15 无 FFmpeg 导出音画同步的 MP4。
- `src/pitch.rs` 进行并行频谱分析、谐波候选选择和跨帧跟踪。`src/separate.rs` 与 `src/mdx.rs` 分别处理快速分离和 ONNX 推理。
- `src/chroma.rs` 提取原曲音级特征，`tonality.js` 估算调性变化，`duet.js` 处理双轨对齐、跟唱和试听。
- `roll.js`、`spectrogram.js` 和 `insights.js` 负责音高图、分块频谱和音域统计。`studio.js` 管理任务与曲库，`lyrics.js` 管理歌词。
- `video-studio.js` 实现独立的预览和选段工作区，`video.js` 管理任务。`video-scene.js` 为预览和成片绘制相同的画面。`video-worker.js` 在后台按音频时钟编码，`mp4.js` 构建 MP4 索引，`src/movie.rs` 负责分块保存、取消与重名保护。

## 许可与致谢

Phonalyze 的原创代码、图形和原创练习曲《暮色回声》采用 [MIT 许可](LICENSE)。本地演示曲《爱我还是他》和《孤独娱乐》的录音、封面和歌词归相应权利人所有，不在本项目的 MIT 许可范围内。交互设计参考了 [VocalPitchLab](https://github.com/Atal1a/VocalPitchLab/releases/tag/v1.3.0) 等音高分析工具的使用场景，界面与音高算法独立实现。

Rust 依赖、WebView2 加载器与 [ONNX Runtime](https://github.com/microsoft/onnxruntime/releases/tag/v1.23.2) 的许可和声明见发布包内的 `THIRD-PARTY.txt`、`ONNX-LICENSE.txt` 和 `ONNX-NOTICES.txt`。外部模型的使用和再分发请遵守其发布方条款。
