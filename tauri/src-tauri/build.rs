fn main() {
    // Build date for Settings › About (YYYY-MM-DD, UTC).
    let days =
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() / 86_400).unwrap_or(0)
            as i64;
    let (y, m, d) = civil_from_days(days);
    println!("cargo:rustc-env=CHRONO_BUILD_DATE={y:04}-{m:02}-{d:02}");
    // The commit it was built from, with "-dirty" for uncommitted changes, so every build
    // (and every crash report) names its source (audit 2026-11-21, H-02).
    println!("cargo:rustc-env=CHRONO_COMMIT={}", commit());
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=../ui");
    println!("cargo:rerun-if-changed=src");
    println!("cargo:rerun-if-changed=../../.git/HEAD");
    println!("cargo:rerun-if-changed=../../.git/index");
    // Every command the page may call, read from `generate_handler!` in src/lib.rs so there is
    // one list. Tauri then refuses any other app command, not just plugin and core ones
    // (audit 2026-11-24, A-14); capabilities/main.json grants them through "default".
    let commands = app_commands();
    let permissions: Vec<String> = commands.iter().map(|c| format!("\"allow-{}\"", c.replace('_', "-"))).collect();
    std::fs::create_dir_all("permissions").expect("permissions folder");
    let default = format!(
        "# Written by build.rs from generate_handler! in src/lib.rs. Do not edit.
[default]
description = \"Every command Chronus's page calls.\"
permissions = [{}]
",
        permissions.join(", ")
    );
    if std::fs::read_to_string("permissions/default.toml").ok().as_deref() != Some(default.as_str()) {
        std::fs::write("permissions/default.toml", default).expect("permissions/default.toml");
    }
    let commands: &'static [&'static str] =
        Box::leak(commands.into_iter().map(|c| &*Box::leak(c.into_boxed_str())).collect::<Vec<_>>().into_boxed_slice());
    // The Windows app manifest (Common Controls 6) goes in through the linker for every target,
    // not as Tauri's resource, which reaches only the app: a unit-test binary that links the
    // dialog code (TaskDialogIndirect) otherwise fails to start with STATUS_ENTRYPOINT_NOT_FOUND.
    let msvc = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    let mut attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands));
    if msvc {
        let manifest =
            std::path::Path::new("windows-app-manifest.xml").canonicalize().expect("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed=windows-app-manifest.xml");
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
        attributes = attributes.windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
    }
    tauri_build::try_build(attributes).expect("tauri build")
}

/// The command names inside `tauri::generate_handler![...]` in src/lib.rs.
fn app_commands() -> Vec<String> {
    let source = std::fs::read_to_string("src/lib.rs").expect("src/lib.rs");
    let start =
        source.find("generate_handler![").expect("generate_handler! in src/lib.rs") + "generate_handler![".len();
    let end = start + source[start..].find(']').expect("end of generate_handler!");
    let commands: Vec<String> = source[start..end]
        .split(',')
        .map(|item| item.trim().rsplit("::").next().unwrap_or_default().to_string())
        .filter(|name| !name.is_empty())
        .collect();
    assert!(commands.len() > 10, "found only {} commands in generate_handler!", commands.len());
    commands
}

fn commit() -> String {
    let git = |args: &[&str]| {
        std::process::Command::new("git")
            .args(args)
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
    };
    match git(&["rev-parse", "--short=8", "HEAD"]) {
        Some(hash) if !hash.is_empty() => {
            let dirty = git(&["status", "--porcelain", "--untracked-files=no"]).is_some_and(|s| !s.is_empty());
            if dirty {
                format!("{hash}-dirty")
            } else {
                hash
            }
        }
        _ => "unknown".to_string(),
    }
}

// Howard Hinnant's days-to-civil conversion.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}
