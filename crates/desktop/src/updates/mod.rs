//! The UI may request an operation for a previously checked version. It
//! cannot supply a download origin, public key, installer path or arguments.
#[cfg(target_os = "android")]
pub(crate) mod android;
mod manifest;
mod network;
#[cfg(any(target_os = "linux", target_os = "windows"))]
mod portable;
#[cfg(target_os = "windows")]
pub(crate) use portable::cleanup_windows;

use super::{Studio, editor};
use manifest::{MAX_META, Platform, Update, checked_file, invalid, validated};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::PathBuf,
    sync::Mutex,
};
use tauri::{Manager, State, WebviewWindow, ipc::Channel};
use tokio::sync::watch;
use yanzhou_engine::{Fault, Result};

#[derive(Default)]
pub(crate) struct Tasks(Mutex<Option<watch::Sender<bool>>>);
struct Task<'a>(&'a Tasks, watch::Receiver<bool>);
fn busy() -> Fault {
    Fault::new("update_busy", "另一项更新操作正在进行，请稍后重试。")
}
impl Tasks {
    fn start(&self) -> Result<Task<'_>> {
        let mut slot = self.0.lock().map_err(|_| busy())?;
        if slot.is_some() {
            return Err(busy());
        }
        let (sender, stop) = watch::channel(false);
        *slot = Some(sender);
        Ok(Task(self, stop))
    }
}
impl Drop for Task<'_> {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.0.0.lock() {
            *slot = None;
        }
    }
}
fn cancelled() -> Fault {
    Fault::new("update_cancel", "已取消本次更新。")
}
fn interrupted() -> Fault {
    Fault::new("update_io", "未能完成安装包检查，原版仍可使用。")
}

struct Cache {
    dir: PathBuf,
    target: Platform,
    #[cfg(desktop)]
    _lock: File,
}
impl Cache {
    fn open(dir: PathBuf, target: Platform) -> Result<Self> {
        fs::create_dir_all(&dir)?;
        if !dir.symlink_metadata()?.is_dir() {
            return Err(invalid());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        }
        // Android has one singleTask activity and Tasks serializes the app
        // process. std::fs::File::try_lock returns Unsupported there.
        // Desktop also needs coordination between separate processes.
        #[cfg(desktop)]
        let lock = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(dir.join("lock"))?;
        #[cfg(desktop)]
        lock.try_lock().map_err(|err| match err {
            std::fs::TryLockError::WouldBlock => busy(),
            std::fs::TryLockError::Error(e) => Fault::from(e),
        })?;
        Ok(Self {
            dir,
            target,
            #[cfg(desktop)]
            _lock: lock,
        })
    }
    fn for_window(window: &WebviewWindow) -> Result<Self> {
        #[cfg(any(target_os = "linux", target_os = "windows"))]
        let target = portable::platform()?;
        #[cfg(target_os = "android")]
        let target = Platform::Android;
        #[cfg(not(any(target_os = "android", target_os = "linux", target_os = "windows")))]
        let target = unsupported()?;
        let dir = window
            .path()
            .app_cache_dir()
            .map_err(|_| interrupted())?
            .join("updates");
        Self::open(dir, target)
    }
    fn meta(&self) -> PathBuf {
        self.dir.join("manifest.signed")
    }
    fn file(&self) -> PathBuf {
        self.dir.join(self.target.file())
    }
    fn store(&self, envelope: &[u8]) -> Result<()> {
        let mut pending = tempfile::NamedTempFile::new_in(&self.dir)?;
        pending.write_all(envelope)?;
        pending.as_file().sync_all()?;
        pending
            .persist(self.meta())
            .map_err(|e| Fault::from(e.error))?;
        Ok(())
    }
    fn clear(&self) {
        for path in [self.meta(), self.file()] {
            let _ = fs::remove_file(path);
        }
    }
    fn read(&self) -> Result<Update> {
        let path = self.meta();
        if !path.symlink_metadata()?.is_file() {
            return Err(invalid());
        }
        let mut data = vec![];
        File::open(path)?
            .take(MAX_META + 65)
            .read_to_end(&mut data)?;
        validated(&data, self.target, None)
    }
    fn selected(&self, version: &str, sha256: &str) -> Result<Update> {
        let info = self.read()?;
        if info.version != version || info.sha256 != sha256 {
            return Err(Fault::new(
                "update_changed",
                "可用版本有变，请重新检查更新。",
            ));
        }
        Ok(info)
    }
    fn inspect(&self, mut update: Update) -> Result<Update> {
        if self.file().try_exists()? {
            match checked_file(&self.file(), &update) {
                Ok(_) => update.ready = true,
                Err(_) => {
                    fs::remove_file(self.file())?;
                }
            }
        }
        Ok(update)
    }
}

