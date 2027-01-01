import { test } from "node:test";
import assert from "node:assert/strict";
import { person, credits } from "./people.mjs";
test("仅展示个人账号，排除以普通用户身份提交的常用工具", () => {
  for (const login of [
    "cursoragent",
    "cursor[bot]",
    "Cursor-Agent",
    "cursoragent2",
    "cursor-cloud-agent",
    "Claude-Code[bot]",
    "anthropic-claude-code",
    "claude-code-github-app",
    "cloud-code",
    "cloud",
    "cloud-code-agent",
    "claude",
    "claude-code",
    "Codex",
    "openai-codex",
    "Copilot",
    "dependabot",
    "github-actions",
    "github-copilot-swe-agent",
    "codex-cloud-agent",
    "chatgpt-codex-connector",
    "google-labs-jules",
    "renovate",
    "snyk-bot1",
    "renovate-bot",
    "claude-code-action",
    "some-robot",
    "gemini-code-assist",
    "coderabbitai",
    "novel-agent-dev",
    "unknown-bot",
  ])
    assert.equal(person({ login, type: "User" }), false, login);
  for (const id of [199161495, 206951365])
    assert.equal(person({ id, type: "User", login: "renamed-account" }), false);
  for (const type of ["Anonymous", "Bot", "Organization"])
    assert.equal(person({ type, login: "friend" }), false);
  for (const login of [
    "simple-calcate",
    "cloud-writer",
    "moonbotanist",
    "claudette",
    "coding-cursorist",
  ])
    assert.ok(person({ type: "User", login }), login);
});
test("大小按过滤后的提交次数计算，贡献相同的人等大", () => {
  const cases = [
    ["cursoragent", 350],
    ["Ada", 5],
    ["Bob", 20],
    ["Chen", 5],
  ].map(([login, contributions], id) => ({
    login,
    contributions,
    id: id + 1,
    type: "User",
  }));
  const list = credits(cases);
  assert.deepEqual(
    list.map((p) => p.name),
    ["Bob", "Ada", "Chen"],
  );
  assert.equal(list[0].size, 116);
  assert.ok(list[0].size > list[1].size);
  assert.equal(list[1].size, list[2].size);
});
