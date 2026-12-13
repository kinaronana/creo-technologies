import crypto from "node:crypto";

async function adminStore() {
  const { getStore } = await import("@netlify/blobs");
  return getStore("charisi-admin");
}
async function storedAdmin() {
  const store = await adminStore();
  return store.get("account", { type: "json", consistency: "strong" });
}

const ALLOWED_FILES = new Set([
  "index.html",
  "pricing.json", "site-content.json", "services.html", "work.html", "contact.html", "about.html", "faq.html"
]);

function response(statusCode, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status: statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers }
  });
}
function cookieValue(event, name) {
  const raw = event.headers.cookie || event.headers.Cookie || "";
  const part = raw.split(";").map(x => x.trim()).find(x => x.startsWith(name + "="));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : "";
}
async function validSession(event) {
  const token = cookieValue(event, "creo_admin_session");
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !process.env.ADMIN_SESSION_SECRET) return false;
  const expected = crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const admin = await storedAdmin();
    const activeUsername = admin?.username || process.env.ADMIN_USERNAME;
    return data.exp > Date.now() && !!activeUsername && data.user === activeUsername;
  } catch (_) { return false; }
}
function verifyPassword(password, stored = process.env.ADMIN_PASSWORD_HASH || "") {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash || !/^[a-f0-9]{32,}$/.test(salt) || !/^[a-f0-9]{64,}$/.test(hash)) return false;
  const actual = crypto.scryptSync(password, salt, hash.length / 2);
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
async function github(path, method = "GET", content, sha) {
  const token = process.env.CREO_GITHUB_TOKEN;
  if (!token) throw new Error("The server is missing CREO_GITHUB_TOKEN.");
  const branch = process.env.CONTENT_BRANCH || process.env.BRANCH || "main";
  const url = "https://api.github.com/repos/kinaronana/creo-technologies/contents/" + encodeURIComponent(path).replace(/%2F/g, "/") + (method === "GET" ? "?ref=" + encodeURIComponent(branch) : "");
  const headers = { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const options = { method, headers };
  if (method === "PUT") {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify({ message: "Update " + path + " via Creo admin", content: Buffer.from(content, "utf8").toString("base64"), sha, branch });
  }
  const r = await fetch(url, options);
  const data = await r.json();
  if (!r.ok) throw new Error(data.message || "GitHub request failed.");
  return data;
}
async function githubUpload(path, base64) {
  const token = process.env.CREO_GITHUB_TOKEN;
  if (!token) throw new Error("The server is missing CREO_GITHUB_TOKEN.");
  const branch = process.env.CONTENT_BRANCH || process.env.BRANCH || "main";
  const url = "https://api.github.com/repos/kinaronana/creo-technologies/contents/" + encodeURIComponent(path).replace(/%2F/g, "/");
  const r = await fetch(url, {
    method: "PUT",
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Upload About image via Charisi Labs admin", content: base64, branch })
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.message || "Image upload failed.");
  return data;
}

export default async (request, context) => {
  // Functions v2 supplies invocation context for Netlify Blobs.
  const event = {
    httpMethod: request.method,
    headers: Object.fromEntries(request.headers.entries())
  };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS" } });
  if (request.method !== "POST") return response(405, { error: "Method not allowed." });
  let body;
  try { body = await request.json(); } catch (_) { return response(400, { error: "Invalid request." }); }

  if (body.action === "register") {
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    const setupToken = String(body.setupToken || "");
    const configuredToken = process.env.ADMIN_SETUP_TOKEN || "";
    if (!configuredToken || !process.env.ADMIN_SESSION_SECRET) return response(503, { error: "Administrator setup is not configured. Add ADMIN_SETUP_TOKEN and ADMIN_SESSION_SECRET in Netlify." });
    const provided = Buffer.from(setupToken);
    const expected = Buffer.from(configuredToken);
    if (!provided.length || provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return response(401, { error: "The one-time setup key is incorrect." });
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) return response(400, { error: "Username must be 3–40 characters and use letters, numbers, dots, underscores or hyphens." });
    if (password.length < 12 || password.length > 256) return response(400, { error: "Password must be at least 12 characters." });
    const store = await adminStore();
    const existing = await store.get("account", { type: "json", consistency: "strong" });
    if (existing) return response(409, { error: "An administrator account already exists. Registration is closed." });
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    const result = await store.setJSON("account", { username, salt, hash, createdAt: new Date().toISOString() }, { onlyIfNew: true });
    if (!result.modified) return response(409, { error: "An administrator account has already been created. Registration is closed." });
    return response(200, { ok: true });
  }

  if (body.action === "login") {
    const admin = await storedAdmin();
    const activeUsername = admin?.username || process.env.ADMIN_USERNAME;
    const username = String(body.username || "");
    const password = String(body.password || "");
    if (!activeUsername || !process.env.ADMIN_SESSION_SECRET || (!admin && !process.env.ADMIN_PASSWORD_HASH)) return response(503, { error: "Admin login is not configured yet. Complete one-time account setup." });
    const u = Buffer.from(username);
    const expectedUser = Buffer.from(activeUsername);
    const userOk = u.length === expectedUser.length && crypto.timingSafeEqual(u, expectedUser);
    const passwordOk = admin
      ? verifyPassword(password, admin.salt + ":" + admin.hash)
      : verifyPassword(password, process.env.ADMIN_PASSWORD_HASH);
    if (!userOk || !passwordOk) return response(401, { error: "Incorrect username or password." });
    const payload = Buffer.from(JSON.stringify({ user: username, exp: Date.now() + 8 * 60 * 60 * 1000 })).toString("base64url");
    const signature = crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET).update(payload).digest("base64url");
    return response(200, { ok: true }, { "Set-Cookie": "creo_admin_session=" + payload + "." + signature + "; HttpOnly; Secure; SameSite=Strict; Path=/.netlify/functions/admin-api; Max-Age=28800" });
  }

  if (body.action === "logout") {
    return response(200, { ok: true }, { "Set-Cookie": "creo_admin_session=; HttpOnly; Secure; SameSite=Strict; Path=/.netlify/functions/admin-api; Max-Age=0" });
  }

  if (!(await validSession(event))) return response(401, { error: "Your session has expired. Please sign in again." });

  try {
    if (body.action === "upload-image") {
      const filename = String(body.filename || "");
      const mimeType = String(body.mimeType || "");
      const base64 = String(body.content || "");
      const extensions = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
      if (!extensions[mimeType] || !new RegExp("^about-[0-9]+\\." + extensions[mimeType] + "$").test(filename)) return response(400, { error: "Invalid image type or filename." });
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return response(400, { error: "Invalid image data." });
      const bytes = Buffer.from(base64, "base64");
      if (!bytes.length || bytes.length > 5 * 1024 * 1024) return response(413, { error: "The image must be 5 MB or smaller." });
      const saved = await githubUpload("images/" + filename, base64);
      return response(200, { ok: true, path: saved.content.path });
    }
    if (body.action === "get") {
      const path = String(body.path || "");
      if (!ALLOWED_FILES.has(path)) return response(400, { error: "That file cannot be accessed." });
      const file = await github(path);
      return response(200, { content: Buffer.from(file.content, "base64").toString("utf8"), sha: file.sha });
    }
    if (body.action === "save") {
      const path = String(body.path || "");
      if (!ALLOWED_FILES.has(path) || typeof body.content !== "string" || typeof body.sha !== "string") return response(400, { error: "Invalid save request." });
      if (Buffer.byteLength(body.content, "utf8") > 500000) return response(413, { error: "File is too large." });
      if (path === "pricing.json") {
        let parsed;
        try { parsed = JSON.parse(body.content); } catch (_) { return response(400, { error: "Pricing data must be valid JSON." }); }
        if (!Array.isArray(parsed.groups) || !parsed.groups.length || parsed.groups.some(g => !Array.isArray(g.cards))) return response(400, { error: "Pricing data must contain service groups and cards." });
      }
      const saved = await github(path, "PUT", body.content, body.sha);
      return response(200, { ok: true, sha: saved.content.sha });
    }
    if (body.action === "session") return response(200, { ok: true });
    return response(400, { error: "Unknown action." });
  } catch (error) {
    return response(500, { error: error.message || "The request could not be completed." });
  }
};
