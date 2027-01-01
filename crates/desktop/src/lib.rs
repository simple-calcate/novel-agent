#![forbid(unsafe_code)]
#[cfg(desktop)]
mod companion;
mod destination;
#[cfg(target_os = "android")]
mod paper;
mod updates;
use serde_json::Value;
use std::{
    env,
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock},
};
use tauri::{Manager, State, WebviewWindow};
use yanzhou_engine::{Fault, Host, Input, Result, output::ExportFile};

// A WebView can send its first command before Builder::setup has finished.
// Register the slot before creating any window, then open SQLite on a worker.
// All concurrent first calls share exactly one host, even if a view closes.
#[derive(Default)]
struct Studio(OnceLock<Arc<Mutex<Host>>>);

impl Studio {
    fn open(&self, home: PathBuf) -> Arc<Mutex<Host>> {
        self.0
            .get_or_init(|| Arc::new(Mutex::new(Host::new(home))))
            .clone()
    }

    async fn shared(&self, window: &WebviewWindow) -> Result<Arc<Mutex<Host>>> {
        if let Some(host) = self.0.get() {
            return Ok(host.clone());
        }
        let home = match env::var_os("YANZHOU_HOME") {
            Some(path) => PathBuf::from(path),
            None => window
                .path()
                .app_data_dir()
                .map_err(|e| Fault::new("io", format!("无法确定本地书房目录（{e}）。")))?,
        };
        let app = window.app_handle().clone();
        tauri::async_runtime::spawn_blocking(move || app.state::<Studio>().open(home))
            .await
            .map_err(|_| Fault::new("internal", "无法启动写作引擎。"))
    }
}

fn editor(window: &WebviewWindow) -> Result<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(Fault::invalid("请回到稿纸进行这项操作。"))
    }
}

#[tauri::command]
async fn assistant_measure(
    window: WebviewWindow,
    request: yanzhou_assistant::Measurement,
) -> Result<yanzhou_assistant::Tokens> {
    editor(&window)?;
    yanzhou_assistant::measure(request)
        .await
        .map_err(Fault::invalid)
}
#[tauri::command]
async fn assistant_limits(
    window: WebviewWindow,
    request: yanzhou_assistant::Probe,
) -> Result<yanzhou_assistant::Limits> {
    editor(&window)?;
    yanzhou_assistant::limits(request)
        .await
        .map_err(Fault::invalid)
}
#[tauri::command]
async fn assistant_chat(
    window: WebviewWindow,
    request: yanzhou_assistant::Chat,
) -> Result<yanzhou_assistant::Message> {
    editor(&window)?;
    yanzhou_assistant::chat(request)
        .await
        .map_err(Fault::invalid)
}
#[tauri::command]
async fn assistant_stream(
    window: WebviewWindow,
    request: yanzhou_assistant::Chat,
    chunks: tauri::ipc::Channel<String>,
) -> Result<yanzhou_assistant::Message> {
    editor(&window)?;
    yanzhou_assistant::chat_stream(request, move |delta| {
        chunks.send(delta).map_err(|_| "对话已关闭。")
    })
    .await
    .map_err(Fault::invalid)
}
#[tauri::command]
async fn assistant_portrait(
    window: WebviewWindow,
    request: yanzhou_assistant::Portrait,
) -> Result<String> {
    editor(&window)?;
    yanzhou_assistant::portrait(request)
        .await
        .map_err(Fault::invalid)
}
#[tauri::command]
fn assistant_cancel(window: WebviewWindow, id: String) -> Result<()> {
    editor(&window)?;
    yanzhou_assistant::cancel(&id);
    Ok(())
}

#[tauri::command]
async fn dispatch(
    window: WebviewWindow,
    state: State<'_, Studio>,
    method: String,
    params: Value,
) -> Result<tauri::ipc::Response> {
    editor(&window)?;
    let shared = state.shared(&window).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut reply = Vec::with_capacity(256);
        Host::dispatch(&shared, &method, Input::Value(params), &mut reply)?;
        let json = String::from_utf8(reply)
            .map_err(|_| Fault::new("format", "接口返回了无效的文本编码。"))?;
        Ok(tauri::ipc::Response::new(json))
    })
    .await
    .map_err(|_| Fault::new("internal", "无法完成本次请求。"))?
}

fn portal_url(raw: &str) -> Result<tauri::Url> {
    let invalid = || Fault::invalid("请输入不含账号或密码的 HTTPS 地址。");
    if raw.len() > 2048 || raw.chars().any(char::is_control) {
        return Err(invalid());
    }
    let url = tauri::Url::parse(raw).map_err(|_| invalid())?;
    if url.scheme() != "https"
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(invalid());
    }
    Ok(url)
}

