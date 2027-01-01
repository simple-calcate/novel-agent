//! Update application binaries only. Never unpack archive paths to disk or
//! replace examples, manuscripts, extensions, preferences or user-edited files.
use super::manifest::{Platform, invalid};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::Path,
    process::Command,
};
use yanzhou_engine::{Fault, Result};

#[cfg(target_os = "windows")]
const RUNTIME: &[&str] = &["WebView2Loader.dll", "yz-data.exe", "yanzhou.exe"];
#[cfg(target_os = "linux")]
const RUNTIME: &[&str] = &["yz-data", "yanzhou"];
const LIMIT: u64 = 192 * 1024 * 1024;
const STAGE_PREFIX: &str = ".yanzhou-upgrade-";
const STAGE_SUFFIX: usize = 12;

pub(super) fn platform() -> Result<Platform> {
    if !cfg!(target_arch = "x86_64") {
        return Err(invalid());
    }
    #[cfg(target_os = "windows")]
    {
        // The Tauri bundler patches this marker only inside the installer.
        // Files beside a portable copy may belong to a different program.
        match tauri::utils::platform::bundle_type() {
            Some(tauri::utils::config::BundleType::Nsis) => Ok(Platform::Windows),
            None => Ok(Platform::Portable),
            _ => Err(invalid()),
        }
    }
    #[cfg(target_os = "linux")]
    Ok(Platform::Linux)
}

