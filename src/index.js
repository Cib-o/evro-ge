// evro.ge — Cloudflare Worker
// /api/rates → ეროვნული ბანკის კურსის proxy (CORS-ით).
// HTML გვერდები → ცოცხალი კურსი ედჯზე ისმება [data-ssr] ელემენტებში (crawler-ებისთვის),
//                 ხოლო client JS იმავეს ავსებს refresh-ისთვის. რიცხვი არსად არ არის hardcode —
//                 ყოველ მოთხოვნაზე NBG-დან მოდის (edge-ქეშით).
// დანარჩენი → სტატიკური ფაილები public/-დან.

const NBG = "https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/ka/json";
const HISTORY_CODES = ["EUR", "USD", "GBP", "TRY", "RUB"]; // /api/rates?date= — ის, რაც public/data/rates-შია
const SSR_CODES = ["EUR", "USD", "GBP", "TRY", "RUB"];

// Multilingual: Georgian at root, other languages under /{lang}/ (static, pre-rendered).
const LANGS = ["en", "ru", "uk", "az", "tr", "hy"];
// "date" SSR prefix per language (matches @rate_on in the translation dictionary).
const RATE_ON = { ka: "კურსი", en: "Rate on", ru: "Курс на", uk: "Курс на", az: "Məzənnə", tr: "Kur", hy: "Փոխարժեք" };
// Don't language-redirect crawlers — they must reach each URL as requested (hreflang guides them).
const BOT_RE = /bot|crawl|spider|slurp|bing|yandex|baidu|duckduckbot|facebookexternalhit|embedly|quora|pinterest|slackbot|telegrambot|whatsapp|googlebot|google-inspectiontool|petalbot|semrush|ahrefs|mj12/i;

function langFromPath(pathname) {
  const m = /^\/(en|ru|uk|az|tr|hy)(?:\/|$)/.exec(pathname);
  return m ? m[1] : "ka";
}

function pickAcceptLang(header) {
  if (!header) return null;
  const prefs = header.split(",").map((part) => {
    const [tag, q] = part.trim().split(";q=");
    return { code: tag.slice(0, 2).toLowerCase(), q: q ? parseFloat(q) : 1 };
  }).sort((a, b) => b.q - a.q);
  for (const { code } of prefs) {
    if (code === "ka") return "ka";
    if (LANGS.includes(code)) return code;
  }
  return null;
}

