/**
 * Run the existing ESLint configuration locally, in read-only mode.
 * The launcher starts only a restricted Node process; no rules are disabled
 * and no network permission is requested from the operating system.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const webRoot = fileURLToPath(new URL("../", import.meta.url));
const workspaceRoot = resolve(webRoot, "../..");
const scriptPath = fileURLToPath(import.meta.url);

if (!process.permission) {
  // The supported Node 20 releases use the experimental flag, whereas
  // current Node 22+ releases use --permission.
  const flags = process.allowedNodeEnvironmentFlags;
  const permissionFlag = flags.has("--permission")
    ? "--permission"
    : flags.has("--experimental-permission")
      ? "--experimental-permission"
      : null;
  if (!permissionFlag) {
    console.error("ESLint local : cette version de Node ne prend pas en charge les permissions requises.");
    process.exit(2);
  }
  const result = spawnSync(process.execPath,
    [permissionFlag, `--allow-fs-read=${workspaceRoot}`, scriptPath, ...process.argv.slice(2)], {
      cwd: webRoot,
      stdio: "inherit",
      windowsHide: true,
      env: { ...process.env, DO_NOT_TRACK: "1", DOTNET_CLI_TELEMETRY_OPTOUT: "1" },
    });
  if (result.error) console.error("Impossible de lancer ESLint local :", result.error.message);
  process.exit(result.status ?? 2);
}

if (process.permission.has("child") || process.permission.has("worker") ||
    process.permission.has("fs.write", webRoot)) {
  console.error("ESLint local : les permissions d'exécution ne sont pas suffisamment restrictives.");
  process.exit(2);
}

import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import tls from "node:tls";
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";
import dns from "node:dns";
import dgram from "node:dgram";

// Node's filesystem/process permission model does not itself restrict
// networking in Node 20/24. Block the normal JavaScript network entry
// points before importing ESLint or any of its plugins.
function denyNetwork() {
  const error = new Error("Appel réseau interdit pendant l'analyse ESLint locale.");
  error.code = "LINT_NETWORK_DISABLED";
  throw error;
}

net.Socket.prototype.connect = denyNetwork;
net.connect = net.createConnection = denyNetwork;
tls.connect = denyNetwork;
http.request = http.get = denyNetwork;
https.request = https.get = denyNetwork;
http2.connect = denyNetwork;
dgram.createSocket = denyNetwork;
for (const target of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(target)) {
    if (/^(lookup|resolve|reverse)/.test(name) && typeof target[name] === "function") {
      target[name] = denyNetwork;
    }
  }
}
dns.Resolver = dns.promises.Resolver = denyNetwork;
globalThis.fetch = denyNetwork;
if (globalThis.WebSocket) globalThis.WebSocket = denyNetwork;
syncBuiltinESMExports();

// No external addresses are contacted during this check.
for (const operation of [net.connect, tls.connect, http.request, https.request, dns.lookup, globalThis.fetch]) {
  try {
    operation();
    throw new Error("Blocage réseau non vérifié.");
  } catch (error) {
    if (error.code !== "LINT_NETWORK_DISABLED") throw error;
  }
}
console.log("ESLint : mode local en lecture seule ; garde réseau vérifiée.");

try {
  if (process.argv.length > 2) {
    throw new Error("Le contrôle ESLint local analyse tous les fichiers configurés, sans options d'écriture.");
  }
  const { ESLint } = await import("eslint");
  const eslint = new ESLint({ cwd: webRoot, fix: false, cache: false, concurrency: "off" });
  const results = await eslint.lintFiles(["."]);
  const formatter = await eslint.loadFormatter("stylish");
  const output = await formatter.format(results);
  if (output.trim()) console.log(output);
  const errors = results.reduce((sum, result) => sum + result.errorCount, 0);
  const warnings = results.reduce((sum, result) => sum + result.warningCount, 0);
  console.log(`ESLint : ${results.length} fichiers, ${errors} erreur(s), ${warnings} avertissement(s).`);
  process.exitCode = errors > 0 ? 1 : 0;
} catch (error) {
  console.error("Analyse ESLint interrompue :", error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
