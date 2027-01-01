//! Only signed data can become an update. Feed links are version hints,
//! never download URLs, filenames or instructions.
use quick_xml::{Reader, events::Event};
use ring::signature::{ED25519, UnparsedPublicKey};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read},
    path::Path,
};
use yanzhou_engine::{Fault, Result};

pub(super) const REPO: &str = "https://github.com/simple-calcate/novel-agent";
pub(super) const MAX_META: u64 = 32 * 1024;
const KEY: &str = include_str!("../../update-key.hex");
const RELEASE: &str = include_str!("../../../../web/src/host/release.json");

pub(super) fn invalid() -> Fault {
    Fault::new(
        "update_manifest",
        "更新清单不适用于此版本或设备，已停止更新。",
    )
}

fn parse(raw: &str) -> Option<Version> {
    let v = Version::parse(raw).ok()?;
    let beta = v
        .pre
        .as_str()
        .strip_prefix("beta.")
        .and_then(|n| n.parse::<u32>().ok());
    (v.build.is_empty() && (v.pre.is_empty() || beta.is_some_and(|n| n > 0))).then_some(v)
}

fn current() -> Result<Version> {
    #[derive(Deserialize)]
    struct Build {
        version: String,
    }
    let build: Build = serde_json::from_str(RELEASE).map_err(|_| invalid())?;
    let v = parse(&build.version).ok_or_else(invalid)?;
    if build.version.split('-').next() != Some(env!("CARGO_PKG_VERSION")) {
        return Err(invalid());
    }
    Ok(v)
}

// Android versionCode and NSIS both use the numerical part. Every release,
// including promotion from beta, must increment it.
fn newer(candidate: &Version, installed: &Version) -> bool {
    (candidate.major, candidate.minor, candidate.patch)
        > (installed.major, installed.minor, installed.patch)
        && (!installed.pre.is_empty() || candidate.pre.is_empty())
}

pub(super) fn latest(feed: &[u8]) -> Result<Option<String>> {
    latest_for(feed, &current()?)
}

