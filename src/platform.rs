//! Platform-specific paths, native menus, startup error alerts, and file reveal helpers.
use std::{
    env, io,
    path::{Path, PathBuf},
};

#[derive(Clone)]
pub struct AppPaths {
    exe: PathBuf,
    exe_dir: PathBuf,
}

impl AppPaths {
    pub fn current() -> io::Result<Self> {
        let exe = env::current_exe()?;
        let exe_dir = exe
            .parent()
            .ok_or_else(|| io::Error::other("无法确定程序目录"))?
            .to_owned();
        Ok(Self { exe, exe_dir })
    }

    pub fn exe_dir(&self) -> &Path {
        &self.exe_dir
    }

    pub fn export_roots(&self, smoke: bool) -> Vec<PathBuf> {
        let mut roots = Vec::new();
        if smoke {
            // A regular file cannot be used as a directory. Exercise fallback on every export.
            roots.push(self.exe.join("Exports"));
            roots.push(env::temp_dir().join(format!("Phonalyze-test-{}", std::process::id())));
            return roots;
        }
        #[cfg(windows)]
        {
            if self.exe_dir.join("portable.ini").is_file() {
                roots.push(self.exe_dir.join("Exports"));
            }
            if let Some(dir) = env::var_os("USERPROFILE") {
                roots.push(PathBuf::from(dir).join("Downloads/Phonalyze"));
            }
            if let Some(dir) = env::var_os("LOCALAPPDATA") {
                roots.push(PathBuf::from(dir).join("Phonalyze/Exports"));
            }
        }
        #[cfg(target_os = "macos")]
        {
            if let Some(home) = env::var_os("HOME") {
                let home = PathBuf::from(home);
                roots.push(home.join("Downloads/Phonalyze"));
                roots.push(home.join("Library/Application Support/Phonalyze/Exports"));
            }
        }
        roots
    }

    #[cfg(not(feature = "smoke"))]
    pub fn startup_log_path(&self) -> Option<PathBuf> {
        #[cfg(windows)]
        {
            Some(self.exe.with_file_name("startup-error.log"))
        }
        #[cfg(target_os = "macos")]
        {
            let dir = PathBuf::from(env::var_os("HOME")?).join("Library/Logs/Phonalyze");
            let _ = std::fs::create_dir_all(&dir);
            Some(dir.join("startup-error.log"))
        }
    }
}

pub fn platform_name() -> &'static str {
    #[cfg(windows)]
    {
        "windows"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
}