// First-visit language redirect: humans only, no lang cookie, HTML navigation on a ka path.
function maybeRedirect(request, url) {
  if (request.method !== "GET") return null;
  const p = url.pathname;
  if (langFromPath(p) !== "ka") return null;                 // already a language page
  if (p.startsWith("/api") || /\.[a-z0-9]+$/i.test(p)) return null; // assets/files
  const accept = request.headers.get("accept") || "";
  if (!accept.includes("text/html")) return null;
  if (BOT_RE.test(request.headers.get("user-agent") || "")) return null;

  const cookie = request.headers.get("cookie") || "";
  const cm = /(?:^|;\s*)lang=([a-z]{2})/.exec(cookie);
  let lang;
  if (cm) {
    lang = cm[1];                                             // explicit choice (either direction) wins
  } else {
    // no cookie: visitors in Georgia default to Georgian — don't auto-send them away
    if ((request.cf && request.cf.country) === "GE") return null;
    lang = pickAcceptLang(request.headers.get("accept-language"));
  }
  if (!lang || lang === "ka" || !LANGS.includes(lang)) return null;

  const headers = new Headers({ location: "/" + lang + p, "cache-control": "no-store", vary: "Cookie, Accept-Language" });
  if (!cm) headers.append("set-cookie", `lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`);
  return new Response(null, { status: 302, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/rates") {
      return handleRates(env, url.searchParams.get("date"));
    }

    const redirect = maybeRedirect(request, url);
    if (redirect) return redirect;

    // Yandex Webmaster verification — Worker-იდან პირდაპირ ვაბრუნებთ, რადგან Cloudflare
    // assets-ი ".html" მისამართს clean-URL-ზე 307-ით ამისამართებს (verification იშლება).
    if (url.pathname === "/yandex_a04709ce19b8497c.html") {
      return new Response(
        '<html>\n    <head>\n        <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">\n    </head>\n    <body>Verification: a04709ce19b8497c</body>\n</html>\n',
        { headers: { "content-type": "text/html; charset=utf-8" } }
      );
    }

    const res = await env.ASSETS.fetch(request);

    // sitemap-ის lastmod ედჯზე ისმება — იხ. freshSitemap().
    if (url.pathname === "/sitemap.xml") return freshSitemap(res);

    // ისტორიული სერიები: დასრულებული წელი უცვლელია — immutable. მიმდინარე წელს
    // ყოველდღიური job ავსებს, ამიტომ მოკლე TTL.
    if (url.pathname.startsWith("/data/rates/")) return cachedSeries(res, url.pathname);

    // self-hosted შრიფტები: ფაილის სახელში Google-ის ვერსიაა (…-v48-…) ⇒ შიგთავსი არ იცვლება.
    if (url.pathname.startsWith("/fonts/")) return immutableAsset(res);

    // SSR მხოლოდ ჩვენს HTML გვერდებზე (trailing-slash directory). ".html" პირდაპირი
    // მისამართები (მაგ. Yandex/Google verification ფაილები) უცვლელად გადის.
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("text/html") || request.method !== "GET" || url.pathname.endsWith(".html")) return res;

    // ანალიტიკის სკრიპტი ყოველთვის ეკვრის; კურსის SSR — თუ NBG მოგვცა, თუ არადა
    // ბოლო ცნობილი კურსით (იხ. lastKnownRates).
    let rewriter = new HTMLRewriter().on("body", new TailScriptHandler());
    const computed = (await liveRates()) || (await lastKnownRates(env));
    if (computed && computed.rates) {
      const lang = langFromPath(url.pathname);
      rewriter = rewriter.on("[data-ssr]", new SsrHandler(computed.rates, computed.date, RATE_ON[lang] || RATE_ON.ka));
    }

    // 12-თვიანი გრაფიკი — მხოლოდ landing-ებზე.
    const chartCur = chartCurrencyFor(url.pathname);
    if (chartCur) {
      const chart = chartFrom(await loadSeries(env, chartCur, 365), computed && computed.rates && computed.rates[chartCur]);
      if (chart) rewriter = rewriter.on("[data-chart]", new ChartHandler(chart, 4));
    }

    // ფუტერის „საიტის აუდიტორია“ (GA4, ბოლო 30 დღე) — სარეკლამოებისთვის.
    const stats = await loadStats(env);
    if (stats) {
      const lang = langFromPath(url.pathname);
      rewriter = rewriter
        .on("head", new AppendHandler(STATS_CSS))
        .on("footer.foot .contact", new AfterHandler(statsHtml(stats, lang)));
    }

    const out = rewriter.transform(res);

    // HTML მცირე ხნით იქეშება ედჯზე (სისწრაფისთვის), მაგრამ სწრაფად ნახლდება:
    // 5 წთ "ახალი", შემდეგ stale-while-revalidate — ანუ კურსის/დიფლოის ცვლილება
    // სწრაფად ვრცელდება, client JS კი მომხმარებელს ისედაც აცოცხლებს რიცხვს.
    const headers = new Headers(out.headers);
    headers.set("cache-control", "public, max-age=300, stale-while-revalidate=3600");
    return new Response(out.body, { status: out.status, statusText: out.statusText, headers });
  },

  // ყოველდღიური cron (wrangler.jsonc → triggers.crons): IndexNow-ს ვატყობინებთ,
  // რომ დღევანდელი კურსი განახლდა.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(submitIndexNow(env));
  },
};

// ── sitemap: ცოცხალი lastmod ─────────────────────────────────────────────────
// public/sitemap.xml სტატიკურია და მისი lastmod ბილდის დღეს იყინება — ყოველდღიური
// კურსის საიტისთვის ეს მცდარი "აქ ახალი არაფერია" სიგნალია. lastmod-ს ედჯზე
// ვცვლით NBG-ის რეალური validFromDate-ით (ანუ იმ დღით, როცა რიცხვი მართლა შეიცვალა).
async function freshSitemap(res) {
  if (!res.ok) return res;
  let date = null;
  try {
    const computed = computeRates(await fetchNBG());
    date = computed && computed.date;
  } catch (e) {
    /* fallback ქვემოთ */
  }
  if (!date) date = new Date().toISOString().slice(0, 10);

  const xml = (await res.text()).replace(/<lastmod>[^<]*<\/lastmod>/g, `<lastmod>${date}</lastmod>`);
  const headers = new Headers(res.headers);
  headers.set("cache-control", "public, max-age=3600");
  return new Response(xml, { status: res.status, headers });
}

