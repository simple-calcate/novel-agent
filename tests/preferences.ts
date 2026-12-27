import type { Page } from "@playwright/test";

// These suites cover returning authors who already chose the two older
// workspaces and "启动时接着写". The new-install path is covered in lake.spec.ts.
export async function resumeWriting({ page }: { page: Page }) {
  const boot = await page.request.post("/api/v1/system.boot", {
    headers: { "x-yanzhou": "1" },
    data: {},
  });
  if (!boot.ok()) throw Error("无法读取测试书房");
  const key = "yanzhou:preferences:" + (await boot.json()).result.workspace;
  await page.addInitScript((key) => {
    if (location.protocol === "http:" && !localStorage.getItem(key))
      localStorage.setItem(
        key,
        JSON.stringify({
          view: "studio",
          alternateView: "folio",
          continueWriting: true,
        }),
      );
  }, key);
}