#[cfg(not(any(target_os = "android", target_os = "linux", target_os = "windows")))]
fn unsupported() -> Result<Platform> {
    Err(invalid())
}

#[tauri::command]
pub(crate) async fn update_cached(
    window: WebviewWindow,
    tasks: State<'_, Tasks>,
) -> Result<Option<Update>> {
    editor(&window)?;
    let _task = tasks.start()?;
    let cache = Cache::for_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        if !cache.meta().try_exists()? {
            return Ok(None);
        }
        match cache.read() {
            Ok(update) => cache.inspect(update).map(Some),
            // This also discards the old package after a successful upgrade.
            Err(_) => {
                cache.clear();
                Ok(None)
            }
        }
    })
    .await
    .map_err(|_| interrupted())?
}

#[tauri::command]
pub(crate) async fn update_check(
    window: WebviewWindow,
    tasks: State<'_, Tasks>,
) -> Result<Option<Update>> {
    editor(&window)?;
    let mut task = tasks.start()?;
    let cache = Cache::for_window(&window)?;
    let found = tokio::select! {
        _=task.1.changed()=>return Err(cancelled()),
        found=network::discover(cache.target)=>found?,
    };
    let Some((update, envelope)) = found else {
        cache.clear();
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        cache.store(&envelope)?;
        cache.inspect(update).map(Some)
    })
    .await
    .map_err(|_| interrupted())?
}

#[tauri::command]
pub(crate) async fn update_download(
    window: WebviewWindow,
    tasks: State<'_, Tasks>,
    version: String,
    sha256: String,
    progress: Channel<u64>,
) -> Result<Update> {
    editor(&window)?;
    let mut task = tasks.start()?;
    let cache = Cache::for_window(&window)?;
    let mut update = cache.selected(&version, &sha256)?;
    tokio::select! {
        _=task.1.changed()=>return Err(cancelled()),
        result=network::download(&cache.dir,cache.target,&update, |total|{let _=progress.send(total);})=>result?,
    }
    update.ready = true;
    Ok(update)
}

#[tauri::command]
pub(crate) fn update_cancel(window: WebviewWindow, tasks: State<'_, Tasks>) -> Result<()> {
    editor(&window)?;
    if let Some(sender) = tasks.0.lock().map_err(|_| busy())?.as_ref() {
        let _ = sender.send(true);
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn update_install(
    window: WebviewWindow,
    tasks: State<'_, Tasks>,
    state: State<'_, Studio>,
    version: String,
    sha256: String,
    backup: bool,
) -> Result<&'static str> {
    editor(&window)?;
    let _task = tasks.start()?;
    let cache = Cache::for_window(&window)?;
    let host = state.shared(&window).await?;
    #[cfg(target_os = "android")]
    let handle = window.app_handle().clone();
    let status = tauri::async_runtime::spawn_blocking(move || {
        let update = cache.selected(&version, &sha256)?;
        let check = checked_file(&cache.file(), &update);
        if check.is_err() {
            let _ = fs::remove_file(cache.file());
        }
        let file = check?;
        let mut host = host.lock().map_err(|_| interrupted())?;
        host.prepare_update(backup)?;
        #[cfg(target_os = "android")]
        {
            drop(file);
            android::install(&handle, &update)
        }
        #[cfg(any(target_os = "linux", target_os = "windows"))]
        {
            #[cfg(target_os = "windows")]
            if cache.target == Platform::Windows {
                // NSIS owns its shortcuts, uninstaller and registry state.
                std::process::Command::new(cache.file())
                    .current_dir(&cache.dir)
                    .arg("/UPDATE")
                    .spawn()?;
                return Ok("exiting");
            }
            portable::apply(file)?;
            Ok::<_, Fault>("exiting")
        }
        #[cfg(not(any(target_os = "android", target_os = "linux", target_os = "windows")))]
        {
            drop(file);
            Err::<&'static str, _>(invalid())
        }
    })
    .await
    .map_err(|_| interrupted())??;
    if status == "exiting" {
        window.app_handle().exit(0);
    }
    Ok(status)
}
