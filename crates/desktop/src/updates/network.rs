use super::manifest::{MAX_META, Platform, REPO, Update, corrupt, invalid, latest, validated};
use reqwest::{Client, Response, Url, redirect::Policy};
use sha2::{Digest, Sha256};
use std::{path::Path, time::Duration};
use tokio::io::AsyncWriteExt;
use yanzhou_engine::{Fault, Result};

fn allowed(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
            )
        )
}
fn client() -> Result<Client> {
    Client::builder()
        .user_agent(concat!("Yanzhou/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .referer(false)
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() > 4 || !allowed(attempt.url()) {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .connect_timeout(Duration::from_secs(12))
        .read_timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| offline())
}
fn offline() -> Fault {
    Fault::new(
        "update_network",
        "无法连接 GitHub 或传输已中断，请检查网络后重试。",
    )
}
async fn get(client: &Client, url: String, max: u64, timeout: u64) -> Result<Response> {
    let url = Url::parse(&url).map_err(|_| invalid())?;
    if !allowed(&url) {
        return Err(invalid());
    }
    let r = client
        .get(url)
        .timeout(Duration::from_secs(timeout))
        .send()
        .await
        .map_err(|_| offline())?;
    if r.status() == 404 {
        return Err(Fault::new(
            "update_missing",
            "新版发布文件尚未齐全，请稍后重试。",
        ));
    }
    if r.status() != 200 {
        return Err(offline());
    }
    if r.content_length().is_some_and(|bytes| bytes > max) {
        return Err(corrupt());
    }
    Ok(r)
}
async fn small(client: &Client, url: String, max: u64) -> Result<Vec<u8>> {
    let mut response = get(client, url, max, 25).await?;
    let mut out = vec![];
    while let Some(chunk) = response.chunk().await.map_err(|_| offline())? {
        if out.len() + chunk.len() > max as usize {
            return Err(invalid());
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}
pub(super) async fn discover(platform: Platform) -> Result<Option<(Update, Vec<u8>)>> {
    let client = client()?;
    let feed = small(&client, format!("{REPO}/releases.atom"), 2 * 1024 * 1024).await?;
    let Some(tag) = latest(&feed)? else {
        return Ok(None);
    };
    let base = format!("{REPO}/releases/download/v{tag}/yanzhou-update.json");
    let (mut envelope, manifest) = tokio::try_join!(
        small(&client, format!("{base}.sig"), 64),
        small(&client, base, MAX_META)
    )?;
    if envelope.len() != 64 {
        return Err(invalid());
    }
    envelope.extend_from_slice(&manifest);
    let update = validated(&envelope, platform, Some(&tag))?;
    Ok(Some((update, envelope)))
}

pub(super) async fn download(
    dir: &Path,
    platform: Platform,
    update: &Update,
    progress: impl Fn(u64),
) -> Result<()> {
    let file = platform.file();
    let url = format!("{REPO}/releases/download/v{}/{file}", update.version);
    let mut response = get(&client()?, url, update.bytes, 900).await?;
    if response
        .content_length()
        .is_some_and(|size| size != update.bytes)
    {
        return Err(corrupt());
    }
    let (tmp, pending) = tempfile::NamedTempFile::new_in(dir)?.into_parts();
    let mut output = tokio::fs::File::from_std(tmp);
    let mut digest = Sha256::new();
    let (mut total, mut last) = (0u64, 0u64);
    while let Some(chunk) = response.chunk().await.map_err(|_| offline())? {
        total += chunk.len() as u64;
        if total > update.bytes {
            return Err(corrupt());
        }
        digest.update(&chunk);
        output
            .write_all(&chunk)
            .await
            .map_err(|_| Fault::new("update_space", "无法写入安装包，请检查设备剩余空间。"))?;
        if total - last >= 256 * 1024 || total == update.bytes {
            progress(total);
            last = total;
        }
    }
    if total != update.bytes || hex::encode(digest.finalize()) != update.sha256 {
        return Err(corrupt());
    }
    output.flush().await?;
    output.sync_all().await?;
    drop(output);
    pending
        .persist(dir.join(file))
        .map_err(|e| Fault::from(e.error))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn redirects_are_only_to_github_release_storage() {
        for bad in [
            "http://github.com/a",
            "https://github.com@other.org",
            "https://github.com.evil.org",
            "https://u:p@github.com",
            "https://github.com:444/",
            "file:///tmp/cache",
            "https://127.0.0.1/",
        ] {
            assert!(!allowed(&Url::parse(bad).unwrap()), "{bad}");
        }
        assert!(allowed(
            &Url::parse(
                "https://release-assets.githubusercontent.com/github-production-release-asset/a"
            )
            .unwrap()
        ));
    }
    #[tokio::test]
    #[ignore = "downloads the original, public Linux archive for a transport check"]
    async fn live_package_checks_bytes_and_discards_partial_downloads() {
        let dir = tempfile::tempdir().unwrap();
        let target = Platform::Linux;
        let release = Update {
            version: "0.1.0-beta.1".into(),
            platform: "linux-x86_64",
            notes: vec![],
            ready: false,
            bytes: 11_819_469,
            sha256: "e0148869c606535c1f17c328329301d7cfbeeb38dd17a0ac5c512b474b0c3128".into(),
        };
        let received = std::cell::Cell::new(0);
        download(dir.path(), target, &release, |n| received.set(n))
            .await
            .unwrap();
        assert_eq!(received.get(), release.bytes);
        let path = dir.path().join(target.file());
        super::super::manifest::checked_file(&path, &release).unwrap();
        std::fs::remove_file(&path).unwrap();
        let mut bad = release;
        bad.sha256 = "0".repeat(64);
        assert_eq!(
            download(dir.path(), target, &bad, |_| {})
                .await
                .unwrap_err()
                .code,
            "update_integrity"
        );
        assert_eq!(dir.path().read_dir().unwrap().count(), 0);
    }
    #[tokio::test]
    #[ignore = "reads the public GitHub release stream"]
    async fn live_feed() {
        let client = client().unwrap();
        let data = small(&client, format!("{REPO}/releases.atom"), 2 * 1024 * 1024)
            .await
            .unwrap();
        println!("Eligible GitHub version: {:?}", latest(&data).unwrap());
        let sums = small(
            &client,
            format!("{REPO}/releases/download/v0.1.0-beta.1/SHA256SUMS.txt"),
            1024,
        )
        .await
        .unwrap();
        assert!(
            String::from_utf8(sums)
                .unwrap()
                .contains("yanzhou-android.apk")
        );
    }
}
