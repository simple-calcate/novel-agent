//! Lower a closed subset of Rust to typed slots. The result carries no
//! author-provided identifiers, token streams, paths, types or attributes.
use super::{Result, SLOTS, bad};
use proc_macro2::{TokenStream, TokenTree};
use syn::{BinOp, Block, Expr, ExprMethodCall, Lit, Pat, Stmt, Type, UnOp};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Ty {
    Number,
    Flag,
    Text,
    Char,
    Unit,
}
use Ty::{Flag, Number, Text, Unit};

#[derive(Clone, Copy)]
pub(super) enum Op {
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    And,
    Or,
    Min,
    Max,
    Contains,
    Starts,
    Ends,
    Matches,
}
#[derive(Clone, Copy)]
pub(super) enum Unary {
    Neg,
    Not,
    Bytes,
    Chars,
    Lines,
    Trim,
    Whitespace,
    Digit,
    Alphabetic,
    Abs,
    Cast,
    Emit,
}
pub(super) enum Iter {
    Lines,
    Chars,
    Range(Box<Node>),
}
pub(super) enum Node {
    Int(i64),
    Bool(bool),
    Lit(String),
    Char(char),
    Load(usize),
    Unary(Unary, Box<Node>),
    Binary(Op, Box<Node>, Box<Node>),
    Bind(usize, Box<Node>),
    Set(usize, Option<Op>, Box<Node>),
    Block(Vec<Node>, bool),
    If(Box<Node>, Box<Node>, Box<Node>),
    For(usize, Option<usize>, Iter, Box<Node>, Box<Node>),
}
use Node::*;
type Typed = (Node, Ty);

fn unsupported() -> crate::Error {
    bad(
        "仅支持受限 Rust 函数体，允许整数、条件、局部变量、文本统计、有限 for 循环与 emit。禁止任意调用、路径、宏和属性。",
    )
}
fn mismatch() -> crate::Error {
    bad("类型不匹配。text 是 &str，a、b、c、d 是 i64，条件须为 bool，末尾需返回 i64 表达式。")
}
fn require((node, actual): Typed, expected: Ty) -> Result<Node> {
    if actual == expected {
        Ok(node)
    } else {
        Err(mismatch())
    }
}

// Bound nesting and long unparenthesized expression chains before syn
// recursively parses them. Do not parse arbitrary items or whole files.
fn guard(tokens: TokenStream, depth: u8, count: &mut usize, operators: &mut usize) -> Result<()> {
    let mut chain = 0;
    for token in tokens {
        *count += 1;
        // A parenthesis or a semicolon resets the local chain but not the
        // recursive parse stack. Also cap operators across the whole source.
        if depth > 12 || *count > 320 || chain > 40 || *operators > 64 {
            return Err(bad("请拆分过长或嵌套过深的插件表达式。"));
        }
        match token {
            TokenTree::Group(g) => guard(g.stream(), depth + 1, count, operators)?,
            TokenTree::Punct(p) => match p.as_char() {
                '#' | '$' | '\'' | '@' | '?' | '~' => return Err(unsupported()),
                ';' => chain = 0,
                _ => {
                    *operators += 1;
                    chain += 1;
                }
            },
            TokenTree::Ident(s)
                if matches!(s.to_string().as_str(), "if" | "for" | "as" | "let") =>
            {
                *operators += 1
            }
            TokenTree::Ident(s)
                if matches!(
                    s.to_string().as_str(),
                    "unsafe"
                        | "extern"
                        | "mod"
                        | "impl"
                        | "trait"
                        | "struct"
                        | "use"
                        | "fn"
                        | "type"
                        | "loop"
                        | "while"
                        | "async"
                        | "const"
                        | "static"
                        | "macro_rules"
                        | "yield"
                        | "return"
                        | "continue"
                        | "break"
                        | "move"
                        | "match"
                ) =>
            {
                return Err(unsupported());
            }
            _ => {}
        }
    }
    Ok(())
}

pub(super) fn compile(source: &str) -> Result<Node> {
    // Tokenize the body alone. In particular it cannot close an enclosing
    // brace and inject a sibling item.
    let body: TokenStream = source.parse().map_err(|_| bad("Rust 引号或括号不配对。"))?;
    guard(body.clone(), 0, &mut 0, &mut 0)?;
    let group = proc_macro2::Group::new(proc_macro2::Delimiter::Brace, body);
    let block = syn::parse2::<Block>(TokenTree::Group(group).into())
        .map_err(|e| bad(format!("Rust 语法错误：{e}")))?;
    let mut env = Env(vec![
        ("text".into(), Text, false),
        ("a".into(), Number, false),
        ("b".into(), Number, false),
        ("c".into(), Number, false),
        ("d".into(), Number, false),
    ]);
    require(env.block(&block)?, Number)
}

