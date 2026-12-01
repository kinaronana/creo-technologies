const crypto = require("node:crypto");

const ALLOWED_FILES = new Set([
  "index.html", "pricing.json", "services.html", "work.html",
  "contact.html", "about.html", "faq.html"
]);

function send(res, status, body, headers = {}) {
  for (const [key, value] of Object.entries({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "X-Content-Type-Options": "nosniff",
    ...headers
  })) res.setHeader(key, value);
  return res.status(status).send(JSON.stringify(body));
}

function cookieValue(req, name) {
  const raw = req.headers.cookie || "";
  const part = raw.split(";").map(x => x.trim()).find(x => x.startsWith(name + "="));
  if (!part) return "";
  try { return decodeURIComponent(part.slice(name.length + 1)); } catch (_) { return ""; }
}

function validSession(req) {
  const token = cookieValue(req, "charisi_admin_session");
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !process.env.ADMIN_SESSION_SECRET) return false;
  const expected = crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return data.exp > Date.now() && data.user === process.env.ADMIN_USERNAME;
  } catch (_) { return false; }
}

function verifyPassword(password) {
  const stored = process.env.ADMIN_PASSWORD_HASH || "";
  const [salt, hash] = stored.split(":");
  if (!salt || !hash || !/^[a-f0-9]{32,}$/i.test(salt) || !/^[a-f0-9]{64,}$/i.test(hash)) return false;
  const actual = crypto.scryptSync(password, salt, hash.length / 2);
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function github(path, method = "GET", content, sha) {
  const token = process.env.CREO_GITHUB_TOKEN;
  if (!token) throw new Error("The server is missing CREO_GITHUB_TOKEN.");
  const branch = process.env.CONTENT_BRANCH || "main";
  const url = "https://api.github.com/repos/kinaronana/creo-technologies/contents/" +
    encodeURIComponent(path).replace(/%2F/g, "/") +
    (method === "GET" ? "?ref=" + encodeURIComponent(branch) : "");
  const headers = {
    Authorization: "Bearer " + token,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28"
  };
  const options = { method, headers };
  if (method === "PUT") {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify({
      message: "Update " + path + " via Charisi Labs admin",
      content: Buffer.from(content, "utf8").toString("base64"),
      sha,
      branch
    });
  }
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "GitHub request failed.");
  return data;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { error: "Method not allowed." });
  }

  let body;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid body");
  } catch (_) {
    return send(res, 400, { error: "Invalid request." });
  }

  if (body.action === "login") {
    if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD_HASH || !process.env.ADMIN_SESSION_SECRET) {
      return send(res, 503, { error: "Admin login is not configured. Add the required Vercel environment variables." });
    }
    const username = String(body.username || ""), password = String(body.password || "");
    const u = Buffer.from(username), expectedUser = Buffer.from(process.env.ADMIN_USERNAME);
    const userOk = u.length === expectedUser.length && crypto.timingSafeEqual(u, expectedUser);
    if (!userOk || !verifyPassword(password)) return send(res, 401, { error: "Incorrect username or password." });

    const payload = Buffer.from(JSON.stringify({
      user: username, exp: Date.now() + 8 * 60 * 60 * 1000
    })).toString("base64url");
    const signature = crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET).update(payload).digest("base64url");
    return send(res, 200, { ok: true }, {
      "Set-Cookie": "charisi_admin_session=" + payload + "." + signature + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800"
    });
  }

  if (body.action === "logout") {
    return send(res, 200, { ok: true }, {
      "Set-Cookie": "charisi_admin_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"
    });
  }

  if (!validSession(req)) return send(res, 401, { error: "Your session has expired. Please sign in again." });

  try {
    if (body.action === "get") {
      const path = String(body.path || "");
      if (!ALLOWED_FILES.has(path)) return send(res, 400, { error: "That file cannot be accessed." });
      const file = await github(path);
      return send(res, 200, { content: Buffer.from(file.content, "base64").toString("utf8"), sha: file.sha });
    }
    if (body.action === "save") {
      const path = String(body.path || "");
      if (!ALLOWED_FILES.has(path) || typeof body.content !== "string" || typeof body.sha !== "string") {
        return send(res, 400, { error: "Invalid save request." });
      }
      if (Buffer.byteLength(body.content, "utf8") > 500000) return send(res, 413, { error: "File is too large." });
      if (path === "pricing.json") {
        let parsed;
        try { parsed = JSON.parse(body.content); } catch (_) { return send(res, 400, { error: "Pricing data must be valid JSON." }); }
        if (!Array.isArray(parsed.groups) || !parsed.groups.length || parsed.groups.some(g => !Array.isArray(g.cards))) {
          return send(res, 400, { error: "Pricing data must contain service groups and cards." });
        }
      }
      const saved = await github(path, "PUT", body.content, body.sha);
      return send(res, 200, { ok: true, sha: saved.content.sha });
    }
    if (body.action === "session") return send(res, 200, { ok: true });
    return send(res, 400, { error: "Unknown action." });
  } catch (error) {
    return send(res, 500, { error: error.message || "The request could not be completed." });
  }
};
