// საიტის აუდიტორია GA4-იდან (ბოლო 1 / 7 / 14 / 30 დღე) → public/data/stats.json (ფუტერი).
//
// ყოველდღე უშვებს .github/workflows/rates-tail.yml. env: GA4_CLIENT_ID, GA4_CLIENT_SECRET,
// GA4_REFRESH_TOKEN, GA4_PROPERTY_ID (token — scripts/ga4-auth.mjs-ით, ერთხელ).
// Worker-ი ფაილს ედჯზე კითხულობს და ფუტერში 7 ენაზე სვამს (იხ. src/index.js → statsHtml).
//
// ქვეყნისა და ენის სახელები აქვე ითარგმნება (Node-ის full ICU), რომ Worker-ს Intl-ზე
// დამოკიდებულება არ ჰქონდეს. რიცხვები — GA4-ის activeUsers / sessions / screenPageViews;
// GA4 ცნობილ ბოტებს თვითონ ფილტრავს.

import { writeFileSync } from "node:fs";

const LANGS = ["ka", "en", "ru", "uk", "az", "tr", "hy"];
const OUT = new URL("../public/data/stats.json", import.meta.url);

// GA4 ერთ request-ში მაქსიმუმ 4 dateRange-ს იღებს — ზუსტად ჩვენი 4 პერიოდი. ყველა
// "yesterday"-ით მთავრდება: დღევანდელი დღე GA4-ში ჯერ არასრულია (დამუშავება იგვიანებს),
// ანუ "1 დღე" = ბოლო სრული დღე. ფაილი ისედაც დღეში ერთხელ ახლდება.
const PERIODS = [1, 7, 14, 30];
const RANGES = PERIODS.map((n) => ({ name: "d" + n, startDate: n === 1 ? "yesterday" : `${n}daysAgo`, endDate: "yesterday" }));

// sessionSource → საძიებო სისტემა. Yandex-ს GA4 ხშირად "referral"-ად ითვლის
// (yandex.ru/referral, ya.ru/referral), ამიტომ channel group-ს არ ვენდობით.
const ENGINES = [
  ["Yandex", /(^|\.)yandex(\.[a-z.]+)?$|^ya\.ru$/],
  ["Google", /^(www\.)?google(\.[a-z.]+)?$/],
  ["Bing", /(^|\.)bing(\.com)?$/],
  ["Yahoo", /(^|\.)yahoo(\.[a-z.]+)?$/],
  ["DuckDuckGo", /duckduckgo/],
  ["Mail.ru", /(^|\.)mail\.ru$/],
];

const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`missing env ${k}`);
  return v.trim();
};

async function accessToken() {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env("GA4_CLIENT_ID"),
      client_secret: env("GA4_CLIENT_SECRET"),
      refresh_token: env("GA4_REFRESH_TOKEN"),
      grant_type: "refresh_token",
    }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("token: " + JSON.stringify(j));
  return j.access_token;
}

const report = (dims, metrics, extra = {}) => ({
  dateRanges: RANGES,
  dimensions: dims.map((name) => ({ name })),
  metrics: metrics.map((name) => ({ name })),
  ...extra,
});

async function fetchReports(token) {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${env("GA4_PROPERTY_ID")}:batchRunReports`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      requests: [
        report([], ["activeUsers", "sessions", "screenPageViews"]),
        report(["deviceCategory"], ["activeUsers"]),
        report(["countryId"], ["activeUsers"], { limit: 1000 }),
        report(["sessionSource"], ["sessions"], { limit: 5000 }),
        report(["pagePath"], ["screenPageViews"], { limit: 50000 }),
      ],
    }),
  });
  const j = await r.json();
  if (!j.reports) throw new Error("GA4: " + JSON.stringify(j).slice(0, 500));
  // რამდენიმე dateRange-ისას GA4 ყველა row-ს ბოლო განზომილებად range-ის სახელს უმატებს.
  return j.reports.map((rep) =>
    (rep.rows || []).map((row) => {
      const d = (row.dimensionValues || []).map((x) => x.value);
      return { range: d.pop(), d, m: row.metricValues.map((x) => +x.value) };
    })
  );
}

const pct = (part, total) => (total ? Math.round((part / total) * 100) : 0);
const names = (type, code) =>
  Object.fromEntries(LANGS.map((l) => [l, new Intl.DisplayNames([l], { type }).of(code)]));

function summarize([totals, devices, countries, sources, pages]) {
  const [users, sessions, views] = totals[0] ? totals[0].m : [0, 0, 0];

  const devTotal = devices.reduce((s, r) => s + r.m[0], 0);
  const mobile = pct(devices.filter((r) => r.d[0] === "mobile" || r.d[0] === "tablet").reduce((s, r) => s + r.m[0], 0), devTotal);

  const ctryTotal = countries.reduce((s, r) => s + r.m[0], 0);
  const topCountries = countries
    .filter((r) => /^[A-Z]{2}$/.test(r.d[0]))
    .sort((a, b) => b.m[0] - a.m[0])
    .slice(0, 3)
    .map((r) => ({ code: r.d[0], pct: pct(r.m[0], ctryTotal), names: names("region", r.d[0]) }))
    .filter((c) => c.pct >= 1);

  const srcTotal = sources.reduce((s, r) => s + r.m[0], 0);
  const byEngine = {};
  for (const r of sources) {
    const hit = ENGINES.find(([, re]) => re.test(r.d[0].toLowerCase()));
    if (hit) byEngine[hit[0]] = (byEngine[hit[0]] || 0) + r.m[0];
  }
  const searchSessions = Object.values(byEngine).reduce((a, b) => a + b, 0);
  const engines = Object.entries(byEngine)
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => ({ name, pct: pct(n, srcTotal) }))
    .filter((e) => e.pct >= 1)
    .slice(0, 3);

  // ენა URL-ის პრეფიქსით: /ru/… → ru, სხვა ყველაფერი → ka (root).
  const viewsByLang = {};
  let pageTotal = 0;
  for (const r of pages) {
    const m = /^\/(en|ru|uk|az|tr|hy)(\/|$)/.exec(r.d[0]);
    const l = m ? m[1] : "ka";
    viewsByLang[l] = (viewsByLang[l] || 0) + r.m[0];
    pageTotal += r.m[0];
  }
  const langs = Object.entries(viewsByLang)
    .sort((a, b) => b[1] - a[1])
    .map(([code, n]) => ({ code, pct: pct(n, pageTotal), names: names("language", code) }))
    .filter((l) => l.pct >= 1)
    .slice(0, 4);

  return { users, sessions, views, mobile, countries: topCountries, search: { pct: pct(searchSessions, srcTotal), engines }, langs };
}

const reports = await fetchReports(await accessToken());
const periods = {};
for (const n of PERIODS) periods[n] = summarize(reports.map((rows) => rows.filter((r) => r.range === "d" + n)));
if (!periods[30].users) throw new Error("GA4-მა 0 მომხმარებელი დააბრუნა — ფაილს არ ვცვლით.");

writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), periods }, null, 2) + "\n");
for (const n of PERIODS) console.log(`${n}d: ${periods[n].users} users, ${periods[n].sessions} sessions, ${periods[n].views} views`);
