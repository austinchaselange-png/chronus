//! Windows helpers: DPAPI (replaces Electron's safeStorage) and the shell.

use base64::Engine;

#[cfg(windows)]
mod imp {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    /// `entropy`: extra bytes mixed into the key. They stop a plain DPAPI call by another
    /// program from decrypting Chronus's sign-ins by accident, but they are not a secret: they
    /// are in the source and the exe, so any program running as you can still decrypt them.
    /// That is how DPAPI works; it protects against other Windows users and copies of the
    /// files taken off this PC (audit 2026-11-27, B-14).
    fn run(input: &[u8], protect: bool, entropy: Option<&[u8]>) -> Result<Vec<u8>, String> {
        let data_in = CRYPT_INTEGER_BLOB { cbData: input.len() as u32, pbData: input.as_ptr() as *mut u8 };
        let mut data_out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        let extra = entropy.map(|e| CRYPT_INTEGER_BLOB { cbData: e.len() as u32, pbData: e.as_ptr() as *mut u8 });
        let extra_ptr = extra.as_ref().map_or(null(), |e| e as *const CRYPT_INTEGER_BLOB);
        // SAFETY: every blob is valid for the call; the output is freed with LocalFree below.
        let ok = unsafe {
            if protect {
                CryptProtectData(&data_in, null(), extra_ptr, null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut data_out)
            } else {
                CryptUnprotectData(
                    &data_in,
                    null_mut(),
                    extra_ptr,
                    null(),
                    null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut data_out,
                )
            }
        };
        if ok == 0 {
            return Err("This computer cannot encrypt the Google sign-in, so Chronus will not store it.".into());
        }
        // SAFETY: on success the API returns cbData bytes at pbData.
        let bytes = unsafe { std::slice::from_raw_parts(data_out.pbData, data_out.cbData as usize).to_vec() };
        unsafe { LocalFree(data_out.pbData as _) };
        Ok(bytes)
    }

