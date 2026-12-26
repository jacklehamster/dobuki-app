// npm run check: is everything in order on this computer? Prints no token and changes nothing.
//   npm run check -- --ask   also asks ChatGPT one tiny question (uses a little of your plan)
import { randomUUID } from "node:crypto";
import { openStore } from "../lib/store.js";
import { chatgpt } from "../lib/chatgpt.js";
import { places as open } from "../lib/places.js";
import { groupsOf } from "../lib/buddy.js";

let bad = 0;
async function check(name, run) {
  try { console.log(`✓ ${name}: ${await run()}`); } catch (e) { bad++; console.log(`✗ ${name}: ${e.code && e.code !== e.message ? e.code + " " : ""}${e.message}`); }
}
const skip = (name, why) => console.log(`- ${name}: ${why}`);
const no = (text) => { throw new Error(text); };

await check("Node.js", () => (Number(process.versions.node.split(".")[0]) >= 20 ? process.version : no(`${process.version}, 20 or later is needed`)));
await check("Dobuki TV", async () => { const r = await fetch("https://dobuki.tv/.well-known/oauth-protected-resource/mcp", { signal: AbortSignal.timeout(15000) }); return r.ok ? "answers" : no(`HTTP ${r.status}`); });
await check("OpenAI's sign-in", async () => {
  // The same address as the button, for a computer that does not exist. Nobody signs in.
  const nothing = { host: "urn:uuid:" + randomUUID() }, to = chatgpt({ get: (k) => nothing[k], set() {} }).start("http://127.0.0.1:8377/auth/callback");
  const r = await fetch(to, { redirect: "manual", signal: AbortSignal.timeout(15000) });
  return r.status >= 300 && r.status < 400 && !/error/.test(r.headers.get("location") || "") ? "accepts the app" : no(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
});

const store = openStore(), ai = chatgpt(store), places = open(store), found = [];
for (const p of places.list()) {
  await check(p.name, async () => {
    const d = await places.describe(p.id);
    found.push({ ...p, ...d });
    return `connected, ${d.tools.length} tools${d.waits ? "" : ", but it cannot tell what happens there"}`;
  });
}
if (!places.list().length) skip("Places", "none connected yet");

if (!ai.status().signedIn) skip("ChatGPT", "not signed in yet");
else {
  let models = [];
  await check("ChatGPT", async () => { models = await ai.models(); return ai.status().ready && models.length ? `signed in, models: ${models.map((m) => m.name).join(", ")}` : no("signed in, but the plan cannot be used"); });
  if (!process.argv.includes("--ask")) skip("A question to ChatGPT", "not asked (add: -- --ask)");
  else if (models.length) await check("A question to ChatGPT", async () => {
    const items = await ai.ask({ model: (models.find((m) => m.id === store.get("model")) || models[0]).id, instructions: "Answer with one word. Use no tool.", input: [{ role: "user", content: "Say ready." }], tools: groupsOf(found), signal: new AbortController().signal });
    return items.flatMap((x) => x.content || []).map((c) => c.text || "").join("").trim().slice(0, 80) || no("no text in the answer");
  });
}
console.log(bad ? `\n${bad} problem${bad > 1 ? "s" : ""}. Copy these lines if you ask for help: they hold no secret.` : "\nAll good.");
process.exitCode = bad ? 1 : 0;
