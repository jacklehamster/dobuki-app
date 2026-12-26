// A place is anything Dobuki that the app connects to: the TV today, a game or a site tomorrow. The
// app knows nothing about what a place does. A place is an MCP server, which gives its tools and its
// instructions, and may say when something happens there (README, "Make a place").
import { Trouble, challengeOf, random } from "./pkce.js";

// The TV wants to know why, each time.
const press = (action) => ({ action, context: "Button pressed in the Dobuki app" });

// Offered on the page. "keys" are buttons that act at once, without ChatGPT.
export const KNOWN = [{
  name: "Dobuki TV", address: process.env.DOBUKI_TV || "https://dobuki.tv/mcp",
  help: { en: "Open dobuki.tv on your TV: its code is on the home screen.", fr: "Ouvre dobuki.tv sur ta télé : son code est sur l’accueil." },
  keys: [["⏸", "tv_control", press("pause")], ["▶", "tv_control", press("resume")], ["⏭", "tv_control", press("next")], ["⌂", "tv_control", press("home")]],
}];

// What a place says goes to the model as instructions, so only Dobuki's own addresses are accepted,
// or a program on this computer, for whoever is making a place.
export function addressOf(text) {
  let u;
  try { u = new URL(/^https?:\/\//.test(text) ? text : "https://" + text); } catch { throw new Trouble("place_address"); }
  const ours = u.protocol === "https:" && !u.port && /(^|\.)dobuki\.(tv|net)$/.test(u.hostname), here = u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname);
  if (!ours && !here || u.username || u.password) throw new Trouble("place_address");
  if (u.pathname === "/") u.pathname = "/mcp";
  u.hash = "";
  return u.href;
}

const get = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: "error" }); if (!r.ok) throw new Trouble("place_failed", `HTTP ${r.status}`); return r.json(); };
const quiet = (e) => { if (e instanceof Trouble) throw e; throw Object.assign(new Trouble("place_failed", e.message), { name: e.name }); };

// What a place shows at this moment, so that the app's page can be a remote made for it: big buttons for
// a choice, player keys for a video. A place of your own gives it with "whats_on" and "choose" (README).
const SCREENS = {
  tv_status: {
    see: (s) => (s.tv === "off" ? { off: true } : {
      title: String(s.title || ""), keys: s.screen === "home" ? [] : s.playing === undefined ? [3] : [s.playing ? 0 : 1, 2, 3],
      choices: s.screen === "choices" && Array.isArray(s.options) ? s.options : [],
    }),
    choose: (label) => ["tv_control", { ...press("pick"), option: label }],
  },
  whats_on: { see: (s) => ({ title: String(s.title || ""), keys: [], choices: Array.isArray(s.choices) ? s.choices : [] }), choose: (label) => ["choose", { choice: label }] },
};

