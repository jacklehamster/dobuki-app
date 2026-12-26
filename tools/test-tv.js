// A small television in a browser page, to try the app without the real one: it shows cards and
// messages, and tells what is clicked. Also an example of a place (README, "Make a place").
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Test TV</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:24px;padding:24px;box-sizing:border-box;background:#0d0f14;color:#f4f1ea;font:24px system-ui;text-align:center}
h1{font-size:40px;margin:0}div{display:flex;gap:16px;flex-wrap:wrap;justify-content:center}button{font:inherit;padding:20px 28px;border-radius:14px;border:2px solid #343946;background:#1a1e27;color:inherit;cursor:pointer}button:hover,:focus-visible{border-color:#ffd27a;outline:0}</style>
<h1 id="t"></h1><div id="o"></div><script>
new EventSource("/screen").onmessage=function(m){var s=JSON.parse(m.data);t.textContent=s.title;o.replaceChildren.apply(o,(s.options||[]).map(function(x){var b=document.createElement("button");b.textContent=x;b.onclick=function(){fetch("/pick",{method:"POST",body:x})};return b}))}
</script>`;
const text = (description) => ({ type: "string", description });
const TOOLS = [
  { name: "show_choices", description: "Show a question and cards. The viewer picks one.", inputSchema: { type: "object", required: ["title", "options"], properties: { title: text("The question"), options: { type: "array", items: { type: "object", required: ["label"], properties: { label: text("On the card") } } } } } },
  { name: "show_message", description: "Show a short text.", inputSchema: { type: "object", required: ["text"], properties: { text: text("The text") } } },
  { name: "tv_control", description: "Go back to the home screen.", inputSchema: { type: "object", required: ["action"], properties: { action: { type: "string", enum: ["home", "pause", "resume", "next"] } } } },
  { name: "whats_on", description: "For the app's page: what is on screen.", inputSchema: { type: "object", properties: {} } },
  { name: "choose", description: "For the app's page: pick a card.", inputSchema: { type: "object", properties: { choice: text("Its label") } } },
  { name: "wait_for_event", description: "Wait for the viewer.", inputSchema: { type: "object", properties: { seconds: { type: "integer" } } } },
];

export function testTV(port = 0) {
  const HOME = { title: "Test TV" };
  let screen = HOME, waiting = null, early = null;
  const pages = new Set(), seen = { calls: [], get screen() { return screen; } };
  const show = (s) => { screen = s; for (const p of pages) p.write(`data: ${JSON.stringify(s)}\n\n`); };
  const pick = (label) => {
    const said = { event: { did: "picked", label, question: screen.title } };
    show(HOME);
    if (waiting) waiting(said); else early = said;
  };
  const wait = (seconds, res) => new Promise((done) => {
    if (early) { done(early); early = null; return; }
    if (waiting) waiting({});
    const finish = (said) => { clearTimeout(timer); if (waiting === finish) waiting = null; done(said); };
    const timer = setTimeout(() => finish({}), seconds * 1000);
    res.on("close", () => finish({}));
    waiting = finish;
  });
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.url === "/") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(PAGE); }
    if (req.url === "/screen") { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write(`data: ${JSON.stringify(screen)}\n\n`); pages.add(res); return req.on("close", () => pages.delete(res)); }
    if (req.url === "/pick") { pick(body); return res.end(); }
    if (req.url !== "/mcp" || req.method !== "POST") { res.writeHead(404); return res.end(); }
    const m = JSON.parse(body), reply = (result) => { res.writeHead(200, { "Content-Type": "application/json", "Mcp-Session-Id": randomUUID() }); res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result })); };
    if (m.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "Test TV" }, instructions: "A small test television. For a quiz, use show_choices for each question, then show_message for the result." });
    if (m.method === "tools/list") return reply({ tools: TOOLS });
    const { name, arguments: a = {} } = m.params || {};
    if (name === "wait_for_event") return reply({ content: [{ type: "text", text: JSON.stringify(await wait(Math.min(50, a.seconds || 45), res)) }] });
    if (name === "whats_on") return reply({ content: [{ type: "text", text: JSON.stringify({ title: screen === HOME ? "" : screen.title, choices: screen.options || [] }) }] });
    if (name === "choose") {
      const there = (screen.options || []).includes(a.choice);
      if (there) pick(a.choice);
      return reply({ content: [{ type: "text", text: JSON.stringify({ ok: there }) }], isError: !there });
    }
    seen.calls.push({ name, a });
    if (name === "show_choices") show({ title: String(a.title), options: (a.options || []).map((o) => String(o.label)) });
    else if (name === "show_message") show({ title: String(a.text) });
    else show(HOME);
    reply({ content: [{ type: "text", text: '{"ok":true}' }] });
  });
  return new Promise((r, no) => { server.on("error", no); server.listen(port, "127.0.0.1", () => r({ url: `http://127.0.0.1:${server.address().port}`, seen, pick, close: () => { server.closeAllConnections(); server.close(); } })); });
}
