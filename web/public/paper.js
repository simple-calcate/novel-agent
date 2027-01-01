// Only a first-paint hint. Once booted, each workspace owns its theme.
try {
  if (localStorage.getItem("yanzhou:night") === "1") {
    document.documentElement.dataset.theme = "night";
    document.querySelector('meta[name="theme-color"]').content = "#1b2221";
  }
} catch {
  // Storage may be unavailable before the workspace opens.
}
