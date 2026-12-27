//! Optional always-on-top companion. It can route a question to the main
//! window, but has no manuscript, model, secret or filesystem commands.
use serde_json::{Value, json};
use tauri::{
    Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use yanzhou_engine::{Fault, Result};

const PET: &str = "egret";
pub fn editor(window: &WebviewWindow) -> Result<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(Fault::invalid("请回到稿纸进行这项操作。"))
    }
}
fn failure(_: tauri::Error) -> Fault {
    Fault::new("window", "无法操作桌面小鹭，请在稿纸中继续。")
}

/// Preserve the relative position of the bird across a size change. A corner
/// stays in its corner, and opening near the left edge won't move it on fold.
fn reposition(position: f64, old_size: f64, origin: i32, extent: u32, new_size: u32) -> i32 {
    let travel = (f64::from(extent) - old_size).max(1.);
    let fraction = ((position - f64::from(origin)) / travel).clamp(0., 1.);
    origin.saturating_add((fraction * f64::from(extent.saturating_sub(new_size))).round() as i32)
}

#[derive(serde::Deserialize)]
struct Frame {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

fn arrange(pet: &WebviewWindow, expanded: bool, frame: Option<Frame>) -> tauri::Result<()> {
    let display = pet.current_monitor()?.or(pet.primary_monitor()?);
    let scale = pet.scale_factor()?;
    let px = |v: f64| (v * scale).round() as u32;
    let mut width = px(if expanded { 364. } else { 76. });
    let mut height = px(if expanded { 516. } else { 76. });
    if let Some(m) = display {
        let area = m.work_area();
        width = width.min(area.size.width);
        height = height.min(area.size.height);
        let left = area.position.x;
        let top = area.position.y;
        let right = left + area.size.width as i32;
        let bottom = top + area.size.height as i32;
        let (x, y) = if let Some(frame) = frame {
            // WebKit has up-to-date geometry even when GTK has not yet
            // delivered the first configure event to the native window.
            let physical = |v: f64| v * scale;
            (
                reposition(
                    physical(frame.x.into()),
                    physical(frame.width.into()),
                    left,
                    area.size.width,
                    width,
                ),
                reposition(
                    physical(frame.y.into()),
                    physical(frame.height.into()),
                    top,
                    area.size.height,
                    height,
                ),
            )
        } else {
            (
                (right - px(30.) as i32 - width as i32).max(left),
                (bottom - px(54.) as i32 - height as i32).max(top),
            )
        };
        pet.set_position(PhysicalPosition::new(x, y))?;
    }
    pet.set_size(PhysicalSize::new(width, height))?;
    if expanded {
        pet.set_focus()?;
    }
    Ok(())
}

fn spawn(main: &WebviewWindow) -> tauri::Result<()> {
    if let Some(pet) = main.get_webview_window(PET) {
        return pet.show();
    }
    let app = main.app_handle().clone();
    let pet = WebviewWindowBuilder::new(&app, PET, WebviewUrl::App("egret.html".into()))
        .title("小鹭 · 砚舟")
        .decorations(false)
        // An unresizable GTK window can force WebKit's 200 px natural
        // width onto the folded bird, intercepting clicks on empty desktop.
        .resizable(cfg!(target_os = "linux"))
        .min_inner_size(76., 76.)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .transparent(true)
        .visible(false)
        .focused(false)
        .inner_size(76., 76.)
        .build()?;
    let handle = app.clone();
    pet.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = handle.emit_to("main", "egret-action", json!({"type":"closed"}));
        }
    });
    if let Err(e) = arrange(&pet, false, None).and_then(|()| pet.show()) {
        let _ = pet.destroy();
        return Err(e);
    }
    Ok(())
}

pub fn cleanup(window: &tauri::Window, event: &WindowEvent) {
    if window.label() == "main"
        && matches!(event, WindowEvent::Destroyed)
        && let Some(pet) = window.get_webview_window(PET)
    {
        let _ = pet.destroy();
    }
}