fn latest_for(feed: &[u8], installed: &Version) -> Result<Option<String>> {
    let prefix = format!("{REPO}/releases/tag/v");
    let mut xml = Reader::from_reader(feed);
    let mut latest = None::<Version>;
    let mut recognized = false;
    let mut finished = false;
    let mut in_entry = false;
    loop {
        match xml.read_event().map_err(|_| invalid())? {
            Event::Start(x) if x.name().as_ref() == "entry" => in_entry = true,
            Event::End(x) if x.name().as_ref() == "entry" => in_entry = false,
            Event::End(x) if x.name().as_ref() == "feed" => finished = true,
            Event::Empty(x) | Event::Start(x) if in_entry && x.name().as_ref() == "link" => {
                if let Some(a) = x.try_get_attribute("href").map_err(|_| invalid())?
                    && let Some(v) = a.value.strip_prefix(&prefix).and_then(parse)
                {
                    recognized = true;
                    // A more recent beta must never hide the latest stable release.
                    if newer(&v, installed) && latest.as_ref().is_none_or(|other| v > *other) {
                        latest = Some(v);
                    }
                }
            }
            Event::DocType(_) => return Err(invalid()),
            Event::Eof => break,
            _ => {}
        }
    }
    if !finished || !recognized {
        return Err(invalid());
    }
    Ok(latest.map(|v| v.to_string()))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Platform {
    Linux,
    Windows,
    Portable,
    Android,
}
impl Platform {
    pub(super) fn file(self) -> &'static str {
        match self {
            Self::Linux => "yanzhou-linux-x86_64.tar.gz",
            Self::Windows => "yanzhou-windows-x64-setup.exe",
            Self::Portable => "yanzhou-windows-x64.zip",
            Self::Android => "yanzhou-android.apk",
        }
    }
    fn key(self) -> &'static str {
        match self {
            Self::Linux => "linux-x86_64",
            Self::Windows => "windows-x64",
            Self::Portable => "windows-portable-x64",
            Self::Android => "android",
        }
    }
}

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Asset {
    file: String,
    bytes: u64,
    sha256: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Assets {
    #[serde(rename = "linux-x86_64")]
    linux: Asset,
    #[serde(rename = "windows-x64")]
    windows: Asset,
    #[serde(rename = "windows-portable-x64")]
    portable: Asset,
    android: Asset,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    schema: u8,
    product: String,
    version: String,
    notes: Vec<String>,
    assets: Assets,
}
#[derive(Debug, Serialize)]
pub struct Update {
    pub(super) version: String,
    pub(super) platform: &'static str,
    pub(super) notes: Vec<String>,
    pub(super) bytes: u64,
    pub(super) sha256: String,
    pub(super) ready: bool,
}

pub(super) fn validated(
    envelope: &[u8],
    target: Platform,
    expected: Option<&str>,
) -> Result<Update> {
    let key = hex::decode(KEY.trim()).map_err(|_| invalid())?;
    authenticate(envelope, target, expected, &key)
}

fn authenticate(
    envelope: &[u8],
    target: Platform,
    expected: Option<&str>,
    key: &[u8],
) -> Result<Update> {
    let untrusted = || {
        Fault::new(
            "update_signature",
            "更新签名未通过，已拦截。请稍后重新检查版本。",
        )
    };
    let (sig, data) = envelope.split_at_checked(64).ok_or_else(untrusted)?;
    if data.len() > MAX_META as usize {
        return Err(invalid());
    }
    UnparsedPublicKey::new(&ED25519, key)
        .verify(data, sig)
        .map_err(|_| untrusted())?;
    let m: Manifest = serde_json::from_slice(data).map_err(|_| invalid())?;
    let v = parse(&m.version).ok_or_else(invalid)?;
    if m.schema != 1
        || m.product != "studio.yanzhou.writer"
        || !newer(&v, &current()?)
        || expected.is_some_and(|tag| tag != m.version)
        || m.notes.len() > 12
        || m.notes
            .iter()
            .any(|note| note.chars().count() > 500 || note.chars().any(char::is_control))
    {
        return Err(invalid());
    }
    if m.assets.linux.file != Platform::Linux.file()
        || m.assets.windows.file != Platform::Windows.file()
        || m.assets.portable.file != Platform::Portable.file()
        || m.assets.android.file != Platform::Android.file()
    {
        return Err(invalid());
    }
    let a = match target {
        Platform::Linux => m.assets.linux,
        Platform::Android => m.assets.android,
        Platform::Windows => m.assets.windows,
        Platform::Portable => m.assets.portable,
    };
    if a.file != target.file()
        || !(1..=256 * 1024 * 1024).contains(&a.bytes)
        || a.sha256.len() != 64
        || !a
            .sha256
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    {
        return Err(invalid());
    }
    Ok(Update {
        version: m.version,
        platform: target.key(),
        notes: m.notes,
        bytes: a.bytes,
        sha256: a.sha256,
        ready: false,
    })
}

pub(super) fn corrupt() -> Fault {
    Fault::new(
        "update_integrity",
        "安装包的大小或 SHA-256 校验不符，已拦截。请重新下载。",
    )
}
pub(super) fn checked_file(path: &Path, expected: &Update) -> Result<File> {
    use std::io::Seek;
    let meta = fs::symlink_metadata(path).map_err(|_| corrupt())?;
    if !meta.is_file() || meta.len() != expected.bytes {
        return Err(corrupt());
    }
    let mut options = File::options();
    options.read(true);
    #[cfg(target_os = "windows")]
    {
        // Keep the checked installer protected from replacement until the
        // OS has created the installer process, including during the backup.
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        options.share_mode(FILE_SHARE_READ);
    }
    let mut file = options.open(path)?;
    let mut digest = Sha256::new();
    let read = io::copy(&mut (&mut file).take(expected.bytes + 1), &mut digest)?;
    if read != expected.bytes || hex::encode(digest.finalize()) != expected.sha256 {
        return Err(corrupt());
    }
    file.rewind()?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::{
        rand::SystemRandom,
        signature::{Ed25519KeyPair, KeyPair},
    };
    use serde_json::{Value, json};

    fn signer() -> Ed25519KeyPair {
        let key = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        Ed25519KeyPair::from_pkcs8(key.as_ref()).unwrap()
    }
    fn payload() -> Value {
        let mut assets = json!({});
        for platform in [
            Platform::Linux,
            Platform::Windows,
            Platform::Portable,
            Platform::Android,
        ] {
            assets[platform.key()] = json!({"file":platform.file(),"bytes":5,"sha256":hex::encode(Sha256::digest(b"valid"))});
        }
        json!({"schema":1,"product":"studio.yanzhou.writer","version":"99.2.0","notes":["验证"],"assets":assets})
    }
    fn envelope(signer: &Ed25519KeyPair, value: Value) -> Vec<u8> {
        let bytes = serde_json::to_vec(&value).unwrap();
        [signer.sign(&bytes).as_ref(), &bytes].concat()
    }

    #[test]
    fn signed_manifest_is_bound_to_product_tag_target_and_key() {
        let key = signer();
        let public = key.public_key().as_ref();
        let signed = envelope(&key, payload());
        for platform in [
            Platform::Linux,
            Platform::Windows,
            Platform::Portable,
            Platform::Android,
        ] {
            let offer = authenticate(&signed, platform, Some("99.2.0"), public).unwrap();
            assert_eq!(offer.platform, platform.key());
            assert!(!offer.ready);
        }
        let verify = |data: &[u8]| authenticate(data, Platform::Linux, Some("99.2.0"), public);
        assert!(authenticate(&signed, Platform::Linux, Some("99.1.0"), public).is_err());
        assert!(validated(&signed, Platform::Linux, None).is_err());
        assert!(verify(&signed[64..]).is_err());
        for offset in [0, 64, signed.len() - 1] {
            let mut damaged = signed.clone();
            damaged[offset] ^= 1;
            assert_eq!(verify(&damaged).unwrap_err().code, "update_signature");
        }
        for (path, replacement) in [
            ("/product", json!("other.application")),
            ("/schema", json!(2)),
            ("/assets/linux-x86_64/file", json!("../foo")),
            ("/assets/linux-x86_64/file", json!(Platform::Windows.file())),
            ("/assets/linux-x86_64/sha256", json!("short")),
            ("/assets/linux-x86_64/bytes", json!(0)),
            ("/assets/linux-x86_64/bytes", json!(300000000)),
            ("/notes", json!(["hello\ntext"])),
        ] {
            let mut body = payload();
            *body.pointer_mut(path).unwrap() = replacement;
            assert!(verify(&envelope(&key, body)).is_err(), "{path}");
        }
        for bad in [
            "0.0.1",
            env!("CARGO_PKG_VERSION"),
            "99.2.0-nightly",
            "v99.2.0",
            "99.2.0+test",
        ] {
            let mut body = payload();
            body["version"] = json!(bad);
            assert!(
                authenticate(&envelope(&key, body), Platform::Linux, None, public).is_err(),
                "{bad}"
            );
        }
        let mut body = payload();
        body["assets"]["linux-x86_64"]["url"] = json!("https://example.com/");
        assert!(verify(&envelope(&key, body)).is_err());
    }

    #[test]
    fn check_exact_bytes_again_after_download_and_before_install() {
        let key = signer();
        let update = authenticate(
            &envelope(&key, payload()),
            Platform::Android,
            None,
            key.public_key().as_ref(),
        )
        .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("package");
        fs::write(&file, "valid").unwrap();
        let mut contents = String::new();
        checked_file(&file, &update)
            .unwrap()
            .read_to_string(&mut contents)
            .unwrap();
        assert_eq!(contents, "valid");
        for data in ["other", "val", "valid+", ""] {
            fs::write(&file, data).unwrap();
            assert_eq!(
                checked_file(&file, &update).unwrap_err().code,
                "update_integrity"
            );
        }
        #[cfg(unix)]
        {
            let real = dir.path().join("real");
            fs::write(&real, "valid").unwrap();
            fs::remove_file(&file).unwrap();
            std::os::unix::fs::symlink(real, &file).unwrap();
            assert!(checked_file(&file, &update).is_err());
        }
    }

    #[test]
    fn feed_is_only_a_hint_and_stable_cannot_install_a_beta() {
        let link =
            |tag: &str| format!(r#"<entry><link href="{REPO}/releases/tag/v{tag}"/></entry>"#);
        let text = format!(
            "<feed>{}{}{}{}</feed>",
            link("98.1.0"),
            link("99.0.0"),
            link("99.9.9").replace("github.com", "example.org"),
            link("99.9.0-alpha")
        );
        assert_eq!(latest(text.as_bytes()).unwrap().as_deref(), Some("99.0.0"));
        assert_eq!(
            latest(format!("<feed>{}</feed>", link("0.1.0-beta.1")).as_bytes()).unwrap(),
            None
        );
        assert!(latest(b"<html>connection failed</html>").is_err());
        assert!(latest(&text.as_bytes()[..text.len() - 3]).is_err());
        let v = |s| parse(s).unwrap();
        let mixed = format!("<feed>{}{}</feed>", link("2.0.0-beta.1"), link("1.2.0"));
        for (installed, expected) in [
            ("1.0.0", Some("1.2.0")),
            ("1.2.0", None),
            ("1.1.0-beta.1", Some("2.0.0-beta.1")),
        ] {
            assert_eq!(
                latest_for(mixed.as_bytes(), &v(installed))
                    .unwrap()
                    .as_deref(),
                expected
            );
        }
        assert!(!newer(&v("1.0.1-beta.2"), &v("1.0.0")));
        assert!(newer(&v("1.0.1-beta.2"), &v("1.0.0-beta.1")));
        assert!(newer(&v("1.0.1"), &v("1.0.0-beta.1")));
        assert!(!newer(&v("1.0.1"), &v("1.0.1-beta.1")));
    }
}