// ── ისტორიული სერიები: /data/rates/<CUR>-<YYYY>.json ─────────────────────────
// დასრულებული წლის ფაილს არასდროს შევეხებით — ერთი წელი immutable. მიმდინარე წელს
// ყოველდღიური GitHub Action ერთ რიცხვს ამატებს, ანუ 1 საათი + stale-while-revalidate
// საკმარისია (გრაფიკის მარჯვენა კიდეს client-ი ისედაც ცოცხალი კურსით ავსებს).
function cachedSeries(res, pathname) {
  if (!res.ok) return res;
  const m = /-(\d{4})\.json$/.exec(pathname);
  const sealed = m && +m[1] < new Date().getUTCFullYear();
  const headers = new Headers(res.headers);
  headers.set("cache-control", sealed ? "public, max-age=31536000, immutable" : "public, max-age=3600, stale-while-revalidate=86400");
  headers.set("access-control-allow-origin", "*");
  return new Response(res.body, { status: res.status, headers });
}

function immutableAsset(res) {
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  return new Response(res.body, { status: res.status, headers });
}

// ── IndexNow (cron) ──────────────────────────────────────────────────────────
// ping აღწევს Bing-ს, Yandex-ს, Yahoo-სა და DuckDuckGo-ს (Google IndexNow-ს არ იყენებს).
// კურსი ყოველ სამუშაო დღეს იცვლება, ანუ გვერდების შიგთავსი მართლა ახლდება — მაგრამ
// სრულ სიას მაინც არ ვაგზავნით ყოველდღე (429): landing-ები ყოველდღე, amount-გვერდები
// 1/7-იანი როტაციით, ანუ თითოეული კვირაში ერთხელ.
const INDEXNOW_KEY = "d940979fa17f0e6139b34758501289e7"; // = public/<key>.txt
const INDEXNOW_HOST = "evro.ge";
const AMOUNT_PATH = /\/\d+-[a-z]+-[a-z]+\/$/;
const ROTATION = 7;

async function submitIndexNow(env) {
  const res = await env.ASSETS.fetch(new Request(`https://${INDEXNOW_HOST}/sitemap.xml`));
  if (!res.ok) throw new Error("sitemap " + res.status);
  const xml = await res.text();
  const all = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

  const slot = Math.floor(Date.now() / 86400000) % ROTATION;
  const urlList = [];
  let seen = 0;
  for (const u of all) {
    if (AMOUNT_PATH.test(new URL(u).pathname) && seen++ % ROTATION !== slot) continue;
    urlList.push(u);
  }
  if (!urlList.length) throw new Error("sitemap-ში URL ვერ მოიძებნა");

  const ping = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: INDEXNOW_HOST,
      key: INDEXNOW_KEY,
      keyLocation: `https://${INDEXNOW_HOST}/${INDEXNOW_KEY}.txt`,
      urlList,
    }),
  });
  // 200 = OK, 202 = მიღებულია (key-ს ვალიდაცია მიმდინარეობს) — ორივე წესრიგშია.
  console.log(`IndexNow → HTTP ${ping.status} (${urlList.length}/${all.length} URL, slot ${slot})`);
  return ping.status;
}

