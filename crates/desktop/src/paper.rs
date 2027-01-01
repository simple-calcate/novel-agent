use tauri::{
    Manager, WebviewWindow, Wry,
    plugin::{Builder, PluginHandle, TauriPlugin},
};
use yanzhou_engine::{Fault, Result};

struct Paper(PluginHandle<Wry>);

pub(crate) fn plugin() -> TauriPlugin<Wry> {
    Builder::new("paper")
        .setup(|app, api| {
            app.manage(Paper(
                api.register_android_plugin("studio.yanzhou.writer", "PaperPlugin")?,
            ));
            Ok(())
        })
        .build()
}

#[tauri::command]
pub(crate) async fn paper_theme(window: WebviewWindow, night: bool) -> Result<()> {
    super::editor(&window)?;
    window
        .state::<Paper>()
        .0
        .run_mobile_plugin_async("appearance", serde_json::json!({ "night": night }))
        .await
        .map_err(|_| Fault::new("appearance", "无法调整系统栏颜色。"))
}
