// ერთჯერადი: GA4-ის წაკითხვის refresh token-ის მიღება (OAuth, Desktop app).
//
//   node scripts/ga4-auth.mjs C:\Users\johna\evro-oauth.json
//
// ბრაუზერში იხსნება Google-ის თანხმობის ფანჯარა (analytics.readonly). შედეგი იწერება
// client-ის JSON-ის გვერდით (evro-ga4-secrets.txt) — რეპოს გარეთ. იქიდან 3 მნიშვნელობა
// GitHub → Settings → Secrets → Actions-ში გადადის: GA4_CLIENT_ID, GA4_CLIENT_SECRET,
// GA4_REFRESH_TOKEN (+ GA4_PROPERTY_ID). token-ი ტერმინალში არ იბეჭდება.

import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { exec } from "node:child_process";
import { randomBytes } from "node:crypto";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/ga4-auth.mjs <oauth-client.json>");
  process.exit(1);
}
const raw = JSON.parse(readFileSync(file, "utf8"));
const c = raw.installed || raw.web;
if (!c || !c.client_id || !c.client_secret) {
  console.error("არასწორი ფაილი: მოსალოდნელია Desktop app-ის OAuth client JSON.");
  process.exit(1);
}

const state = randomBytes(16).toString("hex");
const server = createServer(async (req, res) => {
  const u = new URL(req.url, "http://127.0.0.1");
  if (u.pathname !== "/") return res.writeHead(404).end();
  const code = u.searchParams.get("code");
  if (!code || u.searchParams.get("state") !== state) {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("შეცდომა: " + (u.searchParams.get("error") || "state"));
    return finish(1, "ავტორიზაცია ვერ მოხერხდა: " + (u.searchParams.get("error") || "state mismatch"));
  }
  try {
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: c.client_id,
        client_secret: c.client_secret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });
    const tok = await r.json();
    if (!tok.refresh_token) throw new Error(JSON.stringify(tok));
    const out = join(dirname(file), "evro-ga4-secrets.txt");
    writeFileSync(
      out,
      `GA4_CLIENT_ID=${c.client_id}\nGA4_CLIENT_SECRET=${c.client_secret}\nGA4_REFRESH_TOKEN=${tok.refresh_token}\n`
    );
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end("მზადაა — შეგიძლია ეს ფანჯარა დახურო.");
    finish(0, "OK — ჩაიწერა: " + out);
  } catch (e) {
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" }).end("token-ის მიღება ვერ მოხერხდა.");
    finish(1, "token exchange: " + e.message);
  }
});

let redirectUri;
server.listen(0, "127.0.0.1", () => {
  redirectUri = `http://127.0.0.1:${server.address().port}/`;
  const auth =
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: c.client_id,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "https://www.googleapis.com/auth/analytics.readonly",
      access_type: "offline",
      prompt: "consent",
      state,
    });
  console.log("ბრაუზერში იხსნება Google-ის ავტორიზაცია. თუ არ გაიხსნა, ეს ბმული გახსენი:\n" + auth);
  const cmd = process.platform === "win32" ? `start "" "${auth}"` : process.platform === "darwin" ? `open "${auth}"` : `xdg-open "${auth}"`;
  exec(cmd);
});

function finish(code, msg) {
  (code ? console.error : console.log)(msg);
  server.close();
  setTimeout(() => process.exit(code), 100);
}
