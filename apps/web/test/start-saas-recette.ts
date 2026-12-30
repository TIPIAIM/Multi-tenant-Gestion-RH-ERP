/** Starts only the fictitious local API and Vite preview. No MongoDB or production API. */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const web = join(root, "apps", "web");
const children = [
  spawn(process.execPath, ["--import", "tsx", "apps/web/test/recette-fixture.ts"], {
    cwd: root, stdio: "inherit", env: { ...process.env, RECETTE_API_ONLY: "1", RECETTE_SAAS: "1", RECETTE_PORT: "5088" },
  }),
  spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", "5188", "--strictPort"], {
    cwd: web, stdio: "inherit", env: { ...process.env, VITE_API_URL: "http://127.0.0.1:5088/api/v1" },
  }),
];
let stopping = false;
function stop(code: number) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
  process.exitCode = code;
}
for (const child of children) {
  child.on("error", error => { console.error("Impossible de démarrer la recette :", error.message); stop(1); });
  child.on("exit", code => stop(code ?? 1));
}
process.once("SIGINT", () => stop(0));
process.once("SIGTERM", () => stop(0));
console.info("Recette fictive exclusivement : http://127.0.0.1:5188/login");
console.info("Aucun accès à Atlas. Ctrl+C pour arrêter les deux services.");
