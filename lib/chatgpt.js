// Sign in with ChatGPT, for an open-source program on the user's own computer, and requests paid by
// their ChatGPT plan. https://developers.openai.com/siwc/token-sharing-open-source
import { createPublicKey, verify } from "node:crypto";
import { Trouble, challengeOf, random } from "./pkce.js";

const ISSUER = process.env.OPENAI_ISSUER || "https://auth.openai.com";
const API = process.env.OPENAI_API || "https://api.openai.com/v1";
const RESOURCE = "https://api.openai.com/v1";
const PLAN = "chatgpt.tokens.use.direct";
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN}`;
const DEAD = ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"];

const codeOf = (body) => (body && (body.error && body.error.code || typeof body.error === "string" && body.error || body.code)) || "";
const part = (text) => JSON.parse(Buffer.from(text, "base64url").toString());

async function checkIdToken(token, client, nonce) {
  const [head, body, signature] = String(token).split(".");
  const { kid, alg } = part(head), claims = part(body);
  if (alg !== "RS256") throw new Trouble("chatgpt_identity");
  const { keys } = await (await fetch(`${ISSUER}/.well-known/jwks.json`, { signal: AbortSignal.timeout(15000) })).json();
  const jwk = keys.find((k) => k.kid === kid);
  if (!jwk || !verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(signature, "base64url"))) throw new Trouble("chatgpt_identity");
  const now = Date.now() / 1000;
  if (claims.iss !== ISSUER || ![].concat(claims.aud).includes(client) || !claims.sub || !(claims.exp > now - 60) || nonce && claims.nonce !== nonce) throw new Trouble("chatgpt_identity");
  return claims;
}

export function chatgpt(store) {
  const saved = () => store.get("chatgpt") || {};
  let pending = null, refreshing = null;

  async function token(fields) {
    const r = await fetch(`${ISSUER}/api/accounts/oauth/token`, { method: "POST", body: new URLSearchParams({ ...fields, resource: RESOURCE }), signal: AbortSignal.timeout(20000) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Trouble("chatgpt_signin", codeOf(body) || `HTTP ${r.status}`), { dead: r.status < 500 && DEAD.includes(codeOf(body)) });
    return body;
  }
  const keep = (client, t, who, before = {}) => store.set("chatgpt", {
    client_id: client, sub: who.sub, email: who.email || before.email || "", id_token: t.id_token || before.id_token,
    access_token: t.access_token, refresh_token: t.refresh_token || before.refresh_token,
    scopes: (t.scope ? t.scope.split(" ") : before.scopes) || [], expires: Date.now() + (t.expires_in || 3600) * 1000,
  });

  async function access() {
    const s = saved();
    if (!s.access_token) throw new Trouble("chatgpt_signin");
    if (s.expires - Date.now() > 120000) return s.access_token;
    // One at a time: the refresh token changes at each use.
    refreshing ||= (async () => {
      try {
        const t = await token({ grant_type: "refresh_token", client_id: s.client_id, refresh_token: s.refresh_token });
        if (t.id_token && (await checkIdToken(t.id_token, s.client_id)).sub !== s.sub) throw new Trouble("chatgpt_identity");
        keep(s.client_id, t, s, s);
      } catch (e) {
        if (e.dead) forget();
        throw e;
      } finally { refreshing = null; }
    })();
    await refreshing;
    return saved().access_token;
  }
  // The registration is kept, so that signing in again is the same app in ChatGPT's settings.
  function forget() { const { client_id, sub, email } = saved(); store.set("chatgpt", client_id ? { client_id, sub, email } : undefined); }

  return {
    status() { const s = saved(); return { ready: !!s.access_token && s.scopes.includes(PLAN), signedIn: !!s.access_token, email: s.access_token ? s.email : "", known: !!s.client_id, model: store.get("model") || "" }; },

    start(redirect) {
      const s = saved(), nonce = random(), state = random(), verifier = random();
      pending = { state, nonce, verifier, redirect, client: s.client_id };
      const q = new URLSearchParams({
        client_id: s.client_id || "dynamic_agent_client", ext_agent_host_id: store.get("host"), response_type: "code", redirect_uri: redirect,
        scope: SCOPES, resource: RESOURCE, state, nonce, code_challenge_method: "S256", code_challenge: challengeOf(verifier),
      });
      if (!s.client_id) q.set("agent_name_hint", "Dobuki");
      if (s.email) q.set("login_hint", s.email);
      // Signed in, but without the right to use the plan: ask for it again.
      if (s.access_token && !s.scopes.includes(PLAN)) q.set("prompt", "consent");
      return `${ISSUER}/api/accounts/authorize?${q}`;
    },

    async finish(q) {
      const p = pending;
      if (!p || q.get("state") !== p.state) throw new Trouble("chatgpt_state");
      pending = null;
      if (q.get("error")) throw new Trouble(q.get("error") === "access_denied" ? "chatgpt_refused" : "chatgpt_signin", q.get("error"));
      if (q.has("iss") && q.get("iss") !== ISSUER) throw new Trouble("chatgpt_identity");
      const given = q.get("client_id");
      if (p.client && given && given !== p.client) throw new Trouble("chatgpt_identity");
      const client = p.client || given;
      if (!client || client === "dynamic_agent_client" || !q.get("code")) throw new Trouble("chatgpt_signin", "incomplete registration");
      const t = await token({ grant_type: "authorization_code", client_id: client, code: q.get("code"), code_verifier: p.verifier, redirect_uri: p.redirect });
      const who = await checkIdToken(t.id_token, client, p.nonce), before = saved();
      if (p.client && before.sub && before.sub !== who.sub) throw new Trouble("chatgpt_other_account");
      keep(client, t, who);
      if (!saved().scopes.includes(PLAN)) throw new Trouble("chatgpt_no_plan");
    },

    // True when OpenAI confirmed that the session is over on its side too.
    async leave(other) {
      const s = saved();
      let ended = !s.refresh_token;
      for (let i = 0; i < 3 && !ended; i++) {
        if (i) await new Promise((r) => setTimeout(r, 500 * i));
        ended = await fetch(`${ISSUER}/api/accounts/oauth/revoke`, { method: "POST", body: new URLSearchParams({ token: s.refresh_token, token_type_hint: "refresh_token", client_id: s.client_id }), signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
      }
      if (other) store.set("chatgpt", undefined); else forget();
      return ended;
    },

    async models() {
      const r = await fetch(`${API}/models`, { headers: { Authorization: `Bearer ${await access()}` }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw await refusal(r);
      return ((await r.json()).models || []).filter((m) => m.visibility === "list").map((m) => ({ id: m.slug, name: m.display_name || m.slug }));
    },

    // One request. Answers what the model produced: messages, reasoning, calls of the places' tools.
    async ask({ model, instructions, input, tools, signal }) {
      const r = await fetch(`${API}/responses`, {
        method: "POST", headers: { Authorization: `Bearer ${await access()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, instructions, input, tools, include: ["reasoning.encrypted_content"], store: false, stream: true }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
      });
      if (!r.ok) throw await refusal(r);
      const items = [];
      let left = "", done = false;
      const decoder = new TextDecoder();
      for await (const chunk of r.body) {
        left += decoder.decode(chunk, { stream: true });
        const events = left.split(/\r?\n\r?\n/);
        left = events.pop();
        for (const e of events) {
          const data = e.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
          if (!data || data === "[DONE]") continue;
          const event = JSON.parse(data);
          if (event.type === "response.output_item.done") items.push(event.item);
          else if (event.type === "response.completed") { done = true; if (!items.length) items.push(...(event.response.output || [])); }
          else if (event.type === "response.failed") throw troubleOf(event.response.error && event.response.error.code, event.response.error && event.response.error.message);
          else if (event.type === "response.incomplete") throw new Trouble("chatgpt_failed", "incomplete answer");
          else if (event.type === "error") throw troubleOf(event.code || codeOf(event), event.message);
        }
      }
      if (!done) throw new Trouble("chatgpt_failed", "the answer was cut");
      return items;
    },
  };
}

function troubleOf(code, detail) {
  if (code === "subscription_sharing_usage_limit_exceeded") return new Trouble("chatgpt_limit");
  if (code === "subscription_sharing_user_not_eligible") return new Trouble("chatgpt_not_eligible");
  if (code === "subscription_sharing_invalid_user") return new Trouble("chatgpt_signin", code);
  return new Trouble("chatgpt_failed", [code, detail].filter(Boolean).join(": ").slice(0, 300));
}
async function refusal(r) {
  const text = await r.text();
  let body = {};
  try { body = JSON.parse(text); } catch {}
  const t = troubleOf(codeOf(body), (body.error && body.error.message) || body.detail && String(body.detail) || `HTTP ${r.status}`);
  if (t.code === "chatgpt_failed" && r.status === 401) t.code = "chatgpt_signin";
  if (t.code === "chatgpt_failed" && r.headers.get("x-request-id")) t.message += ` (${r.headers.get("x-request-id")})`;
  return t;
}
