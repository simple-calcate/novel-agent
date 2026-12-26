import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const localDir = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  root: "web",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    cors: false,
    fs: {
      strict: true,
      allow: [localDir("./web"), localDir("./node_modules")],
      deny: [
        "**/.env",
        "**/.env.*",
        "**/*.{crt,pem,key}",
        "**/.git/**",
        "**/.local/**",
        "**/*.sqlite*",
        "**/*.db*",
      ],
    },
    proxy: {
      "/api": {
        target: "http://127.0.0.1:" + (process.env.YANZHOU_PORT || 4318),
        changeOrigin: false,
      },
    },
  },
  build: {
    rolldownOptions: {
      input: {
        main: localDir("./web/index.html"),
        egret: localDir("./web/egret.html"),
      },
    },
    outDir: "../dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
  },
  test: { include: ["src/**/*.test.ts"] },
});
