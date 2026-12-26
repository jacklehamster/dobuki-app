import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { testTV } from "../tools/test-tv.js";
import { pretendQuiz } from "../tools/pretend.js";
import { fakeOpenAI, fakePlace } from "./fakes.mjs";

const call = (name, args = {}, n = Math.random()) => ({ type: "function_call", id: "fc_" + n, call_id: "call_" + n, namespace: "dobuki_tv", name, arguments: JSON.stringify(args) });
const say = (text) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const until = async (ok, what) => { for (let i = 0; i < 300; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error("never happened: " + what); };
const closers = [];
after(() => closers.forEach((f) => f()));

let port = 18400 + Math.floor(Math.random() * 1000);
async function world(think = () => [say("ok")]) {
  const openai = await fakeOpenAI(think), tv = await fakePlace(), home = mkdtempSync(join(tmpdir(), "dobuki-")), PORT = ++port, base = `http://127.0.0.1:${PORT}`;
  const child = spawn(process.execPath, [fileURLToPath(new URL("../dobuki.js", import.meta.url))], { env: { ...process.env, PORT, NO_BROWSER: "1", DOBUKI_HOME: home, OPENAI_ISSUER: openai.url, OPENAI_API: openai.url + "/v1", DOBUKI_TV: tv.url + "/mcp" } });
  let out = "";
  child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  closers.push(() => { child.kill(); openai.close(); tv.close(); });
  await until(() => out.includes(base), "start");
  const post = async (path, body = {}, headers = {}) => (await fetch(`${base}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, ...headers }, body: JSON.stringify(body) })).json();
  const events = [], stop = new AbortController();
  closers.push(() => stop.abort());
  (async () => { let left = ""; for await (const c of (await fetch(base + "/events", { signal: stop.signal })).body) { left += Buffer.from(c); const all = left.split("\n\n"); left = all.pop(); all.forEach((e) => events.push(JSON.parse(e.slice(6)))); } })().catch(() => {});
  const w = {
    base, openai, tv, post, events, file: join(home, "credentials.json"), out: () => out,
    saved: () => JSON.parse(readFileSync(join(home, "credentials.json"), "utf8")),
    status: async () => (await fetch(base + "/status")).json(),
    // Like a browser that follows the pages; answers the address where it ends.
    go: async (path, body) => { const { to } = await post(path, body); return (await fetch(to)).url; },
    ready: async () => { assert.equal(await w.go("place/start", { address: tv.url + "/mcp" }), base + "/"); assert.equal(await w.go("chatgpt/start"), base + "/"); return w; },
  };
  return w;
}

test("signs in as OpenAI asks, and keeps the tokens in a private file", async () => {
  const w = await (await world()).ready(), [ask] = w.openai.seen.asks, s = await w.status();
  assert.equal(ask.client_id, "dynamic_agent_client");
  assert.equal(ask.agent_name_hint, "Dobuki");
  assert.match(ask.ext_agent_host_id, /^urn:uuid:/);
  assert.equal(ask.redirect_uri, w.base + "/auth/callback");
  assert.ok(ask.nonce && ask.state && ask.code_challenge_method === "S256");
  assert.deepEqual([s.places.map((p) => p.id), s.chatgpt.ready, s.chatgpt.email], [["dobuki_tv"], true, "a@example.com"]);
  assert.equal(w.saved().chatgpt.client_id, "oaiapp_1");
  if (process.platform !== "win32") assert.equal(statSync(w.file).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(s).includes(w.saved().chatgpt.access_token));
  // Again: the same app, not a new one.
  await w.post("chatgpt/leave");
  assert.equal(w.openai.seen.revoked, 1);
  assert.equal(w.saved().chatgpt.access_token, undefined);
  await w.go("chatgpt/start");
  assert.equal(w.openai.seen.asks[1].client_id, "oaiapp_1");
  assert.equal(w.openai.seen.asks[1].agent_name_hint, undefined);
  assert.equal(w.openai.seen.asks[1].ext_agent_host_id, ask.ext_agent_host_id);
});

test("refuses what it cannot trust", async () => {
  const w = await world();
  w.openai.seen.options = { decline: true };
  assert.match(await w.go("chatgpt/start"), /trouble=chatgpt_refused/);
  w.openai.seen.options = { iss: "https://evil.example" };
  assert.match(await w.go("chatgpt/start"), /trouble=chatgpt_identity/);
  w.openai.seen.options = { scope: "openid email" };
  assert.match(await w.go("chatgpt/start"), /trouble=chatgpt_no_plan/);
  assert.equal((await w.status()).chatgpt.ready, false);
  w.openai.seen.options = { sub: "someone-else" };
  assert.match(await w.go("chatgpt/start"), /trouble=chatgpt_other_account/);
  assert.match((await fetch(w.base + "/auth/callback?code=x&state=wrong")).url, /trouble=chatgpt_state/);
  assert.match((await fetch(w.base + "/place/callback?code=x&state=wrong")).url, /trouble=place_state/);
  // Another website open in the same browser.
  assert.equal((await w.post("say", { text: "hi" }, { Origin: "https://evil.example" })).trouble, "forbidden");
  assert.equal((await w.post("say", { text: "hi" }, { "Content-Type": "text/plain" })).trouble, "forbidden");
  assert.equal((await fetch(w.base + "/events", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await w.post("constructor")).trouble, "unknown");
});

test("shows a quiz, then goes on by itself when the remote answers", async () => {
  let n = 0;
  const w = await (await world((b) => {
    const last = b.input.at(-1);
    if (last.role === "user") return [{ type: "reasoning", encrypted_content: "zzz", summary: [] }, call("show_choices", { title: "Q" + ++n })];
    return [say("Question " + n)];
  })).ready();
  await w.post("model", { id: "m-2" });
  await w.post("say", { text: "A quiz please" });
  await until(() => w.tv.seen.waiting, "listening");
  const [b, c] = w.openai.seen.bodies;
  assert.deepEqual([b.model, b.store, b.stream, b.tools[0].type], ["m-2", false, true, "namespace"]);
  assert.deepEqual(b.tools[0].tools.map((t) => t.name), ["show_choices", "see_screen"]);
  assert.match(b.instructions, /# Dobuki TV \(tools: dobuki_tv\)\nYou are connected to Dobuki TV\./);
  assert.deepEqual(c.input.map((x) => x.type || x.role), ["user", "reasoning", "function_call", "function_call_output"]);
  assert.equal(c.input[3].call_id, c.input[2].call_id);
  // Nothing is asked to the model while nobody chooses, nor when a card starts a video or they leave.
  w.tv.seen.waiting({ did: "picked", label: "Clip", starts: "video" });
  await until(() => w.tv.seen.waiting, "listening again");
  w.tv.seen.waiting({ did: "left" });
  await until(() => w.tv.seen.waiting, "listening again");
  assert.equal(w.openai.seen.bodies.length, 2);
  w.tv.seen.waiting({ did: "picked", label: "Mars", question: "Q1" });
  await until(() => w.tv.seen.calls.length === 2 && w.tv.seen.waiting, "second question");
  assert.match(w.openai.seen.bodies[2].input.at(-1).content, /^\[event\] Dobuki TV: .*Mars/s);
  assert.ok(w.events.some((e) => e.event && e.event.label === "Mars"));
  await w.post("stop");
  await until(() => w.events.at(-1).doing === "idle", "stopped");
});

test("does not spend the plan when videos follow each other with nobody there", async () => {
  const w = await (await world()).ready();
  w.tv.seen.deeds = Array.from({ length: 9 }, () => ({ did: "finished" }));
  await w.post("say", { text: "Something to watch" });
  await until(() => w.events.some((e) => e.note === "enough"), "enough");
  assert.equal(w.openai.seen.bodies.length, 1 + 3);
});

test("shows the screen to the model, and says plainly what goes wrong", async () => {
  const w = await (await world((b) => (b.input.at(-1).role === "user" ? [call("see_screen")] : [say("I see it")]))).ready();
  await w.post("say", { text: "What is on?" });
  await until(() => w.events.some((e) => e.said === "I see it"), "answer");
  assert.equal(w.openai.seen.bodies[1].input.at(-1).output[1].image_url, "data:image/jpeg;base64,AAAA");
  w.openai.seen.options = { limit: true };
  await w.post("say", { text: "Again" });
  await until(() => w.events.some((e) => e.trouble === "chatgpt_limit"), "limit");
  w.openai.seen.options = { cut: true };
  await w.post("say", { text: "Again" });
  await until(() => w.events.some((e) => e.trouble === "chatgpt_failed"), "cut");
  w.openai.seen.options = {};
  w.tv.seen.token = "another";
  await w.post("say", { text: "Again" });
  await until(() => w.events.some((e) => e.trouble === "place_signin"), "code changed on the TV");
  assert.equal((await w.status()).places.length, 0);
});

test("renews its access once, and asks to sign in when that is no longer possible", async () => {
  const w = await world();
  w.openai.seen.options = { expires: 60 };
  await w.ready();
  w.openai.seen.options = {};
  const [a, b] = await Promise.all([w.post("models"), w.post("models")]);
  assert.deepEqual([a.models.map((m) => m.id), b.models.length, w.openai.seen.refreshes], [["m-1", "m-2"], 2, 1]);
  // The refresh token is refused: signed out, but still the same app.
  const other = await world();
  other.openai.seen.options = { expires: 60 };
  await other.ready();
  await fetch(other.openai.url + "/api/accounts/oauth/token", { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", client_id: "oaiapp_1", resource: "https://api.openai.com/v1", refresh_token: other.saved().chatgpt.refresh_token }) });
  assert.equal((await other.post("models")).trouble, "chatgpt_signin");
  assert.deepEqual([(await other.status()).chatgpt.signedIn, other.saved().chatgpt.client_id], [false, "oaiapp_1"]);
  for (const x of [w, other]) assert.ok(!/at-r|"r0|eyJ/.test(x.out()), "no token in the logs");
});

test("connects to several places at once, and answers in the one where something happens", async () => {
  const w = await (await world((b) => (/chess/.test(b.input.at(-1).content || "") ? [call("play", { move: "e5" })] : [say("done")]).map((x) => (x.name === "play" ? { ...x, namespace: "chess" } : x)))).ready();
  const chess = await fakePlace({ tools: ["play"], waits: "wait_for_event", name: "Chess", open: true });
  closers.push(chess.close);
  assert.deepEqual(await w.post("place/start", { address: chess.url }), { to: "" });
  assert.deepEqual((await w.status()).places.map((p) => p.id), ["dobuki_tv", "chess"]);
  await w.post("say", { text: "Let us play" });
  await until(() => chess.seen.waiting && w.tv.seen.waiting, "both followed");
  assert.deepEqual(w.openai.seen.bodies[0].tools.map((t) => t.name), ["dobuki_tv", "chess"]);
  chess.seen.waiting({ event: { note: "chess clock started" }, answer: false });
  await until(() => chess.seen.waiting, "still followed");
  assert.equal(chess.seen.calls.length, 0);
  chess.seen.waiting({ event: { did: "chess move", label: "e4" } });
  await until(() => chess.seen.calls.length, "the answer");
  assert.deepEqual(chess.seen.calls[0], { name: "play", a: { move: "e5" } });
  // One goes away: the other is still followed.
  w.tv.seen.token = "another";
  w.tv.seen.waiting({ did: "left" });
  await until(() => w.events.some((e) => e.trouble === "place_signin" && e.place === "Dobuki TV"), "told");
  await until(() => chess.seen.waiting, "chess still followed");
});

test("connects only to Dobuki's addresses, and has buttons that need no ChatGPT", async () => {
  const w = await (await world()).ready();
  for (const address of ["https://evil.example/mcp", "https://dobuki.tv.evil.example", "https://evildobuki.net", "http://dobuki.tv", "https://dobuki.net@evil.example", "https://dobuki.net:8443", "file:///etc/passwd", ""]) assert.equal((await w.post("place/start", { address })).trouble, "place_address", address);
  const [p] = (await w.status()).places;
  assert.deepEqual(p.keys, ["⏸", "▶", "⏭", "⌂"]);
  await w.post("place/press", { id: p.id, key: 0 });
  assert.deepEqual(w.tv.seen.calls, [{ name: "tv_control", a: { action: "pause", context: "Button pressed in the Dobuki app" } }]);
  assert.equal(w.openai.seen.bodies.length, 0);
});

test("the page becomes a remote for what is on", async () => {
  const w = await world((b) => (b.input.at(-1).role === "user" ? [call("show_choices")] : [say("ok")])), tv = await fakePlace({ tools: ["show_choices", "tv_status", "tv_control"], open: true });
  closers.push(tv.close);
  await w.go("chatgpt/start");
  await w.post("place/start", { address: tv.url });
  const on = async (status) => { tv.seen.status = status; return (await w.post("screens")).screens.dobuki_tv; };
  assert.deepEqual(await on({ screen: "home" }), { title: "", keys: [], choices: [] });
  assert.deepEqual(await on({ screen: "youtube", title: "Clip", playing: true }), { title: "Clip", keys: [0, 2, 3], choices: [] });
  assert.deepEqual(await on({ tv: "off" }), { off: true, choices: [] });
  assert.deepEqual(await on({ screen: "choices", title: "2 + 2?", options: ["3", "4"] }), { title: "2 + 2?", keys: [3], choices: ["3", "4"] });
  assert.deepEqual(await w.post("place/choose", { id: "dobuki_tv", label: "4" }), {});
  assert.equal(tv.seen.calls[0].a.option, "4"); // by its name: "4" is not the fourth
  assert.equal((await w.post("place/choose", { id: "dobuki_tv", label: "7" })).trouble, "place_changed");
  // What the TV tells only once goes to the model, even when the page asked first.
  tv.seen.news = "New: a tool";
  await w.post("screens");
  tv.seen.news = undefined;
  await w.post("say", { text: "A menu" });
  await until(() => tv.seen.waiting, "shown");
  assert.match(JSON.stringify(w.openai.seen.bodies[1].input.at(-1).output), /New: a tool/);
});

test("plays the demo's quiz to the end on the test TV", async () => {
  const w = await (await world(pretendQuiz())).ready(), tv = await testTV();
  closers.push(tv.close);
  await w.post("place/leave", { id: "dobuki_tv" });
  await w.post("place/start", { address: tv.url });
  await w.post("say", { text: "A quiz please" });
  for (const answer of ["Jupiter", "Two", "A star"]) {
    await until(() => tv.seen.screen.options && tv.seen.screen.options.includes(answer), answer);
    if (answer === "Two") { // from the page instead of the TV
      assert.ok((await w.post("screens")).screens.test_tv.choices.includes("Two"));
      await w.post("place/choose", { id: "test_tv", label: "Two" });
    } else tv.pick(answer);
  }
  await until(() => tv.seen.screen.title === "2 out of 3!", "the result");
});
