//! Compile closed, regenerated Rust into a disposable worker. The compiler
//! and program receive neither the original source nor the host environment.
//! Never open an executable from a manifest or a persisted plugin directory.
use super::check::{Iter, Node, Op, Unary};
use super::{FUEL, MAX_MARKS, MAX_TEXT, PluginInput, PluginOutput, Result, STEP, bad};
use crate::{Error, Kind};
use std::{
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};

fn rust(node: &Node) -> String {
    use Node as N;
    match node {
        N::Int(i) => format!("{i}i64"),
        N::Bool(b) => b.to_string(),
        N::Char(c) => format!("{c:?}"),
        N::Lit(s) => format!("{s:?}"),
        N::Load(i) => format!("s{i}"),
        N::Bind(i, x) => format!("let mut s{i} = {}", rust(x)),
        N::Set(i, op, x) => {
            let op = match op {
                Some(Op::Add) => "+=",
                Some(Op::Sub) => "-=",
                Some(Op::Mul) => "*=",
                None => "=",
                _ => unreachable!(),
            };
            format!("s{i} {op} {}", rust(x))
        }
        N::Block(body, returns) => {
            let mut stmts = body.iter().map(rust).collect::<Vec<_>>().join(";\n");
            if !returns {
                stmts.push(';');
            }
            format!("{{{stmts}}}")
        }
        N::If(c, y, n) => format!("if ({}) {{ {} }} else {{ {} }}", rust(c), rust(y), rust(n)),
        N::For(i, index, how, x, body) => {
            let x = rust(x);
            let iter = match how {
                Iter::Lines => format!("meter.read({x}).lines()"),
                Iter::Chars => format!("meter.read({x}).chars()"),
                Iter::Range(end) => format!("({x})..({})", rust(end)),
            };
            if let Some(slot) = index {
                return format!(
                    "for (idx, mut s{i}) in ({iter}).enumerate() {{ meter.charge({STEP}); let mut s{slot} = idx as i64; {} }}",
                    rust(body)
                );
            }
            format!(
                "for mut s{i} in {iter} {{ meter.charge({STEP}); {} }}",
                rust(body)
            )
        }
        N::Unary(op, x) => {
            let x = format!("meter.read({})", rust(x));
            use Unary::*;
            match op {
                Neg => format!("(-{x})"),
                Not => format!("(!{x})"),
                Cast => format!("({x} as i64)"),
                Bytes => format!("({x}.len() as i64)"),
                Lines => format!("({x}.lines().count() as i64)"),
                Chars => format!("({x}.chars().count() as i64)"),
                Trim => format!("{x}.trim()"),
                Abs => format!("{x}.abs()"),
                Whitespace => format!("{x}.is_whitespace()"),
                Digit => format!("{x}.is_ascii_digit()"),
                Alphabetic => format!("{x}.is_alphabetic()"),
                Emit => {
                    format!("{{ let v={x}; assert!(marks.len() < {MAX_MARKS}); marks.push(v); }}")
                }
            }
        }
        N::Binary(op, l, r) => {
            let l = format!("meter.read({})", rust(l));
            let r = format!("meter.read({})", rust(r));
            use Op::*;
            let op = match op {
                Add => "+",
                Sub => "-",
                Mul => "*",
                Div => "/",
                Rem => "%",
                Eq => "==",
                Ne => "!=",
                Lt => "<",
                Le => "<=",
                Gt => ">",
                Ge => ">=",
                And => "&&",
                Or => "||",
                Min => return format!("{l}.min({r})"),
                Max => return format!("{l}.max({r})"),
                Contains => return format!("{l}.contains({r})"),
                Starts => return format!("{l}.starts_with({r})"),
                Ends => return format!("{l}.ends_with({r})"),
                Matches => return format!("({l}.matches({r}).count() as i64)"),
            };
            format!("({l} {op} {r})")
        }
    }
}

fn source(program: &Node) -> String {
    format!(
        r#"{}
const MAX_TEXT: usize = {MAX_TEXT};
fn rule(s0:&str, [s1,s2,s3,s4]: [i64;4], marks:&mut Vec<i64>) -> i64 {{
    let meter = Meter(Cell::new({FUEL}));
    {}
}}
"#,
        include_str!("runner.rs"),
        rust(program)
    )
}

fn unavailable() -> Error {
    Error::new(Kind::Binding, "本机未能启动 Rust 编译器或独立插件进程。")
}
fn stopped() -> Error {
    bad("原生插件进程超时或已停止。")
}

