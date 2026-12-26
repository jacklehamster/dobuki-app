// A stand-in for OpenAI and one for a Dobuki place, as their documentation describes them.
import { createServer } from "node:http";
import { createHash, generateKeyPairSync, sign } from "node:crypto";

const listen = (server, port = 0) => new Promise((r) => server.listen(port, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`)));
const read = async (req) => { let s = ""; for await (const c of req) s += c; return s; };
const send = (res, body, code = 200) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

export async function fakeOpenAI(think, { name = "Model One", port } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const seen = { asks: [], bodies: [], refreshes: 0, revoked: 0, options: {} };
  let flow = null, url = "", refresh = "r0";
  const idToken = (client, nonce) => {
    const h = `${b64({ alg: "RS256", kid: "k1" })}.${b64({ iss: seen.options.iss || url, aud: client, sub: seen.options.sub || "user-1", email: "a@example.com", nonce, exp: Date.now() / 1000 + 3600 })}`;
    return `${h}.${sign("RSA-SHA256", Buffer.from(h), privateKey).toString("base64url")}`;
  };
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, url), body = await read(req);
    if (u.pathname === "/.well-known/jwks.json") return send(res, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" }] });
    if (u.pathname === "/api/accounts/authorize") {
      flow = Object.fromEntries(u.searchParams);
      seen.asks.push(flow);
      const to = new URL(flow.redirect_uri);
      to.searchParams.set("state", flow.state);
      if (seen.options.decline) to.searchParams.set("error", "access_denied");
      else { to.searchParams.set("code", "c1"); if (flow.client_id === "dynamic_agent_client") to.searchParams.set("client_id", "oaiapp_1"); }
      res.writeHead(302, { Location: to.href });
      return res.end();
    }
    if (u.pathname === "/api/accounts/oauth/token") {
      const q = Object.fromEntries(new URLSearchParams(body));
      if (q.client_id !== "oaiapp_1" || q.resource !== "https://api.openai.com/v1") return send(res, { error: "invalid_client" }, 400);
      if (q.grant_type === "refresh_token") {
        seen.refreshes++;
        if (q.refresh_token !== refresh) return send(res, { error: { code: "refresh_token_reused" } }, 400);
      } else if (createHash("sha256").update(q.code_verifier).digest("base64url") !== flow.code_challenge || q.redirect_uri !== flow.redirect_uri) return send(res, { error: "invalid_grant" }, 400);
      refresh = "r" + Math.random();
      return send(res, { access_token: "at-" + refresh, refresh_token: refresh, id_token: idToken("oaiapp_1", flow && flow.nonce), expires_in: seen.options.expires || 3600, scope: seen.options.scope || "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct" });
    }
    if (u.pathname === "/api/accounts/oauth/revoke") { seen.revoked++; res.writeHead(200); return res.end(); }
    if (req.headers.authorization !== "Bearer at-" + refresh) return send(res, { error: { code: "subscription_sharing_invalid_user" } }, 401);
    if (u.pathname === "/v1/models") return send(res, { models: [{ slug: "hidden", visibility: "hide" }, { slug: "m-1", display_name: name, visibility: "list" }, { slug: "m-2", display_name: "Model Two", visibility: "list" }] });
    if (u.pathname === "/v1/responses") {
      const b = JSON.parse(body);
      seen.bodies.push(b);
      if (seen.options.limit) return send(res, { error: { code: "subscription_sharing_usage_limit_exceeded" } }, 429);
      const items = think(b);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const text = items.map((item) => `event: response.output_item.done\ndata: ${JSON.stringify({ type: "response.output_item.done", item })}\n\n`).join("") + (seen.options.cut ? "" : `data: ${JSON.stringify({ type: "response.completed", response: { output: [] } })}\n\n`);
      // In two pieces, cut in the middle of a line.
      res.write(text.slice(0, 37));
      return setTimeout(() => res.end(text.slice(37)), 10);
    }
    send(res, {}, 404);
  });
  url = await listen(server, port);
  return { url, seen, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function fakePlace({ tools = ["show_choices", "see_screen"], waits = "wait_for_viewer", name = "Dobuki TV", open = false } = {}) {
  const seen = { calls: [], deeds: [], waiting: null, away: false, status: { screen: "home" }, token: "t".repeat(8) };
  let flow = null, url = "";
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, url), body = await read(req);
    if (u.pathname === "/.well-known/oauth-protected-resource/mcp") return send(res, { authorization_servers: [url], resource_name: name });
    if (u.pathname === "/.well-known/oauth-authorization-server") return send(res, { registration_endpoint: url + "/oauth/register", authorization_endpoint: url + "/connect", token_endpoint: url + "/oauth/token" });
    if (u.pathname === "/oauth/register") return send(res, { client_id: "tv.x" }, 201);
    if (u.pathname === "/connect") { flow = Object.fromEntries(u.searchParams); res.writeHead(302, { Location: `${flow.redirect_uri}?code=k&state=${flow.state}` }); return res.end(); }
    if (u.pathname === "/oauth/token") {
      const q = Object.fromEntries(new URLSearchParams(body));
      return createHash("sha256").update(q.code_verifier).digest("base64url") === flow.code_challenge ? send(res, { access_token: seen.token }) : send(res, { error: "invalid_grant" }, 400);
    }
    if (!open && req.headers.authorization !== `Bearer ${seen.token}`) return send(res, { error: "invalid_token" }, 401);
    const m = JSON.parse(body), reply = (result) => send(res, { jsonrpc: "2.0", id: m.id, result });
    if (m.method === "initialize") return reply({ instructions: `You are connected to ${name}.`, serverInfo: { name } });
    if (m.method === "tools/list") return reply({ tools: [...tools, ...(waits ? [waits] : [])].map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } })) });
    const { name: tool, arguments: a } = m.params, text = (o) => ({ type: "text", text: JSON.stringify(o) });
    if (tool !== waits) {
      if (tool === "tv_status") return reply({ content: [text({ ok: true, tv: "on", ...seen.status, tv_updated: seen.news })] });
      seen.calls.push({ name: tool, a });
      if (a.option && !(seen.status.options || []).includes(a.option)) return reply({ content: [text({ ok: false, error: "No single option matches" })], isError: true });
      return reply({ content: tool === "see_screen" ? [text({ ok: true }), { type: "image", data: "AAAA", mimeType: "image/jpeg" }] : [text({ ok: true })] });
    }
    if (seen.away) return reply({ content: [text({ ok: false, error: "The TV is off" })], isError: true });
    if (seen.deeds.length) return reply({ content: [text(waits === "wait_for_viewer" ? { ok: true, viewer: seen.deeds.shift() } : seen.deeds.shift())] });
    seen.waiting = (viewer) => { seen.waiting = null; reply({ content: [text(waits === "wait_for_viewer" ? { ok: true, viewer } : viewer)] }); };
    req.socket.on("close", () => { seen.waiting = null; });
  });
  url = await listen(server);
  return { url, seen, close: () => { server.closeAllConnections(); server.close(); } };
}
