import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = resolve(
  root,
  "node_modules/@extend-ai/react-xlsx/dist/duke_sheets_wasm_bg.wasm",
);
const dest = resolve(root, "public/duke_sheets_wasm_bg.wasm");

function needsCopy(from, to) {
  try {
    const a = statSync(from);
    const b = statSync(to);
    return a.size !== b.size || a.mtimeMs > b.mtimeMs;
  } catch {
    return true;
  }
}

mkdirSync(dirname(dest), { recursive: true });
if (needsCopy(src, dest)) {
  copyFileSync(src, dest);
}