// The author opens the portal in their own browser. It never enters the WebView.
#[tauri::command]
async fn open_portal(window: WebviewWindow, address: String) -> Result<()> {
    editor(&window)?;
    let url = portal_url(&address)?;
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_opener::OpenerExt;
        window
            .opener()
            .open_url(url.as_str(), None::<String>)
            .map_err(|_| Fault::new("io", "无法打开浏览器，请复制网址后手动进入作家后台。"))
    }
    #[cfg(desktop)]
    tauri::async_runtime::spawn_blocking(move || open::that_detached(url.as_str()))
        .await
        .map_err(|_| Fault::new("io", "未能启动浏览器。"))?
        .map_err(|_| Fault::new("io", "无法打开浏览器，请复制网址后手动进入作家后台。"))
}

#[tauri::command]
async fn save_text(window: WebviewWindow, name: String, content: String) -> Result<bool> {
    editor(&window)?;
    let ext = ["txt", "json"]
        .into_iter()
        .find(|x| name.ends_with(&format!(".{x}")))
        .ok_or_else(|| Fault::invalid("导出文件名无效。"))?;
    let Some(target) = destination::choose(&window, name, ext).await? else {
        return Ok(false);
    };
    tauri::async_runtime::spawn_blocking(move || {
        target.write(|w| Ok(w.write_all(content.as_bytes())?))
    })
    .await
    .map_err(|_| Fault::new("io", "文件写入失败。"))??;
    Ok(true)
}
#[tauri::command]
async fn save_export(
    window: WebviewWindow,
    state: State<'_, Studio>,
    name: String,
    request: ExportFile,
) -> Result<bool> {
    editor(&window)?;
    let Some(target) = destination::choose(&window, name, request.extension()).await? else {
        return Ok(false);
    };
    let shared = state.shared(&window).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = shared
            .lock()
            .map_err(|_| Fault::new("internal", "引擎已停止，请重新启动。"))?;
        let engine = state.engine()?;
        target.write(|writer| engine.write_export(request, writer))
    })
    .await
    .map_err(|_| Fault::new("io", "作品导出失败。"))??;
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(any(target_os = "windows", target_os = "android"))]
    let context = {
        let mut context = context;
        for window in &mut context.config_mut().app.windows {
            #[cfg(target_os = "windows")]
            {
                // CodeMirror handles text drops itself. Windows' native file
                // drop hook otherwise takes over WebView2's OLE target.
                window.drag_drop_enabled = false;
            }
            #[cfg(target_os = "android")]
            {
                // MainActivity supplies the current paper colour before the
                // first HTML frame. A fixed WebView background would cover it.
                window.background_color = None;
            }
        }
        context
    };
    let builder = tauri::Builder::default()
        .manage(Studio::default())
        .manage(updates::Tasks::default());
    #[cfg(desktop)]
    let builder = builder.on_window_event(companion::cleanup);
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(paper::plugin())
        .plugin(updates::android::plugin())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        );
    builder
        .setup(|_| {
            #[cfg(target_os = "windows")]
            updates::cleanup_windows();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(desktop)]
            companion::companion_control,
            #[cfg(target_os = "android")]
            paper::paper_theme,
            dispatch,
            open_portal,
            save_text,
            save_export,
            updates::update_cached,
            updates::update_check,
            updates::update_download,
            updates::update_cancel,
            updates::update_install,
            assistant_chat,
            assistant_measure,
            assistant_limits,
            assistant_stream,
            assistant_portrait,
            assistant_cancel
        ])
        .run(context)
        .expect("无法启动砚舟窗口");
}

#[cfg(test)]
mod startup_tests {
    use super::*;
    use std::{sync::Barrier, thread};

    #[test]
    fn concurrent_first_calls_share_one_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let slot = Studio::default();
        let ready = Barrier::new(8);
        let hosts = thread::scope(|scope| {
            (0..8)
                .map(|_| {
                    scope.spawn(|| {
                        ready.wait();
                        slot.open(dir.path().to_path_buf())
                    })
                })
                .collect::<Vec<_>>()
                .into_iter()
                .map(|t| t.join().unwrap())
                .collect::<Vec<_>>()
        });
        assert!(hosts.iter().all(|h| Arc::ptr_eq(h, &hosts[0])));
        assert!(hosts[0].lock().unwrap().engine().is_ok());
        assert!(dir.path().join("studio.sqlite3").is_file());
    }
}

#[cfg(test)]
mod portal_tests {
    use super::portal_url;
    #[test]
    fn portal_addresses_are_https_only_and_have_no_credentials() {
        assert!(portal_url("https://write.qq.com/").is_ok());
        assert!(portal_url("https://fanqienovel.com/writer/zone").is_ok());
        for url in [
            "http://example.org/",
            "mailto:a@b",
            "file:///home",
            "https://a:b@example.org",
            "https://example.org/\nmore",
            "",
        ] {
            assert!(portal_url(url).is_err());
        }
    }
}
