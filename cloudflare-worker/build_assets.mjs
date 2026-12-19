import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..", "frontend");
const srcDir = path.resolve(__dirname, "src");
const distDir = path.resolve(__dirname, "dist");
fs.mkdirSync(distDir, { recursive: true });

function gzBase64(str) {
  return zlib.gzipSync(Buffer.from(str, "utf8")).toString("base64");
}

const indexHtmlGz = gzBase64(fs.readFileSync(path.join(frontendDir, "index.html"), "utf8"));
const stylesCssGz = gzBase64(fs.readFileSync(path.join(frontendDir, "style.css"), "utf8"));
const appJsGz = gzBase64(fs.readFileSync(path.join(frontendDir, "app.js"), "utf8"));

const assetsOutput = `// Auto-generated from ../frontend/ by build_assets.mjs
export const INDEX_HTML_GZ = "${indexHtmlGz}";
export const STYLES_CSS_GZ = "${stylesCssGz}";
export const APP_JS_GZ = "${appJsGz}";
export async function gunzipText(b64) {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const stream = new Response(bytes).body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}
`;
fs.writeFileSync(path.join(srcDir, "assets.js"), assetsOutput, "utf8");

const order = ["config.js", "security.js", "auth.js", "db.js", "memory.js", "llm.js", "worker.js"];
const parts = order.map((file) => {
  let code = fs.readFileSync(path.join(srcDir, file), "utf8");
  code = code.replace(/^import\s+[\s\S]*?from\s+["']\.\/[^"']+["'];\s*$/gm, "");
  if (file !== "worker.js") {
    code = code.replace(/^export\s+(async\s+function|function|const|let|class)\s+/gm, "$1 ");
  }
  return `// === ${file} ===\n${code.trim()}`;
});

const bundlePath = path.join(distDir, "worker.mjs");
fs.writeFileSync(bundlePath, parts.join("\n\n") + "\n", "utf8");
console.log(`Generated assets.js and ${bundlePath} (${fs.statSync(bundlePath).size} bytes)`);