struct Env(Vec<(String, Ty, bool)>);
impl Env {
    fn bind(&mut self, pat: &Pat, ty: Ty) -> Result<usize> {
        let pat = if let Pat::Type(ann) = pat {
            let matches = match (&*ann.ty, ty) {
                (Type::Path(p), Number) => p.qself.is_none() && p.path.is_ident("i64"),
                (Type::Path(p), Flag) => p.qself.is_none() && p.path.is_ident("bool"),
                (Type::Path(p), Ty::Char) => p.qself.is_none() && p.path.is_ident("char"),
                (Type::Reference(r), Text) => {
                    r.mutability.is_none()
                        && r.lifetime.is_none()
                        && matches!(&*r.elem, Type::Path(p) if p.qself.is_none() && p.path.is_ident("str"))
                }
                _ => false,
            };
            if !matches {
                return Err(mismatch());
            }
            &*ann.pat
        } else {
            pat
        };
        let Pat::Ident(p) = pat else {
            return Err(unsupported());
        };
        if self.0.len() >= SLOTS || p.by_ref.is_some() || p.subpat.is_some() || ty == Unit {
            return Err(unsupported());
        }
        let name = p.ident.to_string();
        if name == "emit" || self.0.iter().any(|(n, ..)| n == &name) {
            return Err(bad("请使用不同的局部变量名，不可覆盖输入或 emit。"));
        }
        let index = self.0.len();
        self.0.push((name, ty, p.mutability.is_some()));
        Ok(index)
    }
    fn variable(&self, e: &Expr) -> Result<(usize, Ty, bool)> {
        if let Expr::Path(p) = e
            && p.qself.is_none()
            && let Some(name) = p.path.get_ident()
        {
            if let Some((i, (_, ty, writable))) =
                self.0.iter().enumerate().find(|(_, (n, ..))| name == n)
            {
                return Ok((i, *ty, *writable));
            }
            return Err(bad(format!(
                "未知变量 {name}，可使用 text、a、b、c、d 或已声明的局部变量。"
            )));
        }
        Err(unsupported())
    }
    fn block(&mut self, block: &Block) -> Result<Typed> {
        let base = self.0.len();
        let mut body = Vec::new();
        let mut output = Unit;
        for (i, stmt) in block.stmts.iter().enumerate() {
            match stmt {
                Stmt::Local(local) => {
                    let init = local.init.as_ref().ok_or_else(unsupported)?;
                    if init.diverge.is_some() {
                        return Err(unsupported());
                    }
                    let (expr, ty) = self.expr(&init.expr)?;
                    let slot = self.bind(&local.pat, ty)?;
                    body.push(Bind(slot, Box::new(expr)));
                }
                Stmt::Expr(e, semi) => {
                    let (expr, ty) = self.expr(e)?;
                    if semi.is_none() && i + 1 == block.stmts.len() {
                        output = ty;
                    } else if ty != Unit {
                        return Err(bad("不要丢弃表达式的值。返回结果的最后一行请去掉分号。"));
                    }
                    body.push(expr);
                }
                _ => return Err(unsupported()),
            }
        }
        self.0.truncate(base);
        Ok((Node::Block(body, output != Unit), output))
    }
    fn number(&mut self, e: &Expr) -> Result<Node> {
        require(self.expr(e)?, Number)
    }
    fn expr(&mut self, e: &Expr) -> Result<Typed> {
        match e {
            Expr::Paren(p) => self.expr(&p.expr),
            Expr::Block(b) if b.label.is_none() => self.block(&b.block),
            Expr::Lit(l) => match &l.lit {
                Lit::Int(n) if matches!(n.suffix(), "" | "i64") => Ok((
                    Int(n.base10_parse().map_err(|_| bad("整数超出 i64 范围。"))?),
                    Number,
                )),
                Lit::Bool(b) => Ok((Bool(b.value), Flag)),
                Lit::Str(s) if s.suffix().is_empty() => Ok((Node::Lit(s.value()), Text)),
                Lit::Char(c) if c.suffix().is_empty() => Ok((Char(c.value()), Ty::Char)),
                _ => Err(unsupported()),
            },
            Expr::Path(_) => {
                let (i, ty, _) = self.variable(e)?;
                Ok((Load(i), ty))
            }
            Expr::Cast(c) if matches!(&*c.ty, Type::Path(p) if p.qself.is_none() && p.path.is_ident("i64")) =>
            {
                let (x, t) = self.expr(&c.expr)?;
                if !matches!(t, Number | Flag | Ty::Char) {
                    return Err(mismatch());
                }
                Ok((Node::Unary(Unary::Cast, Box::new(x)), Number))
            }
            Expr::Unary(u) => {
                let (x, t) = self.expr(&u.expr)?;
                let op = match (&u.op, t) {
                    (UnOp::Not(_), Flag) => Unary::Not,
                    (UnOp::Neg(_), Number) => Unary::Neg,
                    _ => return Err(mismatch()),
                };
                Ok((Node::Unary(op, Box::new(x)), t))
            }
            Expr::If(i) => {
                let test = require(self.expr(&i.cond)?, Flag)?;
                let (yes, t) = self.block(&i.then_branch)?;
                let no = if let Some((_, e)) = &i.else_branch {
                    require(self.expr(e)?, t)?
                } else if t == Unit {
                    Node::Block(Vec::new(), false)
                } else {
                    return Err(mismatch());
                };
                Ok((If(Box::new(test), Box::new(yes), Box::new(no)), t))
            }
            Expr::ForLoop(f) if f.label.is_none() => {
                let (source, index, item) = match (&*f.expr, &*f.pat) {
                    (Expr::MethodCall(m), Pat::Tuple(p))
                        if plain(m)
                            && m.method == "enumerate"
                            && m.args.is_empty()
                            && p.elems.len() == 2 =>
                    {
                        (&*m.receiver, Some(&p.elems[0]), &p.elems[1])
                    }
                    _ => (&*f.expr, None, &*f.pat),
                };
                let (iter, input, t) = match source {
                    Expr::MethodCall(m) if plain(m) && m.args.is_empty() => {
                        let input = require(self.expr(&m.receiver)?, Text)?;
                        if m.method == "lines" {
                            (Iter::Lines, input, Text)
                        } else if m.method == "chars" {
                            (Iter::Chars, input, Ty::Char)
                        } else {
                            return Err(unsupported());
                        }
                    }
                    Expr::Range(r) if matches!(r.limits, syn::RangeLimits::HalfOpen(_)) => {
                        let from = self.number(r.start.as_deref().ok_or_else(unsupported)?)?;
                        let to = self.number(r.end.as_deref().ok_or_else(unsupported)?)?;
                        (Iter::Range(Box::new(to)), from, Number)
                    }
                    _ => return Err(bad("for 支持 text.lines()、text.chars() 或 start..end。")),
                };
                let base = self.0.len();
                let index = index.map(|p| self.bind(p, Number)).transpose()?;
                let i = self.bind(item, t)?;
                let body = require(self.block(&f.body)?, Unit)?;
                self.0.truncate(base);
                Ok((For(i, index, iter, Box::new(input), Box::new(body)), Unit))
            }
            Expr::Assign(a) => self.assign(&a.left, &a.right, None),
            Expr::Binary(b) => self.binary(b),
            Expr::MethodCall(m) if plain(m) => self.method(m),
            Expr::Call(c)
                if c.args.len() == 1
                    && matches!(&*c.func, Expr::Path(p) if p.qself.is_none() && p.path.is_ident("emit")) =>
            {
                Ok((
                    Node::Unary(Unary::Emit, Box::new(self.number(&c.args[0])?)),
                    Unit,
                ))
            }
            _ => Err(unsupported()),
        }
    }
    fn assign(&mut self, l: &Expr, r: &Expr, op: Option<Op>) -> Result<Typed> {
        let (i, t, mutable) = self.variable(l)?;
        if !mutable {
            return Err(bad("只能为 let mut 声明的变量赋值。"));
        }
        if op.is_some() && t != Number {
            return Err(mismatch());
        }
        let node = require(self.expr(r)?, t)?;
        Ok((Set(i, op, Box::new(node)), Unit))
    }
    fn binary(&mut self, b: &syn::ExprBinary) -> Result<Typed> {
        use BinOp as B;
        let (op, input, result) = match &b.op {
            B::AddAssign(_) => return self.assign(&b.left, &b.right, Some(Op::Add)),
            B::SubAssign(_) => return self.assign(&b.left, &b.right, Some(Op::Sub)),
            B::MulAssign(_) => return self.assign(&b.left, &b.right, Some(Op::Mul)),
            B::Add(_) => (Op::Add, Some(Number), Number),
            B::Sub(_) => (Op::Sub, Some(Number), Number),
            B::Mul(_) => (Op::Mul, Some(Number), Number),
            B::Div(_) => (Op::Div, Some(Number), Number),
            B::Rem(_) => (Op::Rem, Some(Number), Number),
            B::And(_) => (Op::And, Some(Flag), Flag),
            B::Or(_) => (Op::Or, Some(Flag), Flag),
            B::Lt(_) => (Op::Lt, Some(Number), Flag),
            B::Le(_) => (Op::Le, Some(Number), Flag),
            B::Gt(_) => (Op::Gt, Some(Number), Flag),
            B::Ge(_) => (Op::Ge, Some(Number), Flag),
            B::Eq(_) => (Op::Eq, None, Flag),
            B::Ne(_) => (Op::Ne, None, Flag),
            _ => return Err(unsupported()),
        };
        let (l, t) = self.expr(&b.left)?;
        if t == Unit || input.is_some_and(|expect| t != expect) {
            return Err(mismatch());
        }
        let r = require(self.expr(&b.right)?, t)?;
        Ok((Binary(op, Box::new(l), Box::new(r)), result))
    }
    fn method(&mut self, m: &ExprMethodCall) -> Result<Typed> {
        if m.method == "count"
            && m.args.is_empty()
            && let Expr::MethodCall(chain) = &*m.receiver
            && plain(chain)
        {
            let l = require(self.expr(&chain.receiver)?, Text)?;
            if chain.args.is_empty() && (chain.method == "chars" || chain.method == "lines") {
                return Ok((
                    Node::Unary(
                        if chain.method == "chars" {
                            Unary::Chars
                        } else {
                            Unary::Lines
                        },
                        Box::new(l),
                    ),
                    Number,
                ));
            }
            if chain.method == "matches" && chain.args.len() == 1 {
                return self.pattern(l, Op::Matches, &chain.args[0]);
            }
            return Err(unsupported());
        }
        let (l, t) = self.expr(&m.receiver)?;
        if m.args.len() == 1 {
            let r = &m.args[0];
            if t == Number && (m.method == "max" || m.method == "min") {
                let op = if m.method == "max" { Op::Max } else { Op::Min };
                return Ok((Binary(op, Box::new(l), Box::new(self.number(r)?)), Number));
            }
            if t == Text {
                let op = match m.method.to_string().as_str() {
                    "contains" => Op::Contains,
                    "starts_with" => Op::Starts,
                    "ends_with" => Op::Ends,
                    _ => return Err(unsupported()),
                };
                return self.pattern(l, op, r);
            }
        }
        if !m.args.is_empty() {
            return Err(unsupported());
        }
        let (op, out) = match (t, m.method.to_string().as_str()) {
            (Text, "len") => (Unary::Bytes, Number),
            (Text, "trim") => (Unary::Trim, Text),
            (Ty::Char, "is_whitespace") => (Unary::Whitespace, Flag),
            (Ty::Char, "is_ascii_digit") => (Unary::Digit, Flag),
            (Ty::Char, "is_alphabetic") => (Unary::Alphabetic, Flag),
            (Number, "abs") => (Unary::Abs, Number),
            (Text, "is_empty") => {
                return Ok((
                    Binary(Op::Eq, Box::new(l), Box::new(Node::Lit(String::new()))),
                    Flag,
                ));
            }
            _ => return Err(unsupported()),
        };
        Ok((Node::Unary(op, Box::new(l)), out))
    }
    fn pattern(&mut self, l: Node, op: Op, r: &Expr) -> Result<Typed> {
        let (r, t) = self.expr(r)?;
        if !matches!(t, Text | Ty::Char) {
            return Err(mismatch());
        }
        Ok((
            Binary(op, Box::new(l), Box::new(r)),
            if matches!(op, Op::Matches) {
                Number
            } else {
                Flag
            },
        ))
    }
}
fn plain(m: &ExprMethodCall) -> bool {
    m.turbofish.is_none()
}
