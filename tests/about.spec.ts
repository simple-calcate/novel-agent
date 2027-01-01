import { expect, test } from "@playwright/test";
import release from "../web/src/host/release.json" with { type: "json" };
import people from "../web/src/shared/contributors.json" with { type: "json" };

test("设置中的关于随版本附带个人头像，离线可读，保留电脑快捷键", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith("https:")) external.push(r.url());
  });
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("设置").click();
  await button("快捷键").first().click();
  await expect(page.locator(".shortcut-editor")).toBeVisible();
  await button("关于").click();
  await expect(page.locator(".about-brand")).toContainText(release.version);
  await expect(page.locator(".credits-person")).toHaveCount(people.length);
  await expect(page.locator(".credits")).not.toContainText(
    /cursor|\[bot\]|codex|claude|Novel Agent Dev/i,
  );
  for (const p of people) {
    const photo = page.getByAltText(p.name, { exact: true });
    await expect(photo).toBeVisible();
    await expect
      .poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);
    expect((await photo.boundingBox())!.width).toBeCloseTo(p.size, 0);
  }
  await expect(page.locator(".about")).toContainText("本地网页版");
  await expect(button("检查更新")).toHaveCount(0);
  await page.locator(".tokenizer-notices summary").click();
  for (const text of [
    "GOLIA",
    "OpenAI",
    "Qwen",
    "DEEPSEEK LICENSE AGREEMENT",
    "Attachment A",
  ])
    await expect(page.locator(".tokenizer-notices pre")).toContainText(text);
  expect(external).toEqual([]);
  await page.keyboard.press("Escape");
  await page.locator(".lake-write").click();
  await button("更多写作选项").click();
  await page.getByRole("menuitem", { name: "设置", exact: true }).click();
  await button("关于").click();
  await expect(page.getByText("项目贡献者", { exact: true })).toBeVisible();
});