// ── /api/rates ───────────────────────────────────────────────────────────────
async function handleRates(env, date) {
  const json = (body, status, maxAge) =>
    new Response(body, {
      status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "access-control-allow-origin": "*",
        "cache-control": `public, max-age=${maxAge}`,
      },
    });

  // ?date=YYYY-MM-DD — /kursi-tarighze/-ისთვის, მხოლოდ იმ 1–2 დღეზე, რომელიც public/data-ში
  // ჯერ არ ჩაწერილა. NBG თარიღზე **მოქმედ** ჩანაწერს აბრუნებს (კვირას — შაბათისას), ანუ
  // პასუხის date = ეფექტური თარიღი. წარსული დღე უცვლელია ⇒ გრძელი ქეში.
  if (date != null) {
    const today = new Date().toISOString().slice(0, 10);
    const max = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "2015-01-01" || date > max) return json('{"error":"bad date"}', 400, 3600);
    const past = date < today;
    try {
      const qs = HISTORY_CODES.map((c) => `currencies=${c}`).join("&");
      const upstream = await fetch(`${NBG}/?${qs}&date=${date}`, { cf: { cacheTtl: past ? 2592000 : 1800, cacheEverything: true } });
      if (!upstream.ok) throw new Error("upstream " + upstream.status);
      return json(await upstream.text(), 200, past ? 86400 : 1800);
    } catch (e) {
      return json(JSON.stringify({ error: String(e) }), 502, 0);
    }
  }

  try {
    const upstream = await fetch(NBG, { cf: { cacheTtl: 1800, cacheEverything: true } });
    if (!upstream.ok) throw new Error("upstream " + upstream.status);
    return json(await upstream.text(), 200, 1800);
  } catch (e) {
    // NBG მიუწვდომელია — ბოლო ცნობილ კურსს ვაბრუნებთ NBG-ის ფორმატში, რომ client-ის
    // parser-ს (nbgMap) ცვლილება არ დასჭირდეს. მოკლე ქეში — რომ აღდგენისთანავე გადავიდეს.
    const last = await lastKnownRates(env);
    if (!last) return json(JSON.stringify({ error: String(e) }), 502, 0);
    return json(
      JSON.stringify([
        {
          date: last.date + "T00:00:00.000Z",
          currencies: Object.entries(last.rates).map(([code, rate]) => ({
            code, quantity: 1, rate, validFromDate: last.date + "T00:00:00.000Z", stale: true,
          })),
        },
      ]),
      200,
      300
    );
  }
}

// ── კურსი → მაპი ──────────────────────────────────────────────────────────────
async function fetchNBG() {
  const upstream = await fetch(NBG, { cf: { cacheTtl: 1800, cacheEverything: true } });
  if (!upstream.ok) throw new Error("upstream " + upstream.status);
  return upstream.json();
}

/** ცოცხალი კურსი NBG-დან; null — თუ ვერ მივიღეთ (ბლოკი, redirect-ლუპი, downtime). */
async function liveRates() {
  try {
    return computeRates(await fetchNBG());
  } catch (e) {
    console.log("NBG fetch failed → fallback:", String(e).slice(0, 120));
    return null;
  }
}

/**
 * Fallback: public/data/rates/latest.json — ბოლო ცნობილი კურსი, რომელსაც
 * ყოველდღიური GitHub Action აახლებს. NBG-ის API 2026-08-15-ს redirect-ლუპში
 * ჩავარდა და გვერდები crawler-ს „—.————"-ს აჩვენებდნენ; ერთი დღით ძველი, სწორი
 * თარიღით მონიშნული რიცხვი ამაზე გაცილებით ჯობია. ერთი ASSETS subrequest.
 */
async function lastKnownRates(env) {
  try {
    const res = await env.ASSETS.fetch(new Request("https://evro.ge/data/rates/latest.json"));
    if (!res.ok) return null;
    const j = await res.json();
    if (!j || !j.rates || !j.date) return null;
    const rates = {};
    for (const code of SSR_CODES) if (typeof j.rates[code] === "number") rates[code] = j.rates[code];
    return Object.keys(rates).length ? { rates, date: j.date } : null;
  } catch (e) {
    return null;
  }
}

function computeRates(data) {
  const day = Array.isArray(data) ? data[0] : data;
  if (!day || !day.currencies) return null;
  const m = {};
  day.currencies.forEach((c) => { m[c.code] = c; });
  const rates = {};
  // ყველა NBG ვალუტა (/valutis-kursi/-ის სრული ცხრილი); fallback (latest.json) — მხოლოდ SSR_CODES
  for (const code of Object.keys(m)) {
    if (m[code].rate) rates[code] = m[code].rate / (m[code].quantity || 1);
  }
  if (!Object.keys(rates).length) return null;
  const anchor = m.EUR || m.USD;
  const date = ((anchor && anchor.validFromDate) || day.date || "").slice(0, 10);
  return { rates, date };
}

// ── data-ssr → რიცხვი ──────────────────────────────────────────────────────────
//  spec: "EUR" | "100*EUR" | "100/EUR" | "EUR/USD" | "100*EUR/USD" | "date"
function evalSSR(spec, rates) {
  const x = /^(?:(\d+(?:\.\d+)?)([*/]))?([A-Z]{3})(?:\/([A-Z]{3}))?$/.exec(spec);
  if (!x) return null;
  let r = rates[x[3]];
  if (r == null || !isFinite(r)) return null;
  if (x[4]) { const d = rates[x[4]]; if (d == null || !isFinite(d) || d === 0) return null; r = r / d; }
  if (!x[1]) return r;
  const a = parseFloat(x[1]);
  return x[2] === "*" ? a * r : a / r;
}