export function places(store) {
  let pending = null, count = 0;
  const all = () => store.get("places") || [];
  const keep = (list) => store.set("places", list);
  const find = (id) => { const p = all().find((x) => x.id === id); if (!p) throw new Trouble("place_signin"); return p; };

  async function rpc({ address, token, session }, method, params, signal = new AbortController().signal) {
    const r = await fetch(address, {
      method: "POST", redirect: "error",
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(session && { "Mcp-Session-Id": session }), "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++count, method, params }), signal: AbortSignal.any([signal, AbortSignal.timeout(75000)]),
    });
    if (r.status === 401) throw new Trouble("place_signin");
    if (!r.ok) throw new Trouble("place_failed", `HTTP ${r.status}`);
    // A server may answer as one JSON, or as a stream that ends with the answer.
    const text = await r.text();
    const answers = /^text\/event-stream/.test(r.headers.get("content-type") || "") ? text.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("\n")).filter((d) => d.trim()).map((d) => JSON.parse(d)) : [JSON.parse(text)];
    const answer = answers.find((a) => "result" in a || "error" in a);
    if (!answer) throw new Trouble("place_failed", "no answer");
    if (answer.error) throw new Trouble("place_failed", answer.error.message);
    return Object.assign(answer.result, { session: r.headers.get("mcp-session-id") || session });
  }
  const hello = (p) => rpc(p, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "dobuki-app", version: "0.1.0" } });
  const call = async (id, ...rest) => {
    try { return await rpc({ ...find(id), session: sessions.get(id) }, ...rest); } catch (e) {
      if (e.code === "place_signin") keep(all().filter((p) => p.id !== id));
      if (e.name === "AbortError") throw e;
      return quiet(e);
    }
  };
  const sessions = new Map(), offers = new Map(), news = new Map();
  const said = (r) => { try { return JSON.parse(r.content.find((c) => c.type === "text").text); } catch { return {}; } };

  function add(address, name, token) {
    const list = all().filter((p) => p.address !== address), known = KNOWN.find((k) => k.address === address);
    name = String(name || (known && known.name) || new URL(address).hostname).slice(0, 60);
    // Also the name of its group of tools for the model: letters, digits and _.
    const base = name.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "place";
    let id = base;
    for (let i = 2; list.some((p) => p.id === id); i++) id = `${base}_${i}`;
    keep([...list, { id, name, address, ...(token && { token }) }]);
  }

  return {
    list: () => all().map(({ id, name, address }) => ({ id, name, address, keys: ((KNOWN.find((k) => k.address === address) || {}).keys || []).map(([sign]) => sign) })),
    known: () => KNOWN.filter((k) => !all().some((p) => p.address === k.address)).map(({ name, address, help }) => ({ name, address, help })),
    leave(id) { keep(all().filter((p) => p.id !== id)); sessions.delete(id); offers.delete(id); news.delete(id); },
    async press(id, n) {
      const { address } = find(id), key = ((KNOWN.find((k) => k.address === address) || {}).keys || [])[n];
      if (!key) throw new Trouble("unknown");
      const { content, isError } = await call(id, "tools/call", { name: key[1], arguments: key[2] });
      if (isError) throw new Trouble("place_failed", String(content[0] && content[0].text).slice(0, 200));
    },

    // null: this place does not say what it shows.
    async screen(id) {
      if (!offers.has(id)) await this.describe(id);
      const tool = Object.keys(SCREENS).find((n) => offers.get(id).includes(n));
      if (!tool) return null;
      const now = said(await call(id, "tools/call", { name: tool, arguments: {} }));
      // Told once by the TV, and meant for the model: kept for its next tool.
      if (now.tv_updated) news.set(id, now.tv_updated);
      const see = SCREENS[tool].see(now);
      return { ...see, choices: (see.choices || []).slice(0, 12).map((c) => String(c).slice(0, 200)) };
    },
    async choose(id, label) {
      if (!offers.has(id)) await this.describe(id);
      const tool = Object.keys(SCREENS).find((n) => offers.get(id).includes(n));
      if (!tool) throw new Trouble("unknown");
      const [name, args] = SCREENS[tool].choose(String(label || "").slice(0, 200)), r = await call(id, "tools/call", { name, arguments: args });
      if (r.isError) throw new Trouble("place_changed");
    },

    // Where to send the person so that they allow it, or nothing if the place is open to everybody.
    async start(text, redirect) {
      const address = addressOf(String(text || "").trim());
      try {
        try { const { serverInfo } = await hello({ address }); add(address, serverInfo && (serverInfo.title || serverInfo.name)); return ""; } catch (e) { if (e.code !== "place_signin") throw e; }
        const u = new URL(address), about = await get(`${u.origin}/.well-known/oauth-protected-resource${u.pathname}`);
        const issuer = new URL(addressOf(about.authorization_servers[0])).origin, o = await get(`${issuer}/.well-known/oauth-authorization-server`);
        for (const k of ["registration_endpoint", "authorization_endpoint", "token_endpoint"]) addressOf(o[k]);
        const r = await fetch(o.registration_endpoint, { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Dobuki", redirect_uris: [redirect] }), signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Trouble("place_failed", `HTTP ${r.status}`);
        const { client_id } = await r.json(), verifier = random(), state = random();
        pending = { address, name: about.resource_name, client_id, verifier, state, redirect, token: o.token_endpoint };
        const to = new URL(o.authorization_endpoint);
        for (const [k, v] of Object.entries({ response_type: "code", client_id, redirect_uri: redirect, state, resource: address, code_challenge_method: "S256", code_challenge: challengeOf(verifier) })) to.searchParams.set(k, v);
        return to.href;
      } catch (e) { return quiet(e); }
    },
    async finish(q) {
      const p = pending;
      if (!p || q.get("state") !== p.state) throw new Trouble("place_state");
      pending = null;
      if (q.get("error")) throw new Trouble("place_refused");
      const r = await fetch(p.token, { method: "POST", redirect: "error", body: new URLSearchParams({ grant_type: "authorization_code", code: q.get("code") || "", client_id: p.client_id, redirect_uri: p.redirect, code_verifier: p.verifier, resource: p.address }), signal: AbortSignal.timeout(15000) }).catch(quiet);
      if (!r.ok) throw new Trouble("place_failed", "the code was refused");
      add(p.address, p.name, (await r.json()).access_token);
    },

    async describe(id) {
      sessions.delete(id);
      const { instructions = "", session } = await hello(find(id)).catch((e) => { if (e.code === "place_signin") keep(all().filter((p) => p.id !== id)); return quiet(e); });
      if (session) sessions.set(id, session);
      const { tools } = await call(id, "tools/list", {});
      offers.set(id, tools.map((t) => t.name));
      return { instructions, tools: tools.filter((t) => !(t.name in WAITING) && !["whats_on", "choose"].includes(t.name)), waits: Object.keys(WAITING).find((n) => tools.some((t) => t.name === n)) };
    },
    async use(id, name, args, signal) {
      const r = await call(id, "tools/call", { name, arguments: args }, signal), told = news.get(id);
      if (told) { news.delete(id); r.content.push({ type: "text", text: JSON.stringify({ tv_updated: told }) }); }
      return r;
    },
    // The next thing that happens there, or null after a while.
    async wait(id, tool, signal) {
      const { content, isError } = await call(id, "tools/call", { name: tool, arguments: { seconds: 45 } }, signal);
      const said = JSON.parse(content.find((c) => c.type === "text").text);
      if (isError || said.ok === false) throw new Trouble("place_away", said.error);
      return WAITING[tool](said);
    },
  };
}

// How a place says that something happened. "answer": the model must react. "person": somebody did it,
// it did not just happen by itself.
const WAITING = {
  wait_for_event: (r) => (r.event ? { what: r.event, answer: r.answer !== false, person: r.person !== false } : null),
  // The TV's own, made for any AI. A card that starts a video needs nothing more.
  wait_for_viewer: ({ viewer: v }) => (v ? { what: v, answer: (v.did === "picked" && !v.starts) || v.did === "finished", person: v.did !== "finished" } : null),
};
