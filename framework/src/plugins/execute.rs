use super::check::{Iter, Node, Op, Unary};
use super::{FUEL, MAX_MARKS, PluginInput, PluginOutput, Result, SLOTS, STEP, bad};

#[derive(Clone, Copy, PartialEq)]
enum Value<'a> {
    I(i64),
    B(bool),
    C(char),
    S(&'a str),
    Unit,
}
use Value::*;
impl<'a> Value<'a> {
    fn bytes(self) -> usize {
        match self {
            S(s) => s.len(),
            C(c) => c.len_utf8(),
            _ => 0,
        }
    }
    fn text(self) -> &'a str {
        let S(s) = self else {
            unreachable!("checked string")
        };
        s
    }
    fn num(self) -> i64 {
        let I(i) = self else {
            unreachable!("checked integer")
        };
        i
    }
}
struct Frame<'a> {
    vars: [Value<'a>; SLOTS],
    fuel: usize,
    marks: Vec<i64>,
}
pub(super) fn run(program: &Node, input: &PluginInput) -> Result<PluginOutput> {
    let mut state = Frame {
        vars: [Unit; SLOTS],
        fuel: FUEL,
        marks: vec![],
    };
    state.vars[..5].copy_from_slice(&[
        S(&input.text),
        I(input.a),
        I(input.b),
        I(input.c),
        I(input.d),
    ]);
    let value = state.eval(program)?.num();
    Ok(PluginOutput {
        value,
        marks: state.marks,
    })
}

fn math() -> crate::Error {
    bad("插件整数溢出或除数为零。")
}
impl<'a> Frame<'a> {
    fn charge(&mut self, cost: usize) -> Result<()> {
        self.fuel = self
            .fuel
            .checked_sub(cost)
            .ok_or_else(|| bad("插件执行超出计算预算。"))?;
        Ok(())
    }
    fn eval(&mut self, node: &'a Node) -> Result<Value<'a>> {
        use Node as N;
        Ok(match node {
            N::Int(i) => I(*i),
            N::Char(c) => C(*c),
            N::Bool(b) => B(*b),
            N::Lit(s) => S(s),
            N::Load(i) => self.vars[*i],
            N::Block(stmts, returns) => {
                let mut last = Unit;
                for stmt in stmts {
                    last = self.eval(stmt)?;
                }
                if *returns { last } else { Unit }
            }
            N::Bind(i, x) => {
                self.vars[*i] = self.eval(x)?;
                Unit
            }
            N::Set(i, op, x) => {
                let rhs = self.eval(x)?;
                self.vars[*i] = if let Some(op) = op {
                    self.binary(*op, self.vars[*i], rhs)?
                } else {
                    rhs
                };
                Unit
            }
            N::If(test, yes, no) => {
                if self.eval(test)? == B(true) {
                    self.eval(yes)?
                } else {
                    self.eval(no)?
                }
            }
            N::For(i, index, iter, x, body) => {
                let input = self.eval(x)?;
                self.charge(input.bytes())?;
                match iter {
                    Iter::Range(end) => {
                        let end = self.eval(end)?.num();
                        for (k, n) in (input.num()..end).enumerate() {
                            if let Some(slot) = index {
                                self.vars[*slot] = I(k as i64);
                            }
                            self.step(*i, I(n), body)?;
                        }
                    }
                    Iter::Chars => {
                        for (k, c) in input.text().chars().enumerate() {
                            if let Some(slot) = index {
                                self.vars[*slot] = I(k as i64);
                            }
                            self.step(*i, C(c), body)?;
                        }
                    }
                    Iter::Lines => {
                        for (k, s) in input.text().lines().enumerate() {
                            if let Some(slot) = index {
                                self.vars[*slot] = I(k as i64);
                            }
                            self.step(*i, S(s), body)?;
                        }
                    }
                }
                Unit
            }
            N::Unary(op, x) => {
                let v = self.eval(x)?;
                self.charge(v.bytes())?;
                use Unary::*;
                match (op, v) {
                    (Emit, I(n)) => {
                        if self.marks.len() >= MAX_MARKS {
                            return Err(bad("插件单次最多输出 64 个标记。"));
                        }
                        self.marks.push(n);
                        Unit
                    }
                    (Cast, I(_)) => v,
                    (Cast, B(b)) => I(b.into()),
                    (Cast, C(c)) => I(c as i64),
                    (Neg, I(n)) => I(n.checked_neg().ok_or_else(math)?),
                    (Abs, I(n)) => I(n.checked_abs().ok_or_else(math)?),
                    (Not, B(b)) => B(!b),
                    (Chars, S(s)) => I(s.chars().count() as i64),
                    (Lines, S(s)) => I(s.lines().count() as i64),
                    (Bytes, S(s)) => I(s.len() as i64),
                    (Trim, S(s)) => S(s.trim()),
                    (Whitespace, C(c)) => B(c.is_whitespace()),
                    (Digit, C(c)) => B(c.is_ascii_digit()),
                    (Alphabetic, C(c)) => B(c.is_alphabetic()),
                    _ => unreachable!("checked unary operand"),
                }
            }
            N::Binary(op, l, r) => {
                let left = self.eval(l)?;
                match (op, left) {
                    (Op::And, B(false)) | (Op::Or, B(true)) => left,
                    _ => {
                        let right = self.eval(r)?;
                        self.binary(*op, left, right)?
                    }
                }
            }
        })
    }
    fn step(&mut self, i: usize, v: Value<'a>, body: &'a Node) -> Result<()> {
        self.charge(STEP)?;
        self.vars[i] = v;
        self.eval(body)?;
        Ok(())
    }
    fn binary(&mut self, op: Op, l: Value<'a>, r: Value<'a>) -> Result<Value<'a>> {
        self.charge(l.bytes() + r.bytes())?;
        use Op::*;
        Ok(match (op, l, r) {
            (Eq, ..) => B(l == r),
            (Ne, ..) => B(l != r),
            (And | Or, ..) => r,
            (_, S(s), pat) => {
                let mut buf = [0; 4];
                let p = match pat {
                    C(c) => &*c.encode_utf8(&mut buf),
                    S(p) => p,
                    _ => unreachable!(),
                };
                match op {
                    Matches => I(s.matches(p).count() as i64),
                    Contains => B(s.contains(p)),
                    Starts => B(s.starts_with(p)),
                    Ends => B(s.ends_with(p)),
                    _ => unreachable!("checked text operation"),
                }
            }
            (_, I(a), I(b)) => match op {
                Add => I(a.checked_add(b).ok_or_else(math)?),
                Sub => I(a.checked_sub(b).ok_or_else(math)?),
                Mul => I(a.checked_mul(b).ok_or_else(math)?),
                Div => I(a.checked_div(b).ok_or_else(math)?),
                Rem => I(a.checked_rem(b).ok_or_else(math)?),
                Min => I(a.min(b)),
                Max => I(a.max(b)),
                Lt => B(a < b),
                Le => B(a <= b),
                Gt => B(a > b),
                Ge => B(a >= b),
                _ => unreachable!("checked integer operation"),
            },
            _ => unreachable!("checked binary operand types"),
        })
    }
}