function fmtNum(n, dp) {
  const s = n.toFixed(dp);
  const parts = s.split(".");
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return parts.join(".");
}

class SsrHandler {
  constructor(rates, date, rateOn) {
    this.rates = rates;
    this.date = date;
    this.rateOn = rateOn || "კურსი";
  }
  element(el) {
    const spec = el.getAttribute("data-ssr");
    if (!spec) return;
    let out = null;
    if (spec === "date") {
      out = this.date ? this.rateOn + " " + this.date : null;
    } else if (spec === "day") {
      // მხოლოდ თარიღი, DD.MM.YYYY (/kursi-tarighze/ — client-იც ამავე ფორმატით წერს)
      out = this.date ? this.date.slice(8, 10) + "." + this.date.slice(5, 7) + "." + this.date.slice(0, 4) : null;
    } else {
      const dp = parseInt(el.getAttribute("data-dp") || "4", 10);
      const v = evalSSR(spec, this.rates);
      if (v != null) out = fmtNum(v, dp);
    }
    if (out == null) return;
    if (el.tagName === "input") el.setAttribute("value", out);
    else el.setInnerContent(out);
  }
}

// ── ისტორიული გრაფიკი (edge-SSR) ─────────────────────────────────────────────
// გრაფიკიც ედჯზე ივსება, ისევე როგორც კურსი. ალტერნატივა — SVG build-time-ზე
// ჩაბეჭდვა — ნიშნავდა, რომ ხაზი ბოლო ბილდზე გაიყინებოდა (მონაცემი ყოველდღე
// ახლდება, HTML კი არა), ან ყოველდღე 42 გვერდის კომიტს მოითხოვდა.
//
// მხოლოდ landing-ებზე: 2 ASSETS subrequest (მიმდინარე + წინა წელი), ლოკალური.
const CHART_CUR = { "/": "EUR", "/dolari-lari/": "USD", "/rublis-kursi/": "RUB", "/liris-kursi/": "TRY", "/funtis-kursi/": "GBP" };
const CHART_W = 680, CHART_H = 180, CHART_PAD = 8;

function chartCurrencyFor(pathname) {
  const p = pathname.replace(/^\/(en|ru|uk|az|tr|hy)(?=\/)/, "") || "/";
  return CHART_CUR[p] || null;
}

/** ბოლო `days` დღის კურსები (ძველიდან ახლისკენ), null-ები ამოღებული. */
async function loadSeries(env, cur, days) {
  const now = new Date();
  const y = now.getUTCFullYear();
  const need = days > 300 ? [y - 1, y] : [y];
  const chunks = [];
  for (const yr of need) {
    try {
      const res = await env.ASSETS.fetch(new Request(`https://evro.ge/data/rates/${cur}-${yr}.json`));
      if (!res.ok) continue;
      const doc = await res.json();
      const start = Date.UTC(yr, 0, 1);
      doc.v.forEach((val, i) => { if (val != null) chunks.push([start + i * 86400000, val]); });
    } catch (e) { /* ერთი წელი რომ დააკლდეს, დანარჩენით მაინც ვხატავთ */ }
  }
  chunks.sort((a, b) => a[0] - b[0]);
  const cutoff = now.getTime() - days * 86400000;
  return chunks.filter(([t]) => t >= cutoff);
}

