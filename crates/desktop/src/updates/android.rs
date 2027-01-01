use super::manifest::Update;
use serde::Deserialize;
use tauri::{
    AppHandle, Manager, Wry,
    plugin::{Builder, PluginHandle, TauriPlugin},
};
use yanzhou_engine::{Fault, Result};

struct Installer(PluginHandle<Wry>);
pub(crate) fn plugin() -> TauriPlugin<Wry> {
    Builder::new("install-update")
        .setup(|app, api| {
            app.manage(Installer(api.register_android_plugin(
                "studio.yanzhou.writer",
                "InstallUpdatePlugin",
            )?));
            Ok(())
        })
        .build()
}

pub(super) fn install(app: &AppHandle, update: &Update) -> Result<&'static str> {
    #[derive(Deserialize)]
    struct Outcome {
        status: String,
    }
    let result: Outcome = app
        .state::<Installer>()
        .0
        .run_mobile_plugin(
            "install",
            serde_json::json!({"version":update.version.split('-').next()}),
        )
        .map_err(|_| Fault::new("update_installer", "未能打开系统安装程序，请检查安装权限。"))?;
    match result.status.as_str() {
        "permission" => Ok("permission"),
        "opened" => Ok("opened"),
        _ => Err(Fault::new(
            "update_integrity",
            "此 APK 的应用标识、签名证书或版本不匹配，已拦截。",
        )),
    }
}
