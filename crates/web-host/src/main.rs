//! Optional loopback transport for development and local integrations. Desktop does not use TCP.
#![forbid(unsafe_code)]
use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::json;
use std::{
    env,
    io::{BufWriter, Seek},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};
use yanzhou_engine::{Fault, Host, Input, output::ExportFile};

type Shared = Arc<Mutex<Host>>;
fn accepted(headers: &HeaderMap) -> bool {
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let valid = host
        .parse::<axum::http::uri::Authority>()
        .is_ok_and(|a| matches!(a.host(), "127.0.0.1" | "localhost" | "[::1]"));
    let same = headers
        .get(header::ORIGIN)
        .is_none_or(|o| o.as_bytes() == format!("http://{host}").as_bytes());
    valid && same && headers.get("x-yanzhou").is_some_and(|s| s == "1")
}

async fn assistant_measure(
    headers: HeaderMap,
    Json(request): Json<yanzhou_assistant::Measurement>,
) -> Response {
    if !accepted(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    match yanzhou_assistant::measure(request).await {
        Ok(result) => Json(json!({"result":result})).into_response(),
        Err(text) => failure(Fault::invalid(text)),
    }
}
async fn assistant_limits(
    headers: HeaderMap,
    Json(request): Json<yanzhou_assistant::Probe>,
) -> Response {
    if !accepted(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    match yanzhou_assistant::limits(request).await {
        Ok(result) => Json(json!({"result":result})).into_response(),
        Err(text) => failure(Fault::invalid(text)),
    }
}
async fn assistant_chat(
    headers: HeaderMap,
    Json(request): Json<yanzhou_assistant::Chat>,
) -> Response {
    if !accepted(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    match yanzhou_assistant::chat(request).await {
        Ok(message) => Json(json!({"result":message})).into_response(),
        Err(text) => failure(Fault::invalid(text)),
    }
}
async fn assistant_stream(
    headers: HeaderMap,
    Json(request): Json<yanzhou_assistant::Chat>,
) -> Response {
    if !accepted(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    // The adapter bounds the sum of deltas. Drop the upstream request as
    // soon as the author closes the tab, even if the model is still silent.
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    tokio::spawn(async move {
        let updates = tx.clone();
        let run = yanzhou_assistant::chat_stream(request, move |delta| {
            updates
                .send(json!({"delta":delta}).to_string() + "\n")
                .map_err(|_| "对话已关闭。")
        });
        let line = tokio::select! {
            biased;
            _=tx.closed()=>return,
            result=run=>match result{
                Ok(value)=>json!({"result":value}),
                Err(text)=>json!({"error":text}),
            }
        };
        let _ = tx.send(line.to_string() + "\n");
    });
    let stream = futures_util::stream::unfold(rx, |mut rx| async move {
        let line = rx.recv().await?;
        Some((Ok::<_, std::convert::Infallible>(line), rx))
    });
    (
        [
            (header::CONTENT_TYPE, "application/x-ndjson"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        Body::from_stream(stream),
    )
        .into_response()
}
async fn assistant_portrait(
    headers: HeaderMap,
    Json(request): Json<yanzhou_assistant::Portrait>,
) -> Response {
    if !accepted(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    match yanzhou_assistant::portrait(request).await {
        Ok(image) => Json(json!({"result":image})).into_response(),
        Err(text) => failure(Fault::invalid(text)),
    }
}
async fn assistant_cancel(headers: HeaderMap, Json(id): Json<String>) -> Response {
    if !accepted(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    yanzhou_assistant::cancel(&id);
    StatusCode::NO_CONTENT.into_response()
}

async fn dispatch(
    State(shared): State<Shared>,
    Path(method): Path<String>,
    headers: HeaderMap,
    params: Bytes,
) -> Response {
    if !accepted(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if !headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            let mime = v.split(';').next().unwrap_or_default().trim();
            mime.eq_ignore_ascii_case("application/json")
                || (mime.starts_with("application/") && mime.ends_with("+json"))
        })
    {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response();
    }
    let result = tokio::task::spawn_blocking(move || -> yanzhou_engine::Result<_> {
        let mut reply = Vec::with_capacity(256);
        reply.extend_from_slice(br#"{"result":"#);
        Host::dispatch(&shared, &method, Input::Bytes(&params), &mut reply)?;
        reply.push(b'}');
        Ok(reply)
    })
    .await;
    match result {
        Ok(Ok(data)) => ([(header::CONTENT_TYPE, "application/json")], data).into_response(),
        Ok(Err(error)) => failure(error),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
fn failure(error: Fault) -> Response {
    let status = match error.code {
        "conflict" | "stale" => StatusCode::CONFLICT,
        "missing" | "method" => StatusCode::NOT_FOUND,
        "format" | "invalid" => StatusCode::BAD_REQUEST,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (status, Json(json!({"error":error}))).into_response()
}

// Finish and validate the export before sending any bytes to the browser.
// An anonymous file keeps large event histories off the JS heap. The live
// database is unlocked before a potentially slow download starts.
async fn download(
    State(shared): State<Shared>,
    headers: HeaderMap,
    Json(request): Json<ExportFile>,
) -> Response {
    if !accepted(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let result = tokio::task::spawn_blocking(move || -> yanzhou_engine::Result<_> {
        let mut file = tempfile::tempfile()?;
        let mut host = shared
            .lock()
            .map_err(|_| Fault::new("internal", "引擎已停止，请重启。"))?;
        host.engine()?
            .write_export(request, BufWriter::new(&mut file))?;
        file.rewind()?;
        let size = file.metadata()?.len();
        Ok((file, size))
    })
    .await;
    match result {
        Ok(Ok((file, size))) => {
            let stream = tokio_util::io::ReaderStream::new(tokio::fs::File::from_std(file));
            let length = size.to_string();
            (
                [
                    (header::CONTENT_LENGTH, length.as_str()),
                    (header::CONTENT_TYPE, "application/octet-stream"),
                    (header::CONTENT_DISPOSITION, "attachment"),
                    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                ],
                Body::from_stream(stream),
            )
                .into_response()
        }
        Ok(Err(error)) => failure(error),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    match args.next().as_deref() {
        Some("schema") => {
            println!(
                "{}",
                serde_json::to_string_pretty(&yanzhou_engine::builtins().compile()?.schemas())?
            );
            return Ok(());
        }
        Some("check") => {
            let mut registry = yanzhou_engine::builtins();
            if let Some(dir) = args.next() {
                registry.load(&PathBuf::from(dir))?;
            }
            let plan = match args.next() {
                Some(path) => registry.compile_profile(&PathBuf::from(path))?,
                None => registry.compile()?,
            };
            println!("{}", serde_json::to_string_pretty(plan.report())?);
            return Ok(());
        }
        Some(_) => return Err("可选命令为 check [扩展目录 [模块配置]] 或 schema".into()),
        None => {}
    }
    let port: u16 = env::var("YANZHOU_PORT").unwrap_or("4318".into()).parse()?;
    let home = env::var_os("YANZHOU_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".local/web"));
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let mut engine = Host::new(home.clone());
    if let Err(err) = engine.engine() {
        eprintln!("启动检查失败。{err}");
    }
    let app=Router::new()
        .route("/api/v1/assistant/measure",post(assistant_measure).layer(DefaultBodyLimit::max(4*1024*1024)))
        .route("/api/v1/assistant/limits",post(assistant_limits).layer(DefaultBodyLimit::max(32*1024)))
        .route("/api/v1/assistant/stream",post(assistant_stream).layer(DefaultBodyLimit::max(1024*1024)))
        .route("/api/v1/assistant/chat",post(assistant_chat).layer(DefaultBodyLimit::max(1024*1024)))
        .route("/api/v1/assistant/portrait",post(assistant_portrait).layer(DefaultBodyLimit::max(64*1024)))
        .route("/api/v1/assistant/cancel",post(assistant_cancel).layer(DefaultBodyLimit::max(256)))
        .route("/api/v1/files/export",post(download))
        .route("/api/v1/{method}",post(dispatch))
        .route("/ready",get(||async{"yanzhou-web"}))
        .fallback_service(ServeDir::new("dist"))
        .layer(DefaultBodyLimit::max(64*1024*1024))
        .layer(SetResponseHeaderLayer::overriding(header::CACHE_CONTROL, HeaderValue::from_static("no-store")))
        .layer(SetResponseHeaderLayer::overriding(header::CONTENT_SECURITY_POLICY,HeaderValue::from_static(
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")))
        .with_state(Arc::new(Mutex::new(engine)));
    println!(
        "砚舟 · http://{} · {}",
        listener.local_addr()?,
        home.display()
    );
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_local_same_origin_browser_requests() {
        let mut headers = HeaderMap::new();
        headers.insert("host", "127.0.0.1:4318".parse().unwrap());
        assert!(!accepted(&headers));
        headers.insert("x-yanzhou", "1".parse().unwrap());
        assert!(accepted(&headers));
        headers.insert("origin", "http://127.0.0.1:4318".parse().unwrap());
        assert!(accepted(&headers));
        headers.insert("origin", "http://localhost:8080".parse().unwrap());
        assert!(!accepted(&headers));
        headers.remove("origin");
        headers.insert("host", "127.0.0.1.example.net".parse().unwrap());
        assert!(!accepted(&headers));
    }
}