/** სერიიდან SVG path + სტატისტიკა. */
function chartFrom(series, live) {
  const pts = series.map(([, v]) => v);
  // მარჯვენა კიდე — ცოცხალი კურსი (JSON გუშინდელით მთავრდება).
  if (live != null && isFinite(live)) pts.push(live);
  if (pts.length < 2) return null;
  const lo = Math.min(...pts), hi = Math.max(...pts);
  const span = hi - lo || 1;
  const x = (i) => CHART_PAD + (i * (CHART_W - 2 * CHART_PAD)) / (pts.length - 1);
  const yy = (r) => CHART_PAD + ((hi - r) * (CHART_H - 2 * CHART_PAD)) / span;
  const d = pts.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${yy(r).toFixed(1)}`).join("");
  const first = pts[0], last = pts[pts.length - 1];
  return { d, lo, hi, chg: first ? ((last - first) / first) * 100 : 0 };
}

class ChartHandler {
  constructor(chart, dp) { this.chart = chart; this.dp = dp; }
  element(el) {
    const spec = el.getAttribute("data-chart");
    if (!spec || !this.chart) return;
    if (spec === "path") { el.setAttribute("d", this.chart.d); return; }
    if (spec === "area") { el.setAttribute("d", `${this.chart.d}L${CHART_W - CHART_PAD} ${CHART_H}L${CHART_PAD} ${CHART_H}Z`); return; }
    if (spec === "min") return el.setInnerContent(fmtNum(this.chart.lo, this.dp));
    if (spec === "max") return el.setInnerContent(fmtNum(this.chart.hi, this.dp));
    if (spec === "chg") return el.setInnerContent((this.chart.chg >= 0 ? "+" : "−") + Math.abs(this.chart.chg).toFixed(1) + "%");
  }
}

// ── ანალიტიკის სკრიპტის ჩართვა ────────────────────────────────────────────────
// public/ev.js არ წერია გენერირებულ HTML-ში: ედჯზე ეკვრის, რომ 378 გვერდის
// ხელახლა აგება (და i18n-ის whitespace churn) არ დაგვჭირდეს ერთი <script>-ისთვის.
const TAIL_SCRIPT = '<script src="/ev.js" defer></script>';

class TailScriptHandler {
  element(el) {
    el.append(TAIL_SCRIPT, { html: true });
  }
}

// ── ფუტერი: საიტის აუდიტორია ─────────────────────────────────────────────────
// public/data/stats.json-ს ყოველდღე წერს scripts/fetch-stats.mjs (GA4, GitHub Action).
// ედჯზე ჩაისმება და არა build-time-ზე: რიცხვი ყოველდღე იცვლება, 721 გვერდი კი არა.
// სერვერზე დარენდერებული — ციფრებს საძიებოებიც და სარეკლამოებიც JS-ის გარეშე ხედავენ.
// პერიოდის გადართვა — CSS-ით (radio + label), JS-ის გარეშე. ნაგულისხმევი: 30 დღე.
// "1 დღე" = ბოლო სრული დღე (GA4 დღევანდელს ჯერ არ ამთავრებს), იხ. fetch-stats.mjs.
const STATS_PERIODS = ["1", "7", "14", "30"];
const STATS_DEFAULT = "30";
const STATS_L = {
  ka: { h: "საიტის აუდიტორია", p: (n) => `${n} დღე`, users: "ვიზიტორი", sessions: "ვიზიტი", views: "გვერდის ნახვა", mobile: "მობილურიდან", search: "ძიებიდან", langs: "ენები", src: "წყარო: Google Analytics · განახლდა" },
  en: { h: "Site audience", p: (n) => `${n} ${n === "1" ? "day" : "days"}`, users: "visitors", sessions: "visits", views: "page views", mobile: "on mobile", search: "from search", langs: "Languages", src: "Source: Google Analytics · updated" },
  ru: { h: "Аудитория сайта", p: (n) => `${n} ${n === "1" ? "день" : "дней"}`, users: "посетителей", sessions: "визитов", views: "просмотров страниц", mobile: "с мобильных", search: "из поиска", langs: "Языки", src: "Источник: Google Analytics · обновлено" },
  uk: { h: "Аудиторія сайту", p: (n) => `${n} ${n === "1" ? "день" : "днів"}`, users: "відвідувачів", sessions: "візитів", views: "переглядів сторінок", mobile: "з мобільних", search: "з пошуку", langs: "Мови", src: "Джерело: Google Analytics · оновлено" },
  az: { h: "Saytın auditoriyası", p: (n) => `${n} gün`, users: "ziyarətçi", sessions: "ziyarət", views: "səhifə baxışı", mobile: "mobildən", search: "axtarışdan", langs: "Dillər", src: "Mənbə: Google Analytics · yeniləndi" },
  tr: { h: "Site kitlesi", p: (n) => `${n} gün`, users: "ziyaretçi", sessions: "ziyaret", views: "sayfa görüntüleme", mobile: "mobilden", search: "aramadan", langs: "Diller", src: "Kaynak: Google Analytics · güncellendi" },
  hy: { h: "Կայքի լսարան", p: (n) => `${n} օր`, users: "այցելու", sessions: "այց", views: "էջի դիտում", mobile: "բջջայինից", search: "որոնումից", langs: "Լեզուներ", src: "Աղբյուր՝ Google Analytics · թարմացվել է" },
};
const STATS_CSS =
  "<style>.foot .stats{margin-top:14px;font-size:13px;line-height:1.65}" +
  ".foot .stats-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px}" +
  ".foot .stats-h{font-weight:700}" +
  ".foot .stp{position:absolute;opacity:0;pointer-events:none}" +
  ".foot .stats-tabs{display:inline-flex;gap:2px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:3px}" +
  ".foot .stats-tabs label{border-radius:7px;padding:3px 9px;font-size:12.5px;font-weight:600;color:var(--muted);cursor:pointer}" +
  ".foot .stats-p{display:none}.foot .stats b{font-weight:700}" +
  STATS_PERIODS.map((n) => `#stp${n}:checked~.stats-top label[for=stp${n}]{background:var(--euro);color:#fff}#stp${n}:checked~.stats-p${n}{display:block}`).join("") +
  ".foot .stp:focus-visible~.stats-top .stats-tabs{outline:2px solid var(--euro);outline-offset:2px}" +
  ".foot .stats-src{opacity:.7;font-size:12px;margin-top:2px}</style>";

async function loadStats(env) {
  try {
    const res = await env.ASSETS.fetch(new Request("https://evro.ge/data/stats.json"));
    if (!res.ok) return null;
    const s = await res.json();
    return s && s.periods && s.periods[STATS_DEFAULT] && s.periods[STATS_DEFAULT].users > 0 ? s : null;
  } catch (e) {
    return null; // სტატისტიკა არასავალდებულოა — გვერდი მის გარეშეც სრულია
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function statsHtml(s, lang) {
  const L = STATS_L[lang] || STATS_L.ka;
  const periods = STATS_PERIODS.filter((n) => s.periods[n] && s.periods[n].users > 0);
  const [y, m, d] = String(s.updated).split("-");
  return (
    `<div class="stats">` +
    periods.map((n) => `<input type="radio" name="stp" id="stp${n}" class="stp"${n === STATS_DEFAULT ? " checked" : ""}>`).join("") +
    `<div class="stats-top"><span class="stats-h">${L.h}</span><span class="stats-tabs">` +
    periods.map((n) => `<label for="stp${n}">${L.p(n)}</label>`).join("") +
    `</span></div>` +
    periods.map((n) => `<div class="stats-p stats-p${n}">${statsRows(s.periods[n], lang, L)}</div>`).join("") +
    `<div class="stats-src">${L.src} ${d}.${m}.${y}</div></div>`
  );
}

function statsRows(s, lang, L) {
  const nm = (x) => esc((x.names && (x.names[lang] || x.names.en)) || x.code);
  const rows = [
    `<b>${fmtNum(s.users, 0)}</b> ${L.users} · <b>${fmtNum(s.sessions, 0)}</b> ${L.sessions} · <b>${fmtNum(s.views, 0)}</b> ${L.views}`,
  ];
  const r2 = [`${s.mobile}% ${L.mobile}`];
  if (s.countries && s.countries.length) r2.push(s.countries.map((c) => `${nm(c)} ${c.pct}%`).join(", "));
  rows.push(r2.join(" · "));
  const r3 = [];
  if (s.search && s.search.pct) {
    const eng = (s.search.engines || []).map((e) => `${esc(e.name)} ${e.pct}%`).join(", ");
    r3.push(`${s.search.pct}% ${L.search}${eng ? ` (${eng})` : ""}`);
  }
  if (s.langs && s.langs.length) r3.push(`${L.langs}: ${s.langs.map((l) => `${nm(l)} ${l.pct}%`).join(", ")}`);
  if (r3.length) rows.push(r3.join(" · "));
  return rows.map((r) => `<div>${r}</div>`).join("");
}

class AppendHandler {
  constructor(html) { this.html = html; }
  element(el) { el.append(this.html, { html: true }); }
}

class AfterHandler {
  constructor(html) { this.html = html; }
  element(el) { el.after(this.html, { html: true }); }
}

// ტესტირებისთვის ხელმისაწვდომი (Worker-ისთვის default export-ს იყენებს).
export { evalSSR, fmtNum, computeRates, langFromPath, pickAcceptLang, maybeRedirect, submitIndexNow, statsHtml };