fn copy_runtime(staging: &Path, leaf: &str, size: u64, mut contents: impl Read) -> Result<()> {
    if !RUNTIME.contains(&leaf) {
        return Ok(());
    }
    if !(64..=LIMIT).contains(&size) {
        return Err(invalid());
    }
    let mut header = [0; 64];
    contents.read_exact(&mut header)?;
    #[cfg(target_os = "linux")]
    if &header[..6] != b"\x7fELF\x02\x01" || header[18..20] != [62, 0] {
        return Err(invalid());
    }
    #[cfg(target_os = "windows")]
    if &header[..2] != b"MZ" {
        return Err(invalid());
    }
    let mut dest = File::create_new(staging.join(leaf))?;
    dest.write_all(&header)?;
    if io::copy(&mut contents.take(size - 63), &mut dest)? != size - 64 {
        return Err(invalid());
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        dest.set_permissions(fs::Permissions::from_mode(0o755))?;
    }
    dest.sync_all()?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn extract(file: File, dir: &Path) -> Result<()> {
    let decoder = flate2::read::GzDecoder::new(file).take(2 * LIMIT + 1024 * 1024);
    let mut archive = tar::Archive::new(decoder);
    for entry in archive.entries()? {
        let entry = entry?;
        let path = entry.path()?.into_owned();
        let leaf = path
            .strip_prefix("yanzhou-linux-x86_64")
            .map_err(|_| invalid())?
            .to_str()
            .ok_or_else(invalid)?;
        if !entry.header().entry_type().is_file()
            || leaf.split('/').any(|s| matches!(s, "." | ".." | ""))
        {
            return Err(invalid());
        }
        copy_runtime(dir, leaf, entry.size(), entry)?;
    }
    Ok(())
}
#[cfg(target_os = "windows")]
fn extract(file: File, dir: &Path) -> Result<()> {
    let mut zip = zip::ZipArchive::new(file).map_err(|_| invalid())?;
    if zip.len() > 48 {
        return Err(invalid());
    }
    for i in 0..zip.len() {
        let entry = zip.by_index(i).map_err(|_| invalid())?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().replace('\\', "/");
        let leaf = name
            .strip_prefix("yanzhou-windows-x64/")
            .ok_or_else(invalid)?;
        if !entry.is_file() || leaf.split('/').any(|s| matches!(s, "." | ".." | "")) {
            return Err(invalid());
        }
        copy_runtime(dir, leaf, entry.size(), entry)?;
    }
    Ok(())
}

fn replace(dir: &Path, staging: &Path, launch: impl FnOnce() -> io::Result<()>) -> Result<()> {
    let old = staging.join("previous");
    fs::create_dir(&old)?;
    let mut files = vec![];
    for &name in RUNTIME {
        let incoming = staging.join(name);
        // MSVC packages have a statically linked WebView loader.
        if name == "WebView2Loader.dll" && !incoming.exists() {
            continue;
        }
        if !incoming.is_file() {
            return Err(invalid());
        }
        let path = dir.join(name);
        if path.try_exists()? {
            if !path.symlink_metadata()?.is_file() {
                return Err(invalid());
            }
        } else if name != "WebView2Loader.dll" {
            return Err(invalid());
        }
        files.push(name);
    }
    let mut changed = vec![];
    let attempt = (|| -> io::Result<()> {
        for name in files {
            let path = dir.join(name);
            let present = path.try_exists()?;
            if present {
                // Linux can switch a running binary atomically. Windows allows
                // a running image to be renamed, not directly overwritten.
                #[cfg(target_os = "linux")]
                fs::hard_link(&path, old.join(name))?;
                #[cfg(target_os = "windows")]
                fs::rename(&path, old.join(name))?;
            }
            changed.push((name, present));
            fs::rename(staging.join(name), &path)?;
        }
        launch()
    })();
    if let Err(e) = attempt {
        let mut incomplete = false;
        for (name, present) in changed.into_iter().rev() {
            let restored = if present {
                fs::rename(old.join(name), dir.join(name))
            } else {
                fs::remove_file(dir.join(name))
            };
            incomplete |= restored.is_err();
        }
        if incomplete {
            return Err(Fault::new(
                "update_restore",
                format!("未能还原全部文件，旧版本保留在 {}。", old.display()),
            ));
        }
        return Err(Fault::new(
            "update_apply",
            format!("无法替换或启动程序，已保留原版。请关闭其他窗口并检查目录权限。{e}"),
        ));
    }
    Ok(())
}

pub(super) fn apply(file: File) -> Result<()> {
    let exe = std::env::current_exe()?;
    let dir = exe.parent().ok_or_else(invalid)?;
    if exe.file_name().and_then(|s| s.to_str()) != RUNTIME.last().copied()
        || !dir.join("MaShanZheng-OFL.txt").is_file()
    {
        return Err(Fault::new(
            "update_package",
            "请从完整解压的砚舟目录运行，或前往版本页面手动升级。",
        ));
    }
    let stage = tempfile::Builder::new()
        .prefix(STAGE_PREFIX)
        .rand_bytes(STAGE_SUFFIX)
        .tempdir_in(dir)
        .map_err(|_| {
            Fault::new(
                "update_space",
                "无法写入程序目录。请检查权限和剩余空间，或手动升级。",
            )
        })?;
    extract(file, stage.path())?;
    let result = replace(dir, stage.path(), || {
        let mut cmd = Command::new(&exe);
        // The old process cannot remove its running image until Windows
        // releases the file. Give only the successful successor its name.
        #[cfg(target_os = "windows")]
        cmd.env("YANZHOU_UPDATE_STAGE", stage.path().file_name().unwrap());
        cmd.spawn().map(|_| ())
    });
    if result.as_ref().is_err_and(|e| e.code == "update_restore") {
        let _ = stage.keep();
    }
    result
}

#[cfg(target_os = "windows")]
pub(crate) fn cleanup_windows() {
    let (Ok(exe), Ok(name)) = (
        std::env::current_exe(),
        std::env::var("YANZHOU_UPDATE_STAGE"),
    ) else {
        return;
    };
    let _ = std::thread::Builder::new()
        .name("update-cleanup".into())
        .spawn(move || {
            if let Some(dir) = exe.parent() {
                for _ in 0..20 {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                    if cleanup_stage(dir, &name) {
                        break;
                    }
                }
            }
        });
}

// Never scan for old directories. A failed rollback, a junction or an
// unrelated file next to an executable must survive every future restart.
#[cfg(any(target_os = "windows", test))]
fn cleanup_stage(parent: &Path, name: &str) -> bool {
    if !name.strip_prefix(STAGE_PREFIX).is_some_and(|suffix| {
        suffix.len() == STAGE_SUFFIX && suffix.bytes().all(|b| b.is_ascii_alphanumeric())
    }) {
        return true;
    }
    let dir = parent.join(name);
    let old = dir.join("previous");
    for path in [&dir, &old] {
        let Ok(meta) = path.symlink_metadata() else {
            if path == &old {
                let _ = fs::remove_dir(&dir);
            }
            return true;
        };
        if !meta.is_dir() {
            return true;
        }
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::fs::MetadataExt;
            const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
            if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return true;
            }
        }
    }
    let mut retry = false;
    for &file in RUNTIME {
        let path = old.join(file);
        if path.symlink_metadata().is_ok_and(|m| m.is_file()) {
            retry |= fs::remove_file(path).is_err();
        }
    }
    if !retry {
        let _ = fs::remove_dir(old);
        let _ = fs::remove_dir(dir);
    }
    !retry
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cleanup_only_removes_the_replaced_binaries_of_the_successful_upgrade() {
        let root = tempfile::tempdir().unwrap();
        let name = ".yanzhou-upgrade-0aBcDeF12345";
        let old = root.path().join(name).join("previous");
        fs::create_dir_all(&old).unwrap();
        let exe = old.join(RUNTIME[0]);
        let story = old.join("novel.txt");
        fs::write(&exe, "old").unwrap();
        fs::write(&story, "story").unwrap();
        for other in [
            "",
            "../previous",
            ".yanzhou-upgrade-0aBcDeF12346",
            &format!("./{name}"),
        ] {
            assert!(cleanup_stage(root.path(), other));
            assert!(exe.exists());
        }
        assert!(cleanup_stage(root.path(), name));
        assert!(!exe.exists());
        assert!(story.exists());
        fs::remove_file(story).unwrap();
        assert!(cleanup_stage(root.path(), name));
        assert!(!root.path().join(name).exists());
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            fs::create_dir(outside.path().join("previous")).unwrap();
            std::os::unix::fs::symlink(outside.path(), root.path().join(name)).unwrap();
            fs::write(&exe, "keep").unwrap();
            assert!(cleanup_stage(root.path(), name));
            assert!(exe.exists());
        }
    }
    #[test]
    fn rollback_keeps_originals_and_user_files_on_failed_launch() {
        let root = tempfile::tempdir().unwrap();
        let incoming = tempfile::tempdir_in(root.path()).unwrap();
        let custom = root.path().join("my-story.txt");
        fs::write(&custom, "my writing").unwrap();
        for &name in RUNTIME {
            fs::write(root.path().join(name), "old").unwrap();
            fs::write(incoming.path().join(name), "new").unwrap();
        }
        let err = replace(root.path(), incoming.path(), || {
            for &name in RUNTIME {
                assert_eq!(fs::read(root.path().join(name))?, b"new");
            }
            Err(io::Error::other("launch failure"))
        })
        .unwrap_err();
        assert_eq!(err.code, "update_apply");
        for &name in RUNTIME {
            assert_eq!(fs::read(root.path().join(name)).unwrap(), b"old");
        }
        assert_eq!(fs::read(custom).unwrap(), b"my writing");
    }
    #[test]
    fn rejects_incomplete_or_renamed_executables_before_replacing_anything() {
        let root = tempfile::tempdir().unwrap();
        let staging = tempfile::tempdir_in(root.path()).unwrap();
        for &name in RUNTIME {
            fs::write(root.path().join(name), "old").unwrap();
        }
        assert!(copy_runtime(staging.path(), RUNTIME[0], 123, &[0; 123][..]).is_err());
        assert!(copy_runtime(staging.path(), RUNTIME[0], LIMIT + 1, &[0; 123][..]).is_err());
        copy_runtime(staging.path(), "../my-story", 4, &b"text"[..]).unwrap();
        assert!(!root.path().join("my-story").exists());
        assert!(replace(root.path(), staging.path(), || panic!()).is_err());
        for name in RUNTIME {
            assert_eq!(fs::read(root.path().join(name)).unwrap(), b"old");
        }
    }
    #[test]
    #[cfg(target_os = "linux")]
    #[ignore = "uses the final package"]
    fn extract_real_archive_and_replace_in_isolation() {
        use std::env;
        let path = env::var("YANZHOU_TEST_ARCHIVE").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let staging = tempfile::tempdir_in(dir.path()).unwrap();
        extract(File::open(path).unwrap(), staging.path()).unwrap();
        for &name in RUNTIME {
            fs::write(dir.path().join(name), "old").unwrap();
        }
        assert!(!staging.path().join("README.md").exists());
        replace(dir.path(), staging.path(), || Ok(())).unwrap();
        for name in RUNTIME {
            assert!(dir.path().join(name).metadata().unwrap().len() > 1_000_000);
        }
    }
}
