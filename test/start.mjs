// Starts the app as people do, by the file for their system, and asks for its page.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const win = process.platform === "win32", folder = fileURLToPath(new URL("..", import.meta.url));
let failed = false;
for (const [name, port, sign] of [["start", 18377, "Continue with ChatGPT"], ["demo", 18378, "Continue with ChatGPT"]]) {
  const file = join(folder, name + (win ? "-windows.bat" : "-mac.command"));
  const child = spawn(win ? "cmd" : file, win ? ["/c", file] : [], { cwd: tmpdir(), detached: !win, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, PORT: port, NO_BROWSER: "1", DOBUKI_HOME: mkdtempSync(join(tmpdir(), "dobuki-")) } });
  let ok = false;
  for (let i = 0; i < 60 && !ok; i++) { await new Promise((r) => setTimeout(r, 250)); ok = await fetch(`http://127.0.0.1:${port}/`).then(async (r) => (await r.text()).includes(sign), () => false); }
  console.log(`${ok ? "ok" : "NOT OK"} ${file}`);
  failed ||= !ok;
  if (win) spawn("taskkill", ["/pid", child.pid, "/t", "/f"], { stdio: "ignore" }); else process.kill(-child.pid);
}
process.exit(failed ? 1 : 0);
