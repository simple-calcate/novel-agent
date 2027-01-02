// Standalone Rust prelude for one process. The function appended by Keel
// is produced entirely from checked nodes. No dynamic code loader.
#![forbid(unsafe_code)]
use std::cell::Cell;
use std::io::{Read, Write};

trait Size {
    fn size(self) -> usize;
}
impl Size for i64 {
    fn size(self) -> usize {
        0
    }
}
impl Size for bool {
    fn size(self) -> usize {
        0
    }
}
impl Size for char {
    fn size(self) -> usize {
        self.len_utf8()
    }
}
impl Size for &str {
    fn size(self) -> usize {
        self.len()
    }
}
struct Meter(Cell<usize>);
impl Meter {
    #[inline]
    fn charge(&self, n: usize) {
        self.0.set(self.0.get().checked_sub(n).expect("budget"));
    }
    #[inline]
    fn read<T: Size + Copy>(&self, v: T) -> T {
        self.charge(v.size());
        v
    }
}

fn main() -> std::io::Result<()> {
    std::panic::set_hook(Box::new(|_| {}));
    let mut input = std::io::stdin().lock();
    let mut output = std::io::stdout().lock();
    loop {
        let mut size = [0; 4];
        if input.read_exact(&mut size).is_err() {
            break;
        }
        let n = u32::from_le_bytes(size) as usize;
        if n > MAX_TEXT {
            break;
        }
        let mut args = [0_i64; 4];
        for arg in &mut args {
            let mut word = [0; 8];
            input.read_exact(&mut word)?;
            *arg = i64::from_le_bytes(word);
        }
        let mut text = vec![0; n];
        input.read_exact(&mut text)?;
        let Ok(s) = std::str::from_utf8(&text) else {
            break;
        };
        let result = std::panic::catch_unwind(|| {
            let mut marks = Vec::new();
            let value = rule(s, args, &mut marks);
            (value, marks)
        });
        if let Ok((value, marks)) = result {
            output.write_all(&[marks.len() as u8])?;
            output.write_all(&value.to_le_bytes())?;
            for n in marks {
                output.write_all(&n.to_le_bytes())?;
            }
        } else {
            output.write_all(&[255])?;
        }
        output.flush()?;
    }
    Ok(())
}
