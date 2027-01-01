// GitHub lists some coding agents as regular User accounts. Only match
// public account IDs and handles, never commit messages or display names.
// IDs are stable even when cursoragent and cursor[bot] change their names.
const automationIds = new Set([199161495, 206951365]);
const services = new Set([
  "cursor",
  "cursoragent",
  "cursorai",
  "cursorcloud",
  "cursorcloudagent",
  "cursoragents",
  "cursorcli",
  "cursorbackgroundagent",
  "claude",
  "claudeai",
  "claudecode",
  "claudecodeaction",
  "claudecodegithubapp",
  "claudecli",
  "claudecloud",
  "anthropicclaude",
  "anthropicclaudecode",
  "codex",
  "openaicodex",
  "codexcloud",
  "chatgptcodexconnector",
  "openaicodexcli",
  "codexcli",
  "chatgpt",
  "copilot",
  "githubcopilot",
  "copilotsweagent",
  "githubcopilotcodingagent",
  "copilotcodingagent",
  "githubcopilotsweagent",
  "gemini",
  "geminicodeassist",
  "geminicli",
  "googlelabsjules",
  "googlejules",
  "julesagent",
  "devinai",
  "devin",
  "openhands",
  "aider",
  "sweepai",
  "coderabbitai",
  "coderabbit",
  "qodoai",
  "qodomerge",
  "amazonqdeveloper",
  "sourceryai",
  "snyk",
  "sonarcloud",
  "allcontributors",
  "semanticreleasebot",
  "dependabotpreview",
  "dependabot",
  "renovate",
  "githubactions",
  "githubclassroom",
  "webflow",
  "greenkeeper",
  "mergify",
  "codecov",
  "releaseplease",
  "precommitci",
  "cloudagent",
  "cloud",
  "cloudcodeagent",
  "cloudcode",
  "cloudai",
  "novelagentdev",
]);
export function person({ type, login, id }) {
  if (
    type !== "User" ||
    automationIds.has(id) ||
    typeof login !== "string" ||
    !/^[a-z\d][a-z\d-]{0,38}$/i.test(login)
  )
    return false;
  const handle = login.toLowerCase();
  if (/(?:^|-)(?:bots?|automation|robots?)\d*(?:-|$)/.test(handle))
    return false;
  const normal = handle.replaceAll("-", "");
  return (
    !services.has(normal) &&
    !services.has(normal.replace(/(?:bot|agent|automation|actions?)\d*$/, ""))
  );
}
export function credits(records) {
  const people = records
    .filter(person)
    .sort((a, b) => b.contributions - a.contributions || a.id - b.id);
  const top = people[0]?.contributions;
  return people.map(({ login: name, contributions: count, id }) => {
    if (
      !Number.isSafeInteger(count) ||
      count <= 0 ||
      !Number.isSafeInteger(id) ||
      id <= 0
    )
      throw Error("GitHub 贡献记录不完整，保留上一次名单。");
    return {
      name,
      count,
      id,
      size: Math.round(36 + 80 * Math.sqrt(count / top)),
    };
  });
}