    pub fn protect(input: &[u8], entropy: Option<&[u8]>) -> Result<Vec<u8>, String> {
        run(input, true, entropy)
    }
    pub fn unprotect(input: &[u8], entropy: Option<&[u8]>) -> Result<Vec<u8>, String> {
        run(input, false, entropy)
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Electron's showMessageBox on Windows: a TaskDialog with the message as
    /// the main instruction, the detail as content, custom push buttons, a
    /// default button and a cancel button (Esc and the close box). Loaded at
    /// run time so a process without the Common Controls 6 manifest still works.
    #[allow(clippy::too_many_arguments)]
    pub fn message_box(
        parent: isize,
        kind: super::Kind,
        title: &str,
        message: &str,
        detail: &str,
        buttons: &[&str],
        default_id: usize,
        cancel_id: usize,
    ) -> usize {
        use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
        use windows_sys::Win32::UI::Controls::{
            TASKDIALOGCONFIG, TASKDIALOG_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION, TDF_POSITION_RELATIVE_TO_WINDOW,
            TD_ERROR_ICON, TD_INFORMATION_ICON, TD_WARNING_ICON,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            MessageBoxW, IDCANCEL, MB_ICONERROR, MB_ICONINFORMATION, MB_ICONWARNING, MB_OK,
        };
        type TaskDialogIndirect =
            unsafe extern "system" fn(*const TASKDIALOGCONFIG, *mut i32, *mut i32, *mut i32) -> i32;

        let (title_w, message_w, detail_w) = (wide(title), wide(message), wide(detail));
        let labels: Vec<Vec<u16>> = buttons.iter().map(|b| wide(b)).collect();
        let button_defs: Vec<TASKDIALOG_BUTTON> = labels
            .iter()
            .enumerate()
            .map(|(i, l)| TASKDIALOG_BUTTON { nButtonID: 100 + i as i32, pszButtonText: l.as_ptr() })
            .collect();
        let icon = match kind {
            super::Kind::Error => TD_ERROR_ICON,
            super::Kind::Warning => TD_WARNING_ICON,
            super::Kind::Info | super::Kind::Question => TD_INFORMATION_ICON,
        };
        // SAFETY: comctl32 is a system DLL; the symbol is checked before use and
        // every pointer in the config outlives the call.
        unsafe {
            let library = LoadLibraryW(wide("comctl32.dll").as_ptr());
            let proc =
                if library.is_null() { None } else { GetProcAddress(library, c"TaskDialogIndirect".as_ptr().cast()) };
            if let Some(proc) = proc {
                let task_dialog: TaskDialogIndirect = std::mem::transmute(proc);
                let mut config: TASKDIALOGCONFIG = std::mem::zeroed();
                config.cbSize = std::mem::size_of::<TASKDIALOGCONFIG>() as u32;
                config.hwndParent = parent as _;
                config.dwFlags =
                    TDF_ALLOW_DIALOG_CANCELLATION | if parent != 0 { TDF_POSITION_RELATIVE_TO_WINDOW } else { 0 };
                config.pszWindowTitle = title_w.as_ptr();
                config.Anonymous1.pszMainIcon = icon;
                config.pszMainInstruction = message_w.as_ptr();
                if !detail.is_empty() {
                    config.pszContent = detail_w.as_ptr();
                }
                config.cButtons = button_defs.len() as u32;
                config.pButtons = button_defs.as_ptr();
                config.nDefaultButton = 100 + default_id as i32;
                let mut pressed = 0i32;
                if task_dialog(&config, &mut pressed, null_mut(), null_mut()) == 0 {
                    return if pressed == IDCANCEL {
                        cancel_id
                    } else if pressed >= 100 {
                        (pressed - 100) as usize
                    } else {
                        cancel_id
                    };
                }
            }
            let text = wide(&if detail.is_empty() { message.to_string() } else { format!("{message}\n\n{detail}") });
            let flags = MB_OK
                | match kind {
                    super::Kind::Error => MB_ICONERROR,
                    super::Kind::Warning => MB_ICONWARNING,
                    _ => MB_ICONINFORMATION,
                };
            MessageBoxW(parent as _, text.as_ptr(), title_w.as_ptr(), flags);
            cancel_id
        }
    }

    pub fn shell_open(target: &str) -> Result<(), String> {
        let wide: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
        let verb: Vec<u16> = "open\0".encode_utf16().collect();
        // SAFETY: null-terminated UTF-16 strings that outlive the call.
        let result = unsafe { ShellExecuteW(null_mut(), verb.as_ptr(), wide.as_ptr(), null(), null(), SW_SHOWNORMAL) };
        if (result as isize) <= 32 {
            return Err(format!("Windows could not open {target}."));
        }
        Ok(())
    }
}

#[derive(Clone, Copy)]
pub enum Kind {
    Error,
    Warning,
    Info,
    Question,
}

/// Shows a modal message box and returns the index of the button pressed.
#[allow(clippy::too_many_arguments)]
pub fn message_box(
    parent: isize,
    kind: Kind,
    title: &str,
    message: &str,
    detail: &str,
    buttons: &[&str],
    default_id: usize,
    cancel_id: usize,
) -> usize {
    imp::message_box(parent, kind, title, message, detail, buttons, default_id, cancel_id)
}

#[cfg(not(windows))]
mod imp {
    pub fn message_box(
        _: isize,
        _: super::Kind,
        _: &str,
        _: &str,
        _: &str,
        _: &[&str],
        _: usize,
        cancel_id: usize,
    ) -> usize {
        cancel_id
    }
    pub fn protect(_: &[u8], _: Option<&[u8]>) -> Result<Vec<u8>, String> {
        Err("This computer cannot encrypt the Google sign-in, so Chronus will not store it.".into())
    }
    pub fn unprotect(_: &[u8], _: Option<&[u8]>) -> Result<Vec<u8>, String> {
        Err("This computer cannot encrypt the Google sign-in, so Chronus will not store it.".into())
    }
    pub fn shell_open(target: &str) -> Result<(), String> {
        std::process::Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" })
            .arg(target)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

/// 1.0.2 and earlier: plain DPAPI. Still read, never written.
const PREFIX: &str = "dpapi:";
/// 1.0.3 and later: DPAPI with Chronus's own entropy.
const PREFIX2: &str = "dpapi2:";
const ENTROPY: &[u8] = b"Chronus/com.chasecoyne.chrono/sign-in/v2";

pub fn encrypt(value: &str) -> Result<String, String> {
    let bytes = imp::protect(value.as_bytes(), Some(ENTROPY))?;
    Ok(format!("{PREFIX2}{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// Values written by Electron's safeStorage (no prefix) cannot be read here;
/// the caller treats that like a sign-in saved on another computer.
pub fn decrypt(value: &str) -> Result<String, String> {
    let (encoded, entropy) = match (value.strip_prefix(PREFIX2), value.strip_prefix(PREFIX)) {
        (Some(e), _) => (e, Some(ENTROPY)),
        (None, Some(e)) => (e, None),
        _ => return Err("Saved with a different Chronus build.".into()),
    };
    let bytes = base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|e| e.to_string())?;
    String::from_utf8(imp::unprotect(&bytes, entropy)?).map_err(|e| e.to_string())
}

/// Encrypts arbitrary bytes the same way (the Calendar cache).
pub fn encrypt_bytes(value: &[u8]) -> Result<Vec<u8>, String> {
    let bytes = imp::protect(value, Some(ENTROPY))?;
    Ok(format!("{PREFIX2}{}", base64::engine::general_purpose::STANDARD.encode(bytes)).into_bytes())
}

/// Reads what `encrypt_bytes` wrote; anything else is returned as is (older plain files).
pub fn decrypt_bytes(value: &[u8]) -> Result<Vec<u8>, String> {
    match value.strip_prefix(PREFIX2.as_bytes()) {
        Some(encoded) => {
            let bytes =
                base64::engine::general_purpose::STANDARD.decode(encoded.trim_ascii()).map_err(|e| e.to_string())?;
            imp::unprotect(&bytes, Some(ENTROPY))
        }
        None => Ok(value.to_vec()),
    }
}

/// Bytes this account can still write on the drive holding `path`, if Windows says.
#[cfg(windows)]
pub fn free_bytes(path: &std::path::Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let mut free = 0u64;
    // SAFETY: a NUL-terminated wide string and an out pointer that live for the call; the
    // other two out pointers may be null.
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
    (ok != 0).then_some(free)
}

#[cfg(not(windows))]
pub fn free_bytes(_path: &std::path::Path) -> Option<u64> {
    None
}

pub fn open_path(path: &std::path::Path) -> Result<(), String> {
    imp::shell_open(&path.to_string_lossy())
}

/// Opens a to-do or list in the Things 3 app (its things:/// link scheme).
/// Only "show" links with a plain id are allowed.
pub fn open_things(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("That isn't a Things item.".into());
    }
    imp::shell_open(&format!("things:///show?id={id}"))
}

pub fn open_url(url: &str) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("Only https links can be opened.".into());
    }
    imp::shell_open(url)
}
