import { expect, it, vi } from "vitest";
import { Updates, type Update } from "./updates";

const offer: Update = {
  version: "0.3.0",
  sha256: "a".repeat(64),
  platform: "android",
  bytes: 100,
  notes: ["测试"],
  ready: false,
};
function setup() {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  };
  const port = {
    cached: vi.fn(async (): Promise<Update | null> => null),
    check: vi.fn(async (): Promise<Update | null> => ({ ...offer })),
    cancel: vi.fn(async () => {}),
    install: vi.fn(async () => "opened" as const),
    download: vi.fn(async (u: Update, progress: (n: number) => void) => {
      progress(70);
      progress(100);
      return { ...u, ready: true };
    }),
  };
  return { port, storage, service: new Updates(port) };
}

it("自动检查跨启动限频，后台下载需单独开启，不自动安装", async () => {
  const { service, port, storage } = setup();
  await service.restore(storage);
  await Promise.all([service.due(), service.due()]);
  expect(port.check).toHaveBeenCalledTimes(1);
  expect(port.download).not.toHaveBeenCalled();
  await service.due();
  expect(port.check).toHaveBeenCalledTimes(1);
  service.configure({ download: true });
  const next = new Updates(port);
  await next.restore(storage);
  await next.due();
  expect(port.check).toHaveBeenCalledTimes(1);
  await next.due(Date.now() + 86400001);
  expect(port.check).toHaveBeenCalledTimes(2);
  expect(port.download).toHaveBeenCalledTimes(1);
  expect(next.get().available?.ready).toBe(true);
  expect(port.install).not.toHaveBeenCalled();
});
it("关掉自动检查后重开也不联网，可以手动检查，失败后重试", async () => {
  const { service, port, storage } = setup();
  await service.restore(storage);
  service.configure({ auto: false });
  const next = new Updates(port);
  await next.restore(storage);
  await next.due();
  expect(port.check).not.toHaveBeenCalled();
  port.check.mockRejectedValueOnce({
    code: "update_network",
    message: "网络异常",
  });
  await next.check();
  expect(next.get().checked).toBe(0);
  expect(next.get().error).toBe("网络异常");
  await next.check();
  expect(next.get().available).toEqual(offer);
  expect(next.get().error).toBeUndefined();
  expect(port.install).not.toHaveBeenCalled();
});
it("取消或断线时保留重试入口，进度回调不会触发安装", async () => {
  const { service, port } = setup();
  await service.check();
  let stop!: () => void;
  port.download.mockImplementationOnce(
    (_, progress) =>
      new Promise((_, reject) => {
        progress(37);
        stop = () => reject({ code: "update_cancel" });
      }),
  );
  port.cancel.mockImplementationOnce(async () => stop());
  const job = service.download();
  expect(service.get().received).toBe(37);
  await service.check();
  await service.cancel();
  await job;
  expect(service.get()).toMatchObject({
    phase: "idle",
    available: { ready: false },
  });
  expect(service.get().error).toBeUndefined();
  port.download.mockRejectedValueOnce({
    code: "update_network",
    message: "连接已断开",
  });
  await service.download();
  expect(service.get().error).toBe("连接已断开");
  await service.download();
  expect(service.get().available?.ready).toBe(true);
  expect(port.install).not.toHaveBeenCalled();
});
it("安装需要本次确认，草稿保存失败或包在磁盘上被改变均会停止", async () => {
  const { service, port, storage } = setup();
  port.cached.mockResolvedValueOnce({ ...offer, ready: true });
  await service.restore(storage);
  const previous = service.get().available!;
  const save = vi.fn(async () => {});
  await service.install({ ...previous }, true, save);
  expect(save).not.toHaveBeenCalled();
  save.mockRejectedValueOnce(Error("草稿未保存"));
  await service.install(previous, true, save);
  expect(service.get().error).toBe("草稿未保存");
  expect(port.install).not.toHaveBeenCalled();
  port.install.mockRejectedValueOnce({
    code: "update_integrity",
    message: "已拦截",
  });
  await service.install(previous, true, save);
  expect(service.get().available?.ready).toBe(false);
  await service.install(previous, true, save);
  expect(port.install).toHaveBeenCalledTimes(1);
  await service.download();
  const newOffer = service.get().available!;
  await service.install(newOffer, false, save);
  expect(port.install).toHaveBeenLastCalledWith(newOffer, false);
  expect(service.get().result).toBe("opened");
  expect(save.mock.invocationCallOrder.at(-1)!).toBeLessThan(
    port.install.mock.invocationCallOrder.at(-1)!,
  );
});
it("签名校验失败后不能沿用上次的安装授权", async () => {
  const { service, port, storage } = setup();
  port.cached.mockResolvedValueOnce({ ...offer, ready: true });
  await service.restore(storage);
  const previous = service.get().available!;
  port.check.mockRejectedValueOnce({
    code: "update_signature",
    message: "无效签名",
  });
  await service.check();
  expect(service.get().available).toBeNull();
  await service.install(previous, true, async () => {});
  expect(port.install).not.toHaveBeenCalled();
});
