// What the app remembers, in one file that only this computer's user can read. It holds the
// tokens of ChatGPT and of the places: never print it, never send it anywhere.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export function openStore(folder = process.env.DOBUKI_HOME || join(homedir(), ".config", "dobuki")) {
  const file = join(folder, "credentials.json");
  let data = {};
  try { data = JSON.parse(readFileSync(file, "utf8")); } catch (e) {
    if (e.code !== "ENOENT") throw new Error(`Cannot read ${file}: ${e.message}`);
  }
  const save = () => {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(file + ".new", JSON.stringify(data, null, 1), { mode: 0o600 });
    renameSync(file + ".new", file);
  };
  // OpenAI asks for one stable name per computer, chosen before the first sign-in.
  if (!data.host) { data.host = "urn:uuid:" + randomUUID(); save(); }
  return {
    get: (name) => data[name],
    set(name, value) { if (value === undefined) delete data[name]; else data[name] = value; save(); },
  };
}