#[cfg(target_os = "macos")]
pub fn install_macos_menu() {
    use objc2::{runtime::Sel, sel, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSEventModifierFlags, NSMenu, NSMenuItem};
    use objc2_foundation::NSString;

    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };

    let add_item = |menu: &NSMenu,
                    title: &str,
                    action: Sel,
                    key: &str,
                    mods: Option<NSEventModifierFlags>| {
        // SAFETY: Selectors are standard AppKit First Responder / NSApplication actions.
        let item = unsafe {
            NSMenuItem::initWithTitle_action_keyEquivalent(
                mtm.alloc(),
                &NSString::from_str(title),
                Some(action),
                &NSString::from_str(key),
            )
        };
        if let Some(mask) = mods {
            item.setKeyEquivalentModifierMask(mask);
        }
        menu.addItem(&item);
    };

    let attach_submenu = |menubar: &NSMenu, submenu: &NSMenu| {
        // SAFETY: Nil action with empty title is the standard top-level menu holder.
        let holder = unsafe {
            NSMenuItem::initWithTitle_action_keyEquivalent(
                mtm.alloc(),
                &NSString::from_str(""),
                None,
                &NSString::from_str(""),
            )
        };
        holder.setSubmenu(Some(submenu));
        menubar.addItem(&holder);
    };

    let menubar = NSMenu::initWithTitle(mtm.alloc(), &NSString::from_str(""));

    // App menu: About, Hide, Hide Others, Show All, Quit.
    let app_menu = NSMenu::initWithTitle(mtm.alloc(), &NSString::from_str("Phonalyze"));
    add_item(
        &app_menu,
        "关于 Phonalyze",
        sel!(orderFrontStandardAboutPanel:),
        "",
        None,
    );
    app_menu.addItem(&NSMenuItem::separatorItem(mtm));
    add_item(&app_menu, "隐藏 Phonalyze", sel!(hide:), "h", None);
    add_item(
        &app_menu,
        "隐藏其他",
        sel!(hideOtherApplications:),
        "h",
        Some(NSEventModifierFlags::Command | NSEventModifierFlags::Option),
    );
    add_item(&app_menu, "全部显示", sel!(unhideAllApplications:), "", None);
    app_menu.addItem(&NSMenuItem::separatorItem(mtm));
    add_item(&app_menu, "退出 Phonalyze", sel!(terminate:), "q", None);
    attach_submenu(&menubar, &app_menu);

    // Edit menu: required so Cmd+C / Cmd+V / Cmd+X / Cmd+A / Cmd+Z work inside WKWebView.
    let edit_menu = NSMenu::initWithTitle(mtm.alloc(), &NSString::from_str("编辑"));
    add_item(&edit_menu, "撤销", sel!(undo:), "z", None);
    add_item(
        &edit_menu,
        "重做",
        sel!(redo:),
        "z",
        Some(NSEventModifierFlags::Command | NSEventModifierFlags::Shift),
    );
    edit_menu.addItem(&NSMenuItem::separatorItem(mtm));
    add_item(&edit_menu, "剪切", sel!(cut:), "x", None);
    add_item(&edit_menu, "拷贝", sel!(copy:), "c", None);
    add_item(&edit_menu, "粘贴", sel!(paste:), "v", None);
    add_item(&edit_menu, "全选", sel!(selectAll:), "a", None);
    attach_submenu(&menubar, &edit_menu);

    // Window menu: Minimize, Zoom, Close.
    let window_menu = NSMenu::initWithTitle(mtm.alloc(), &NSString::from_str("窗口"));
    add_item(&window_menu, "最小化", sel!(performMiniaturize:), "m", None);
    add_item(&window_menu, "缩放", sel!(performZoom:), "", None);
    window_menu.addItem(&NSMenuItem::separatorItem(mtm));
    add_item(&window_menu, "关闭窗口", sel!(performClose:), "w", None);
    attach_submenu(&menubar, &window_menu);

    let app = NSApplication::sharedApplication(mtm);
    app.setMainMenu(Some(&menubar));
    app.setWindowsMenu(Some(&window_menu));
}

#[cfg(all(windows, not(feature = "smoke")))]
pub fn startup_error(error: &dyn std::error::Error) {
    if let Ok(paths) = AppPaths::current() {
        if let Some(log) = paths.startup_log_path() {
            let _ = std::fs::write(log, format!("{error:?}"));
        }
    }
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            owner: *mut std::ffi::c_void,
            text: *const u16,
            caption: *const u16,
            style: u32,
        ) -> i32;
    }
    const MB_ICONERROR: u32 = 0x10;
    let message = format!(
        "请检查 Microsoft Edge WebView2 运行时是否已安装，必要时修复或重新安装后重试。\n\n{error}"
    );
    let text: Vec<_> = message.encode_utf16().chain([0]).collect();
    let title: Vec<_> = "Phonalyze 无法启动".encode_utf16().chain([0]).collect();
    // SAFETY: Both UTF-16 buffers are NUL-terminated and remain alive
    // through this synchronous call. A parentless message box is valid.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_ICONERROR,
        );
    }
}

