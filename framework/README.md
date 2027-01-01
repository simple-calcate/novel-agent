# Keel · 原生模块装配与调度

Keel 是一个可独立使用的 Rust 库。它把模块选择、依赖检查、服务注入和执行顺序的确定放在装配阶段。运行中的游戏持有一个调度表，服务型应用可以持有一组确定类型的处理函数。窗口、网络、文件权限、数据库和具体世界状态由使用它的应用管理。

## 接入项目

需要 Rust 1.91 或更高版本。把本目录整体放在游戏项目的 `vendor/keel`，在项目的 Cargo.toml 中添加下面的依赖。

```toml
[dependencies]
keel-runtime = { path = "vendor/keel" }
```

默认只使用标准库和 `semver`。如果还需要 JSON 接口，在依赖项中启用 `features = ["rpc"]`。核心层不要求安装 Node、数据库、图形后端或异步运行时。

从本目录运行验证和示例。

```sh
cargo test --no-default-features --all-targets
cargo test --all-features
cargo run --release --no-default-features --example arena
```

[arena](examples/arena.rs) 在同一份世界数据上模拟 16,384 个物体。不同的渲染间隔驱动同一条 60 Hz 逻辑时间线。第 240 个逻辑步结束后，物理规则从地球切换为月球，最终对照直接调用 Rust 函数的结果，比较全部位置、速度、碰撞次数和步数。示例最后分别以 1、256 和 16,384 个物体，对比直接调用、预编译规则和运行时参数，报告每个逻辑步的本机中位耗时。它是无图形的 CPU 测试，无法推断渲染帧率。

## 最小游戏循环

```rust
use keel_runtime::{FixedClock, Live, Manifest, Module, Pipeline, Registry, Result, Schedule};
use std::time::Duration;

#[derive(Default)]
struct World { x: i32 }

fn build(fast: bool) -> Result<Schedule<World>> {
    let mut registry = Registry::<Pipeline<World>>::default();
    registry.add(
        Manifest::new("movement", "移动")
            .depends("rules", "^1")
            .asks("system.register"),
        &["system.register"],
        |b| {
            let speed = *b.resolve::<i32>("rules")?;
            b.system(0, "movement.step", move |w| w.x += speed)
        },
    );
    registry.register(
        Module::new(Manifest::new("rules", "规则"), |b| b.provide(2_i32))
            .variant("fast", |b| b.provide(5_i32)),
        &[],
    );
    if fast {
        registry.compile_selected([("rules".into(), "fast".into())].into())
    } else {
        registry.compile()
    }
}

fn main() -> Result<()> {
    let mut world = World::default();
    let mut live = Live::new(build(false)?);
    let mut clock = FixedClock::new(60, 8)?;
    for _ in 0..clock.advance(Duration::from_millis(34)).count {
        live.current().run(&mut world);
    }
    let ticket = live.ticket();
    let next = build(true)?;
    let previous = live.publish(ticket, next)?;
    live.current().run(&mut world);
    assert_eq!(world.x, 9);
    drop(previous);
    Ok(())
}
```

## 执行约定

- `Registry<A>` 先检查模块标识、版本、依赖、授权和实现选择。可用模块以标识字典序决定先后。整个依赖图通过才安装。重复标识、未知实现、缺失依赖和环都返回错误。环会给出实际路径。
- `Module::variant` 为同一清单提供多个已链接的实现，省略选择即使用默认实现。`Registry::replace` 可以在装配前按标识更换一整个模块，原有授权保持不变，依赖与版本会重新校验。
- `provide` 和 `resolve` 在安装阶段使用。按提供方标识和 Rust 类型定位服务，消费者必须声明直接依赖。同一模块可提供多种服务。同种底层类型的两种用途可用不同的新类型区分。服务表在装配结束时销毁，只有被处理函数持有的服务继续存在。
- `Pipeline<W, P>` 可用有序枚举定义阶段。阶段优先级高于模块顺序，同一阶段先按依赖顺序，再按模块内部注册顺序。每个步骤处理一整批实体。运行过程中每步一次间接调用，调度器不分配内存、不查表、不加锁。步骤内部的成本取决于应用代码。
- `schedule.systems()` 返回实际执行顺序。`schedule.phase(&Phase::Tick)` 返回一个借用调度表的阶段。绑定后在固定步循环内调用 `tick.run(&mut world)`，再按显示帧率运行绘制阶段。重新装配后重新绑定，旧阶段不会错用新计划中的位置。[独立频率测试](tests/assembly.rs)还演示了如何把含有 `Rc` 的线程本地数据留在主线程，在后台编译执行计划。
- `FixedClock` 用整数保留不足一步的余量。每帧最多追赶指定步数，超出的完整步记在 `skipped`。插值比例 `alpha` 只用于显示。需要精确回放时按逻辑步重放输入、随机种子和规则变更，应用自行保证系统运算可复现。
- 若需要其他执行形式，可实现 [Assembly](src/graph.rs)，在 `Binder::bind` 校验能力、安装具名导出，在 `finish` 生成自定义程序。安装函数应只修改暂存对象，失败时会释放暂存资源，无法撤销任意外部写入。

## 运行中替换

1. 所有者取得 `live.ticket()`，工作线程构建完整的新计划，用 `Prepared::new` 预先分配。装配失败时丢弃候选。
2. 引擎在事务之间或游戏在逻辑步边界检查格式、状态兼容性和生效时机，再调用 `live.publish_prepared(ticket, next)`。过期或其他实例的票据会被拒绝。所有者通过 Rust 独占借用决定切换时机。
3. `live.current()` 直接借用，适用于每帧访问。跨线程任务可按需取得 `live.snapshot()`，已开始的任务继续使用旧版本。发布返回旧版本，调用方可以另选时机释放大资源。状态迁移和旧任务结果是否仍然有效由宿主处理。

运行时可以选择已编入程序的代码及受限数据。新增原生代码需重新构建。能力检查只约束经由框架注册的操作，不能隔离不可信原生代码。宿主应自行界定可以从磁盘读取的内容和执行权限。

## 可选 RPC

```rust
use keel_runtime::{Manifest, Registry, Result, rpc::Router};

fn main() -> Result<()> {
    let mut app = Registry::<Router<i32>>::default();
    app.add(
        Manifest::new("score", "计分").asks("api.register"),
        &["api.register"],
        |b| b.route("score.add", |state, points: i32| {
            *state += points;
            Ok(*state)
        }),
    );
    let api = app.compile()?;
    let mut state = 0;
    let add = api.native::<i32, i32>("score.add")?;
    assert_eq!(add(&mut state, 3)?, 3);
    Ok(())
}
```

`native` 仅在绑定时查找接口和检查类型，后续调用使用 Rust 参数和返回值。`Api::encode` 直接接收 JSON 字节或已解析的值，并向宿主缓冲区追加结果。编码失败会恢复缓冲区原长，事务回滚由业务处理。可以调用 `schemas` 导出接口，或用 `same_interface` 比较两组接口的名字与请求、响应结构。实现变化时通过测试验证实际行为。装配指纹描述清单、导出、贡献、所选实现和接口结构，不覆盖可执行代码。

更多边界用例见 [模块与替换测试](tests/assembly.rs) 和 [原生及 JSON 调用测试](tests/rpc.rs)。