#[tauri::command]
pub async fn companion_control(
    window: WebviewWindow,
    action: String,
    data: Option<Value>,
) -> Result<()> {
    if window.label() == "main" {
        if action == "enable" {
            return spawn(&window).map_err(failure);
        }
        let Some(pet) = window.get_webview_window(PET) else {
            return Ok(());
        };
        return match action.as_str() {
            "disable" => pet.destroy(),
            "hide" => pet.hide(),
            "show" => pet.show(),
            "sync" => window.emit_to(PET, "egret-state", data),
            _ => return Err(Fault::invalid("未知的桌面操作。")),
        }
        .map_err(failure);
    }
    if window.label() != PET {
        return Err(Fault::invalid("未知的窗口。"));
    }
    let relay = |msg: Value| window.emit_to("main", "egret-action", msg).map_err(failure);
    let frame = data
        .as_ref()
        .and_then(|data| data.get("frame"))
        .and_then(|frame| serde_json::from_value(frame.clone()).ok());
    match action.as_str() {
        "ready" => relay(json!({"type":"ready"})),
        "stop" | "retry" => {
            let data = data.unwrap_or_default();
            let session = data
                .get("session")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty() && s.len() <= 90)
                .ok_or_else(|| Fault::invalid("会话已结束。"))?;
            let job = data.get("job").and_then(Value::as_str);
            if job.is_some_and(|s| s.is_empty() || s.len() > 90)
                || (action == "retry" && job.is_none())
            {
                return Err(Fault::invalid("任务已结束。"));
            }
            relay(json!({"type":action,"session":session,"job":job}))
        }
        "drag" => window.start_dragging().map_err(failure),
        "open" | "fold" => arrange(&window, action == "open", frame).map_err(failure),
        "close" => window.destroy().map_err(failure),
        "return" => {
            if let Some(main) = window.get_webview_window("main") {
                arrange(&window, false, frame).map_err(failure)?;
                main.unminimize().map_err(failure)?;
                main.show().map_err(failure)?;
                main.set_focus().map_err(failure)?;
                let data = data.unwrap_or_default();
                relay(json!({
                    "type":"return",
                    "session":data.get("session").and_then(Value::as_str),
                    "turn":data.get("turn").and_then(Value::as_str).filter(|id|id.len()<=90),
                }))
            } else {
                window.destroy().map_err(failure)
            }
        }
        // The pet can only refer to an existing preview. It cannot supply
        // profile data, invoke a model directly, or change a manuscript.
        "wear" => {
            let data = data.unwrap_or_default();
            let id = |key: &str| {
                data.get(key)
                    .and_then(Value::as_str)
                    .filter(|id| !id.is_empty() && id.len() <= 90)
                    .ok_or_else(|| Fault::invalid("请重新打开搭档预览。"))
            };
            relay(json!({"type":"wear","session":id("session")?,"turn":id("turn")?}))
        }
        "ask" => {
            let data = data.unwrap_or_default();
            let text = data
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let id = data.get("session").and_then(Value::as_str).unwrap_or("");
            if text.is_empty() || text.len() > 32000 || id.is_empty() || id.len() > 90 {
                return Err(Fault::invalid("请确认提问内容。"));
            }
            let turn = data.get("turn").and_then(Value::as_str);
            if turn.is_some_and(|id| id.is_empty() || id.len() > 90) {
                return Err(Fault::invalid("请重新打开搭档预览。"));
            }
            let job = data.get("job").and_then(Value::as_str);
            let token = data.get("token").and_then(Value::as_str);
            let mode = data.get("mode").and_then(Value::as_str).unwrap_or("auto");
            if job.is_some_and(|s| s.is_empty() || s.len() > 90)
                || token.is_some_and(|s| s.len() > 90)
                || (job.is_some() && turn.is_some())
                || !matches!(mode, "auto" | "single" | "talk" | "plan")
            {
                return Err(Fault::invalid("请核对这次提问的对象。"));
            }
            relay(
                json!({"type":"ask","session":id,"text":text,"turn":turn,"job":job,"mode":mode,"token":token}),
            )
        }
        _ => Err(Fault::invalid("请回到稿纸进行这项操作。")),
    }
}

#[cfg(test)]
mod tests {
    use super::reposition;
    #[test]
    fn bird_returns_to_its_side_of_the_screen() {
        for start in [-1280, 0, 1440] {
            for offset in [0, 30, 442, 650, 1174, 1204] {
                let x = start + offset;
                let open = reposition(x.into(), 76., start, 1280, 364);
                assert!((start..=start + 916).contains(&open));
                let folded = reposition(open.into(), 364., start, 1280, 76);
                assert!((x - folded).abs() <= 1);
            }
        }
        assert_eq!(reposition(-400., 76., 0, 320, 320), 0);
        assert_eq!(reposition(5000., 76., 0, 1080, 516), 564);
    }
}