fn command(exe: &Path, cwd: &Path) -> Command {
    let mut command = Command::new(exe);
    command
        .current_dir(cwd)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

// Do not search the manuscript directory, the temporary directory, or a
// relative PATH entry for an executable. The toolchain is trusted by the host.
fn compiler(paths: &[PathBuf]) -> Option<PathBuf> {
    let name = if cfg!(windows) { "rustc.exe" } else { "rustc" };
    paths.iter().map(|p| p.join(name)).find(|p| p.is_file())
}

fn compile(path: &Path, executable: &Path) -> Result<()> {
    let dirs: Vec<_> = std::env::split_paths(&std::env::var_os("PATH").ok_or_else(unavailable)?)
        .filter(|p| p.is_absolute())
        .collect();
    let mut cmd = command(&compiler(&dirs).ok_or_else(unavailable)?, path);
    cmd.env(
        "PATH",
        std::env::join_paths(&dirs).map_err(|_| unavailable())?,
    );
    for key in [
        "HOME",
        "USERPROFILE",
        "RUSTUP_HOME",
        "RUSTUP_TOOLCHAIN",
        "CARGO_HOME",
        "SystemRoot",
        "WINDIR",
        "LIB",
        "LIBPATH",
        "INCLUDE",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "LOCALAPPDATA",
        "APPDATA",
        "USERDOMAIN",
    ] {
        if let Some(v) = std::env::var_os(key) {
            cmd.env(key, v);
        }
    }
    for key in ["TMPDIR", "TEMP", "TMP"] {
        cmd.env(key, path);
    }
    let mut child = cmd
        .args([
            "--edition=2021",
            "--crate-type=bin",
            "--crate-name=keel_plugin",
            "-Coverflow-checks=yes",
            "-Copt-level=2",
            "-Cpanic=unwind",
            "-A",
            "warnings",
            "rule.rs",
            "-o",
        ])
        .arg(executable)
        .spawn()
        .map_err(|_| unavailable())?;
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        match child.try_wait() {
            Ok(Some(s)) => {
                return if s.success() {
                    Ok(())
                } else {
                    Err(unavailable())
                };
            }
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(unavailable());
            }
        }
    }
}

fn exchange(
    req: &PluginInput,
    stdin: &mut impl Write,
    stdout: &mut impl Read,
) -> io::Result<Option<PluginOutput>> {
    let mut buf = Vec::with_capacity(36 + req.text.len());
    buf.extend_from_slice(&(req.text.len() as u32).to_le_bytes());
    for n in [req.a, req.b, req.c, req.d] {
        buf.extend_from_slice(&n.to_le_bytes());
    }
    buf.extend_from_slice(req.text.as_bytes());
    stdin.write_all(&buf)?;
    stdin.flush()?;
    let mut len = [0];
    stdout.read_exact(&mut len)?;
    if len[0] == 255 {
        return Ok(None);
    }
    let n = len[0] as usize;
    if n > MAX_MARKS {
        return Err(io::Error::from(io::ErrorKind::InvalidData));
    }
    let mut number = || {
        let mut word = [0; 8];
        stdout.read_exact(&mut word)?;
        Ok::<_, io::Error>(i64::from_le_bytes(word))
    };
    let value = number()?;
    let marks = (0..n).map(|_| number()).collect::<io::Result<Vec<_>>>()?;
    Ok(Some(PluginOutput { value, marks }))
}

type Job = (PluginInput, mpsc::Sender<Option<PluginOutput>>);
struct Process {
    child: Child,
    jobs: mpsc::SyncSender<Job>,
}
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
pub(super) struct Worker {
    // Drop and reap before removing the directory, including on Windows.
    process: Mutex<Process>,
    #[cfg(not(unix))]
    _dir: tempfile::TempDir,
}
impl Worker {
    pub(super) fn build(node: &Node) -> Result<Self> {
        let mut builder = tempfile::Builder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(std::fs::Permissions::from_mode(0o700));
        }
        let dir = builder
            .prefix("keel-")
            .tempdir()
            .map_err(|_| unavailable())?;
        let path = dir.path().canonicalize().map_err(|_| unavailable())?;
        let src = path.join("rule.rs");
        let exe = path.join(if cfg!(windows) {
            "worker.exe"
        } else {
            "worker"
        });
        std::fs::write(&src, source(node)).map_err(|_| unavailable())?;
        compile(&path, &exe)?;
        std::fs::remove_file(src).map_err(|_| unavailable())?;
        let mut child = command(&exe, &path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|_| unavailable())?;
        let mut input = child.stdin.take().expect("piped stdin");
        let mut output = child.stdout.take().expect("piped stdout");
        let (jobs, queue) = mpsc::sync_channel::<Job>(1);
        let process = Process { child, jobs };
        // Unix can unlink a running program. Leave no executable or source
        // behind if the application is terminated without running drop.
        #[cfg(unix)]
        dir.close().map_err(|_| unavailable())?;
        thread::Builder::new()
            .name("keel-plugin-io".into())
            .spawn(move || {
                while let Ok((req, reply)) = queue.recv() {
                    let Ok(value) = exchange(&req, &mut input, &mut output) else {
                        break;
                    };
                    if reply.send(value).is_err() {
                        break;
                    }
                }
            })
            .map_err(|_| unavailable())?;
        Ok(Self {
            process: Mutex::new(process),
            #[cfg(not(unix))]
            _dir: dir,
        })
    }
    pub(super) fn run(&self, input: &PluginInput) -> Result<PluginOutput> {
        let mut process = self.process.lock().map_err(|_| stopped())?;
        let (tx, rx) = mpsc::channel();
        process
            .jobs
            .try_send((input.clone(), tx))
            .map_err(|_| stopped())?;
        match rx.recv_timeout(Duration::from_secs(2)) {
            Ok(Some(value)) => Ok(value),
            Ok(None) => Err(bad("插件超出预算、标记过多或整数运算无效。")),
            Err(_) => {
                let _ = process.child.kill();
                Err(stopped())
            }
        }
    }
}
