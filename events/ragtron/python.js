import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

export function runArenaPython(module, input, args = [], timeout = 45_000) {
  const python = process.env.RAGTRON_PYTHON || (process.platform === "win32" ? "python" : "python3");
  return new Promise((resolve, reject) => {
    const child = execFile(python, ["-m", module, ...args], {
      cwd: root, encoding: "buffer", timeout, maxBuffer: 256 * 1024, windowsHide: true
    }, (error, output) => {
      if (error) reject(error);
      else resolve(output);
    });
    child.stdin.on("error", () => {}); // execFile reports early exits through the callback.
    child.stdin.end(input);
  });
}
