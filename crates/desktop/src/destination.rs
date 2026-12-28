//! The WebView supplies a suggested file name, never a destination. Only a
//! native save dialog can grant the application an output handle.
use std::io::Write;
use tauri::WebviewWindow;
use yanzhou_engine::{Fault, Result};

#[cfg(desktop)]
pub struct Destination(std::path::PathBuf);
#[cfg(target_os = "android")]
pub struct Destination(tauri::AppHandle, tauri_plugin_fs::FilePath);

fn validate(name: &str, ext: &str) -> Result<()> {
    if name.contains(['/', '\\', '\0'])
        || name.chars().any(char::is_control)
        || !name.ends_with(&format!(".{ext}"))
    {
        Err(Fault::invalid("导出文件名无效。"))
    } else {
        Ok(())
    }
}
pub async fn choose(
    _window: &WebviewWindow,
    name: String,
    ext: &str,
) -> Result<Option<Destination>> {
    validate(&name, ext)?;
    #[cfg(desktop)]
    {
        let selected = rfd::AsyncFileDialog::new()
            .set_title("导出到本机")
            .set_file_name(name)
            .add_filter(ext.to_uppercase(), &[ext])
            .save_file()
            .await;
        let Some(file) = selected else {
            return Ok(None);
        };
        let path = file.path();
        if !path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|s| s.eq_ignore_ascii_case(ext))
        {
            return Err(Fault::invalid(format!("请保留 .{ext} 文件扩展名。")));
        }
        Ok(Some(Destination(path.to_path_buf())))
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        use tauri_plugin_dialog::DialogExt;
        let app = _window.app_handle().clone();
        let dialog = app
            .dialog()
            .file()
            .set_file_name(name)
            .add_filter(ext.to_uppercase(), &[ext]);
        let selected = tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file())
            .await
            .map_err(|_| Fault::new("io", "无法打开系统文件选择器。"))?;
        match selected {
            None => Ok(None),
            Some(tauri_plugin_fs::FilePath::Url(uri)) if uri.scheme() == "content" => {
                Ok(Some(Destination(app, tauri_plugin_fs::FilePath::Url(uri))))
            }
            _ => Err(Fault::invalid("请选择系统文件管理器提供的保存位置。")),
        }
    }
}

impl Destination {
    #[cfg(desktop)]
    pub fn write(self, generate: impl FnOnce(&mut dyn Write) -> Result<()>) -> Result<()> {
        yanzhou_engine::output::atomic_file(&self.0, generate)
    }

    // A documents provider can supply a pipe rather than a seekable file.
    // Stage a complete export privately first and stream it into the URI.
    #[cfg(target_os = "android")]
    pub fn write(self, generate: impl FnOnce(&mut dyn Write) -> Result<()>) -> Result<()> {
        use std::io::{BufWriter, Seek};
        use tauri::Manager;
        use tauri_plugin_fs::{FsExt, OpenOptions};
        let Destination(app, uri) = self;
        let cache = app
            .path()
            .app_cache_dir()
            .map_err(|_| Fault::new("io", "无法打开导出缓存。"))?;
        std::fs::create_dir_all(&cache)?;
        let mut staged = tempfile::tempfile_in(cache)?;
        {
            let mut buf = BufWriter::new(&mut staged);
            generate(&mut buf)?;
            buf.flush()?;
        }
        staged.rewind()?;
        let mut opts = OpenOptions::new();
        opts.read(false).write(true).truncate(true);
        let mut out = app.fs().open(uri, opts)?;
        std::io::copy(&mut staged, &mut out)?;
        out.flush()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn save_suggestions_are_leaf_names_with_the_requested_extension() {
        assert!(validate("第一卷 · 风来.txt", "txt").is_ok());
        for bad in [
            "C:\\temp\\note.txt",
            "../note.txt",
            "/tmp/book.txt",
            "name\n.txt",
            "book.txt.exe",
            "book.json",
        ] {
            assert!(validate(bad, "txt").is_err());
        }
    }
}