#[cfg(all(target_os = "macos", not(feature = "smoke")))]
pub fn startup_error(error: &dyn std::error::Error) {
    use std::{ffi::c_void, ptr::null};

    if let Ok(paths) = AppPaths::current() {
        if let Some(log) = paths.startup_log_path() {
            let _ = std::fs::write(log, format!("{error:?}"));
        }
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithBytes(
            alloc: *const c_void,
            bytes: *const u8,
            num_bytes: isize,
            encoding: u32,
            is_external: u8,
        ) -> *const c_void;
        fn CFRelease(cf: *const c_void);
        fn CFUserNotificationDisplayAlert(
            timeout: f64,
            flags: usize,
            icon_url: *const c_void,
            sound_url: *const c_void,
            localization_url: *const c_void,
            alert_header: *const c_void,
            alert_message: *const c_void,
            default_button_title: *const c_void,
            alternate_button_title: *const c_void,
            other_button_title: *const c_void,
            response_flags: *mut usize,
        ) -> i32;
    }
    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_CF_USER_NOTIFICATION_STOP_ALERT_LEVEL: usize = 0;

    let make_cf = |s: &str| unsafe {
        CFStringCreateWithBytes(
            null(),
            s.as_ptr(),
            s.len() as isize,
            K_CF_STRING_ENCODING_UTF8,
            0,
        )
    };
    let header = make_cf("Phonalyze 无法启动");
    let body = format!(
        "请确认系统版本为 macOS 14 或更高，并关闭其他 Phonalyze 窗口后重试。\n\n{error}"
    );
    let message = make_cf(&body);
    let ok = make_cf("好");
    let mut response = 0usize;
    // SAFETY: CFUserNotificationDisplayAlert is thread-safe (safe to call from
    // the background startup watchdog thread as well as main) and accepts NULL
    // for optional URL/button arguments. All created CFStrings are released below.
    unsafe {
        if !header.is_null() && !message.is_null() && !ok.is_null() {
            CFUserNotificationDisplayAlert(
                0.0,
                K_CF_USER_NOTIFICATION_STOP_ALERT_LEVEL,
                null(),
                null(),
                null(),
                header,
                message,
                ok,
                null(),
                null(),
                &mut response,
            );
        }
        if !header.is_null() {
            CFRelease(header);
        }
        if !message.is_null() {
            CFRelease(message);
        }
        if !ok.is_null() {
            CFRelease(ok);
        }
    }
}

#[cfg(windows)]
pub fn reveal_export(path: &Path, folder: &Path) -> Result<(), String> {
    use std::{ffi::c_void, os::windows::ffi::OsStrExt, ptr::null_mut};
    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(reserved: *mut c_void, flags: u32) -> i32;
        fn CoUninitialize();
        fn CoTaskMemFree(ptr: *mut c_void);
    }
    #[link(name = "shell32")]
    extern "system" {
        fn SHParseDisplayName(
            name: *const u16,
            ctx: *mut c_void,
            item: *mut *mut c_void,
            attrs: u32,
            out: *mut u32,
        ) -> i32;
        fn SHOpenFolderAndSelectItems(
            item: *const c_void,
            count: u32,
            children: *const *const c_void,
            flags: u32,
        ) -> i32;
        fn ShellExecuteW(
            hwnd: *mut c_void,
            verb: *const u16,
            file: *const u16,
            args: *const u16,
            cwd: *const u16,
            show: i32,
        ) -> isize;
    }
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let file = wide(path);
    let dir = wide(folder);
    // SAFETY: buffers stay alive through each synchronous call. Release the
    // shell PIDL and balance both S_OK and S_FALSE on this same thread.
    let hr = unsafe {
        let init = CoInitializeEx(null_mut(), 2 /* COINIT_APARTMENTTHREADED */);
        if init < 0 {
            return Err(format!(
                "无法打开视频目录（0x{init:08X}），请点击「复制路径」手动定位"
            ));
        }
        let mut item = null_mut();
        let mut hr = SHParseDisplayName(file.as_ptr(), null_mut(), &mut item, 0, null_mut());
        if hr >= 0 {
            // With zero children the absolute PIDL identifies the file to select.
            hr = SHOpenFolderAndSelectItems(item, 0, std::ptr::null(), 0);
            CoTaskMemFree(item);
        }
        // The video may have been renamed or moved after export.
        if hr < 0
            && ShellExecuteW(
                null_mut(),
                std::ptr::null(),
                dir.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            ) > 32
        {
            hr = 0;
        }
        CoUninitialize();
        hr
    };
    if hr < 0 {
        Err(format!(
            "无法打开视频目录（0x{hr:08X}），请点击「复制路径」手动定位"
        ))
    } else {
        Ok(())
    }
}

#[cfg(target_os = "macos")]
pub fn reveal_export(path: &Path, folder: &Path) -> Result<(), String> {
    use std::process::Command;

    if path.exists() {
        if let Ok(status) = Command::new("/usr/bin/open").arg("-R").arg(path).status() {
            if status.success() {
                return Ok(());
            }
        }
    }
    let status = Command::new("/usr/bin/open")
        .arg(folder)
        .status()
        .map_err(|e| format!("无法打开视频目录（{e}），请点击「复制路径」手动定位"))?;
    if status.success() {
        Ok(())
    } else {
        Err("无法打开视频目录，请点击「复制路径」手动定位".into())
    }
}
