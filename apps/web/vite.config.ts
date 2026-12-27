import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

/** Precompress public, fingerprinted JS/CSS; no runtime compression of private data. */
function precompressAssets() {
  return {
    name: "rh-precompress-assets",
    apply: "build" as const,
    async writeBundle(output: { dir?: string }, bundle: Record<string, unknown>) {
      if (!output.dir) return;
      for (const name of Object.keys(bundle)) {
        if (!/^assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(js|css)$/.test(name)) continue;
        const file = resolve(output.dir, name);
        const source = await readFile(file);
        if (source.length < 1024) continue;
        const br = brotliCompressSync(source, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
        const gz = gzipSync(source, { level: 6 });
        if (br.length < source.length) await writeFile(file + ".br", br);
        if (gz.length < source.length) await writeFile(file + ".gz", gz);
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const values = loadEnv(mode, process.cwd(), "");
  let target = "http://127.0.0.1:5000";
  try {
    const configured = new URL(values.VITE_API_URL || target);
    if (["localhost", "127.0.0.1", "[::1]"].includes(configured.hostname)) {
      if (configured.hostname === "localhost") configured.hostname = "127.0.0.1";
      target = configured.origin;
    }
  } catch { /* A relative /api/v1 uses the standard local API target. */ }
  return {
    plugins: [react(), precompressAssets()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        "/api": {
          target,
          changeOrigin: true,
          cookieDomainRewrite: "",
          timeout: 0,
          proxyTimeout: 0,
        },
      },
    },
  };
});
