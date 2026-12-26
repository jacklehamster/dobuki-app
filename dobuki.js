#!/usr/bin/env node
// The Dobuki app: a small page on this computer only (127.0.0.1), to connect places and ChatGPT.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { openStore } from "./lib/store.js";
import { chatgpt } from "./lib/chatgpt.js";
import { places as open } from "./lib/places.js";
import { buddy as make } from "./lib/buddy.js";
import { Trouble } from "./lib/pkce.js";

const PORT = Number(process.env.PORT) || 8377;
const HOME = `http://127.0.0.1:${PORT}`;
const page = readFileSync(new URL("./public/index.html", import.meta.url));
const store = openStore(), ai = chatgpt(store), places = open(store);

let log = [], number = 0;
const listeners = new Set();
function tell(event) {
  if (!event.doing) { log.push({ n: ++number, ...event }); log = log.slice(-100); }
  for (const res of listeners) res.write(`data: ${JSON.stringify(event.doing ? event : log.at(-1))}\n\n`);
}
const buddy = make({ ai, places, store, tell });
const status = () => ({ chatgpt: ai.status(), places: places.list(), known: places.known(), doing: buddy.state.doing });

const actions = {
  "place/start": async (a) => {
    const to = await places.start(a.address, `${HOME}/place/callback`);
    if (!to) { await buddy.stop(); buddy.forget(); }
    return { to };
  },
  "place/leave": async (a) => { await buddy.stop(); buddy.forget(); places.leave(a.id); },
  "place/press": async (a) => { await places.press(a.id, a.key); },
  "place/choose": async (a) => { await places.choose(a.id, a.label); },
  // What each place shows now. One that does not answer is not a problem to tell each time.
  screens: async () => ({ screens: Object.fromEntries((await Promise.all(places.list().map(async (p) => [p.id, await places.screen(p.id).catch(() => null)]))).filter(([, s]) => s)) }),
  "chatgpt/start": async () => ({ to: ai.start(`${HOME}/auth/callback`) }),
  "chatgpt/leave": async (a) => { await buddy.stop(); buddy.forget(); return { ended: await ai.leave(!!a.other) }; },
  models: async () => ({ models: await ai.models() }),
  model: async (a) => { store.set("model", String(a.id || "") || undefined); },
  say: async (a) => {
    const text = String(a.text || "").trim().slice(0, 4000);
    if (!text) throw new Trouble("empty");
    if (!places.list().length) throw new Trouble("no_place");
    if (!ai.status().ready) throw new Trouble("chatgpt_signin");
    tell({ you: text });
    await buddy.say(text);
  },
  stop: () => buddy.stop(),
};

const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
};
const json = (res, code, body) => { res.writeHead(code, { ...HEADERS, "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };

const server = createServer(async (req, res) => {
  // Other websites open in the same browser must not be able to talk to this program.
  if (req.headers.host !== `127.0.0.1:${PORT}`) { res.writeHead(403); return res.end(); }
  const url = new URL(req.url, HOME);
  try {
    if (req.method === "POST") {
      if (req.headers.origin !== HOME || !/^application\/json/.test(req.headers["content-type"] || "")) return json(res, 403, { trouble: "forbidden" });
      let raw = "";
      for await (const c of req) { raw += c; if (raw.length > 20000) return json(res, 413, { trouble: "too_long" }); }
      const action = url.pathname.slice(1);
      if (!Object.hasOwn(actions, action)) return json(res, 404, { trouble: "unknown" });
      return json(res, 200, (await actions[action](JSON.parse(raw || "{}"))) || {});
    }
    if (req.method !== "GET") { res.writeHead(405); return res.end(); }
    if (url.pathname === "/place/callback" || url.pathname === "/auth/callback") {
      let trouble = "";
      try {
        await (url.pathname === "/place/callback" ? places : ai).finish(url.searchParams);
        await buddy.stop();
        buddy.forget();
      } catch (e) { trouble = e.code || "unknown"; console.error(`${url.pathname}: ${trouble} ${e.message}`); }
      res.writeHead(303, { ...HEADERS, Location: "/" + (trouble ? `?trouble=${encodeURIComponent(trouble)}` : "") });
      return res.end();
    }
    if (url.pathname === "/status") return json(res, 200, status());
    if (url.pathname === "/events") {
      if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") { res.writeHead(403); return res.end(); }
      res.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream" });
      for (const e of log) res.write(`data: ${JSON.stringify(e)}\n\n`);
      res.write(`data: ${JSON.stringify({ doing: buddy.state.doing })}\n\n`);
      listeners.add(res);
      return req.on("close", () => listeners.delete(res));
    }
    if (url.pathname === "/") { res.writeHead(200, { ...HEADERS, "Content-Type": "text/html; charset=utf-8" }); return res.end(page); }
    res.writeHead(404); res.end();
  } catch (e) {
    if (!res.headersSent) json(res, 400, { trouble: e.code || "unknown", detail: e.message });
  }
});

server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `The app may already be running: open ${HOME}\n(or choose another port: PORT=8378 node dobuki.js)` : e.message);
  process.exit(1);
});
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Dobuki: ${HOME}\nKeep this window open while you use it. Ctrl+C to stop.`);
  if (process.env.NO_BROWSER) return;
  const [program, args] = process.platform === "darwin" ? ["open", [HOME]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", HOME]] : ["xdg-open", [HOME]];
  spawn(program, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
});
