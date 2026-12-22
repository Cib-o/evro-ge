#!/usr/bin/env node
/*
 * evro.ge — programmatic page generator (multi-currency, edge-SSR ready).
 *
 * აგენერირებს:
 *   • amount გვერდებს ხშირად ძებნად თანხებზე — EUR↔GEL და USD↔GEL.
 *   • დოლარის სადესანტო გვერდს /dolari-lari/ ("დოლარის კურსი").
 *   • robots.txt + sitemap.xml + IndexNow key ფაილს.
 *
 *   node scripts/build-pages.js
 *
 * კურსი არსად არ არის hardcode. რიცხვები ცარიელია ("—"), ხოლო:
 *   • Worker (src/index.js) ცოცხალ კურსს ედჯზე ასმევს [data-ssr] ელემენტებში (crawler-ებისთვის).
 *   • client JS იმავე [data-ssr]-ს ავსებს /api/rates-დან (მომხმარებლისთვის, refresh).
 * data-ssr ენა: "EUR" (1 ერთეულის კურსი), "100*EUR", "100/EUR", "date".
 */

"use strict";

const fs = require("fs");
const path = require("path");

const SITE = "https://evro.ge";
const PUBLIC = path.join(__dirname, "..", "public");

const AMOUNTS = [1, 5, 10, 20, 50, 88, 100, 150, 200, 300, 500, 1000];

// ლარის მხარეს ყოველთვის "ნორმალური" თანხებია (1 ლარი რამდენი რუბლია — რეალური query).
// უცხოური ვალუტის მხარეს კი მასშტაბი ვალუტაზეა დამოკიდებული: 1 რუბლი = ~0.03 ლარი,
// ანუ "1 რუბლი ლარში" უაზრო გვერდია — რუსულად 1000/5000/10000 рублей იძებნება.
const RUB_AMOUNTS = [100, 500, 1000, 2000, 3000, 5000, 10000, 15000, 20000, 30000, 50000, 100000];
const TRY_AMOUNTS = [50, 100, 200, 500, 1000, 1500, 2000, 3000, 5000, 10000, 20000, 50000];

// IndexNow key (Bing/Yandex/Yahoo/DuckDuckGo). key ფაილი public/-ში ცხოვრობს.
const INDEXNOW_KEY = "d940979fa17f0e6139b34758501289e7";

const TODAY = new Date().toISOString().slice(0, 10);

// ვალუტის ფორმები (ქართული ბრუნვები ხელით).
//   amounts  — უცხოური ვალუტის თანხები (X → ლარი მიმართულებისთვის)
//   landing  — ამ ვალუტის სადესანტო გვერდი (cta/ჯვარედინი ბმულებისთვის)
const CUR = {
  EUR: { code: "EUR", sym: "€", slug: "evro", latin: "evro", nom: "ევრო", gen: "ევროს", loc: "ევროში", a: "ევროა", amounts: AMOUNTS, landing: "/" },
  USD: { code: "USD", sym: "$", slug: "dolari", latin: "dolari", nom: "დოლარი", gen: "დოლარის", loc: "დოლარში", a: "დოლარია", amounts: AMOUNTS, landing: "/dolari-lari/" },
  RUB: { code: "RUB", sym: "₽", slug: "rubli", latin: "rubli", nom: "რუბლი", gen: "რუბლის", loc: "რუბლში", a: "რუბლია", amounts: RUB_AMOUNTS, landing: "/rublis-kursi/" },
  TRY: { code: "TRY", sym: "₺", slug: "lira", latin: "lira", nom: "ლირა", gen: "ლირის", loc: "ლირაში", a: "ლირაა", amounts: TRY_AMOUNTS, landing: "/liris-kursi/" },
};

// amount-გვერდების რიგი — ჯვარედინი ბმულებისა და ტექსტის ვარიანტების გასანაწილებლად.
const ORDER = ["EUR", "USD", "RUB", "TRY"];

// რომელი თანხების სია ეკუთვნის მიმართულებას: ლარიდან — ყოველთვის AMOUNTS.
function amountsFor(c, toGel) {
  return toGel ? c.amounts : AMOUNTS;
}

function nearestIn(list, a) {
  return list.reduce((best, x) => (Math.abs(x - a) < Math.abs(best - a) ? x : best), list[0]);
}

// ── დამხმარეები ──────────────────────────────────────────────────────────────
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function relatedAmounts(a, list) {
  return list
    .filter((x) => x !== a)
    .sort((p, q) => Math.abs(p - a) - Math.abs(q - a))
    .slice(0, 4)
    .sort((p, q) => p - q);
}

// ვარიანტის ინდექსი — დამოკიდებულია თანხაზე, მიმართულებასა და ვალუტაზე,
// რომ მეზობელი/პარალელური გვერდები ერთსა და იმავე ტექსტს არ იმეორებდნენ.
function variantIndex(a, c, toGel) {
  const i = amountsFor(c, toGel).indexOf(a);
  return (i + (toGel ? 0 : 1) + ORDER.indexOf(c.code)) % 4;
}

function paragraph(a, c, toGel) {
  const toGelV = [
    `${a} ${c.nom} ლარში გადაიყვანება დღევანდელ ${c.code}/GEL კურსზე გამრავლებით. კურსს ადგენს საქართველოს ეროვნული ბანკი და ის დღეში ერთხელ ახლდება, ამიტომ ზემოთ ნაჩვენები თანხა ყოველთვის უახლეს ოფიციალურ მაჩვენებელს ასახავს.`,
    `რამდენი ლარია ${a} ${c.nom}? პასუხი დღევანდელ კურსზეა დამოკიდებული, რომელიც ავტომატურად ჩაიტვირთა გვერდის თავში. თუ ${a} ${c.gen} გადარიცხვას ან გადაცვლას აპირებ, ჯობია წინასწარ შეადარო ბანკებისა და გადარიცხვის სერვისების პირობები.`,
    `${a} ${c.gen} ღირებულება ლარში მუდმივად მერყეობს ვალუტის ბაზრის მიხედვით. აქ ნაჩვენები რიცხვი ეროვნული ბანკის ოფიციალურ კურსს ეყრდნობა — იმავე კურსს, რომელსაც ბანკები საბაზისოდ იყენებენ.`,
    `${a} ${c.nom} დღეს რამდენ ლარს უდრის? გამოთვლა მარტივია — ${a} მრავლდება ერთი ${c.gen} მიმდინარე კურსზე. ქვემოთ ასევე ნახავ საპირისპირო გადათვლასაც, ანუ ${a} ლარი რამდენი ${c.a}.`,
  ];
  const fromGelV = [
    `${a} ლარი ${c.loc} გადაიყვანება ერთი ${c.gen} დღევანდელ კურსზე გაყოფით. კურსს ადგენს საქართველოს ეროვნული ბანკი და ის დღეში ერთხელ ახლდება, ამიტომ ${a} ლარის ღირებულება ${c.loc} დროთა განმავლობაში იცვლება.`,
    `${a} ლარი რამდენი ${c.a}? ზემოთ ნაჩვენები თანხა გამოითვალა ეროვნული ბანკის უახლესი ${c.code}/GEL კურსით. თუ ${c.loc} თანხის გადარიცხვა გჭირდება, შეადარე სხვადასხვა სერვისის საკომისიო და კურსი.`,
    `${a} ლარის ღირებულება ${c.loc} დამოკიდებულია მიმდინარე გაცვლით კურსზე. აქ ნაჩვენები რიცხვი ოფიციალურ NBG კურსს ეყრდნობა და ავტომატურად ახლდება.`,
    `${a} ლარი დღეს რამდენი ${c.a}? გამოთვლა მარტივია — ${a} ლარი იყოფა ერთი ${c.gen} მიმდინარე კურსზე. ქვემოთ ნახავ საპირისპირო გადათვლასაც — ${a} ${c.nom} რამდენი ლარია.`,
  ];
  return (toGel ? toGelV : fromGelV)[variantIndex(a, c, toGel)];
}

// worked-example აბზაცი — ცოცხალი (SSR) რიცხვებით + ლათინური ტრანსლიტერაცია.
// ამით თითო გვერდს უნიკალური, რეალური მონაცემი აქვს (thin-content-ის საწინააღმდეგოდ).
function workedExample(a, c, toGel) {
  const exprResult = toGel ? `${a}*${c.code}` : `${a}/${c.code}`;
  const exprRev = toGel ? `${a}/${c.code}` : `${a}*${c.code}`;
  const span = (e) => `<span class="num" data-ssr="${e}" data-dp="2">—</span>`;
  if (toGel) {
    const latin = `${a} ${c.latin} lari, ${a} ${c.code} to GEL`;
    return `${a} ${c.nom} დღევანდელი ოფიციალური კურსით არის ${span(exprResult)} ლარი (${latin}). მაჩვენებელი საქართველოს ეროვნული ბანკის კურსს ეყრდნობა და დღეში ერთხელ ახლდება. საპირისპიროდ, ${a} ლარი დაახლოებით ${span(exprRev)} ${c.nom}.`;
  }
  const latin = `${a} lari ${c.latin}, ${a} GEL to ${c.code}`;
  return `${a} ლარი დღევანდელი ოფიციალური კურსით არის ${span(exprResult)} ${c.nom} (${latin}). მაჩვენებელი საქართველოს ეროვნული ბანკის კურსს ეყრდნობა და დღეში ერთხელ ახლდება. საპირისპიროდ, ${a} ${c.nom} დაახლოებით ${span(exprRev)} ლარი.`;
}

// ── ისტორიული გრაფიკი ─────────────────────────────────────────────────────────
// SVG ცარიელი მოდის — `d`-ს და მინ/მაქს რიცხვებს **Worker ავსებს ედჯზე**
// (src/index.js → ChartHandler), ისევე როგორც კურსს. build-time-ზე ჩაბეჭდვა
// ნიშნავდა, რომ ხაზი ბოლო ბილდზე გაიყინებოდა — მონაცემი ხომ ყოველდღე ახლდება.
//
// i18n: <svg> OPAQUE-ია, ანუ არ ითარგმნება. caption-ის რიცხვები ცალკე <span>-ებშია,
// ამიტომ შაბლონი ხდება „მინიმუმი {0} ₾, მაქსიმუმი {1} ₾…" — ერთი key ყველა ვალუტაზე.
function chartBlock(gen, code) {
  return `    <div class="chartbox">
      <div class="chart-head">
        <h2>${gen} კურსის დინამიკა</h2>
${CHART_RANGES}
      </div>
      <div class="chart-wrap">
      <svg class="chart" data-cur="${code}" viewBox="0 0 680 180" width="680" height="180" aria-hidden="true" focusable="false">
        <path class="chart-area" data-chart="area" d=""></path>
        <path class="chart-line" data-chart="path" d=""></path>
      </svg>
      <div class="chart-tip num" hidden></div>
      </div>
      <p class="chart-cap">მინიმუმი <span class="num" data-chart="min">—</span> ₾, მაქსიმუმი <span class="num" data-chart="max">—</span> ₾, ცვლილება <span class="num" data-chart="chg">—</span></p>
    </div>
`;
}


// ── კონვერტერი (ნებისმიერი ორი ვალუტა, ⇄) — ლოგიკა public/conv.js-შია ─────────────────
// NBG-ის 42 ვალუტა და მისი ერთეული (quantity, როგორც nbg.gov.ge-ზე). პირველი 9 — ყველაზე ხშირი.
const NBG_QTY = { EUR: 1, USD: 1, GBP: 1, TRY: 1, RUB: 100, AMD: 1000, AZN: 1, UAH: 10, CHF: 1, AED: 10, AUD: 1, BRL: 1, BYN: 1, CAD: 1, CNY: 10, CZK: 10, DKK: 10, EGP: 10, HKD: 10, HUF: 100, ILS: 10, INR: 100, IRR: 10000, ISK: 100, JPY: 100, KGS: 100, KRW: 1000, KWD: 1, KZT: 100, MDL: 10, NOK: 10, NZD: 1, PLN: 10, QAR: 10, RON: 10, RSD: 100, SEK: 10, SGD: 1, TJS: 10, TMT: 10, UZS: 1000, ZAR: 10 };
const CONV_CODES = ["GEL", ...Object.keys(NBG_QTY)];
const FLAG = { GEL: "ge", EUR: "eu", USD: "us", GBP: "gb", TRY: "tr", RUB: "ru", AMD: "am", AZN: "az", UAH: "ua", CHF: "ch", AED: "ae", AUD: "au", BRL: "br", BYN: "by", CAD: "ca", CNY: "cn", CZK: "cz", DKK: "dk", EGP: "eg", HKD: "hk", HUF: "hu", ILS: "il", INR: "in", IRR: "ir", ISK: "is", JPY: "jp", KGS: "kg", KRW: "kr", KWD: "kw", KZT: "kz", MDL: "md", NOK: "no", NZD: "nz", PLN: "pl", QAR: "qa", RON: "ro", RSD: "rs", SEK: "se", SGD: "sg", TJS: "tj", TMT: "tm", UZS: "uz", ZAR: "za" };
const CONV_SYM = { GEL: "₾", EUR: "€", USD: "$", GBP: "£", TRY: "₺", RUB: "₽", AMD: "֏", AZN: "₼", UAH: "₴", ILS: "₪", JPY: "¥", CNY: "¥", KZT: "₸" };
const SWAP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4 3 8l4 4"/><path d="M3 8h13"/><path d="m17 20 4-4-4-4"/><path d="M21 16H8"/></svg>';
const convOpts = (sel) => CONV_CODES.map((c) => `<option value="${c}"${c === sel ? " selected" : ""}>${c}${CONV_SYM[c] ? " " + CONV_SYM[c] : ""}</option>`).join("");
function convBlock(from) {
  return `    <div class="conv" id="convert" data-conv>
      <div class="conv-cell"><input class="conv-input num" inputmode="decimal" value="100" aria-label="${from}"><select class="conv-cur" aria-label="${from}">${convOpts(from)}</select></div>
      <button class="conv-swap" type="button" aria-label="⇄">${SWAP_SVG}</button>
      <div class="conv-cell"><input class="conv-input num" inputmode="decimal" data-ssr="100*${from}" data-dp="2" value="" aria-label="GEL"><select class="conv-cur" aria-label="GEL">${convOpts("GEL")}</select></div>
      <div class="conv-rate num"></div>
    </div>`;
}
// გრაფიკის პერიოდები — ლოგიკა public/chart.js-შია
const CHART_RANGES = `        <div class="chart-rng" role="group"><button type="button" data-r="30" aria-pressed="false">1 თვე</button><button type="button" data-r="90" aria-pressed="false">3 თვე</button><button type="button" data-r="365" aria-pressed="true">1 წელი</button><button type="button" data-r="1825" aria-pressed="false">5 წელი</button><button type="button" data-r="all" aria-pressed="false">ყველა</button></div>`;
const FB_LINK = '<a class="fb" href="https://www.facebook.com/ioaneabasha/" target="_blank" rel="noopener" aria-label="Facebook" title="Facebook"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M24 12.07C24 5.41 18.63 0 12 0S0 5.41 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.95.93-1.95 1.88v2.26h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z"/></svg></a>';
const MAIL_LINK = '<a class="mail" href="mailto:contact@evro.ge" title="Email"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2.2V17h16V7.2l-8 5.3-8-5.3zM5.2 7 12 11.5 18.8 7H5.2z"/></svg>contact@evro.ge</a>';
// One wrapper element so the i18n template stays "…: {0}" (same hash key, no retranslation).
const CONTACT_LINKS = `<span class="links">${FB_LINK}${MAIL_LINK}</span>`;

// ── საერთო CSS / head ─────────────────────────────────────────────────────────
// კონვერტერი/გრაფიკი/ფუტერი — იგივე ბლოკი public/index.html-შიც
const UI_CSS = `.conv{margin-top:20px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:10px}
.conv-cell{display:flex;flex-direction:row;align-items:center;gap:6px;min-width:0;background:var(--panel);border:1px solid rgba(11,21,48,.14);border-radius:14px;padding:6px 6px 6px 14px;transition:border-color .15s,box-shadow .15s}
.conv-cell:focus-within{border-color:var(--euro);box-shadow:0 0 0 3px rgba(27,58,143,.12)}
.conv-input{flex:1;min-width:0;width:100%;margin:0;border:none;background:none;font-family:"Space Grotesk",monospace;font-variant-numeric:tabular-nums;font-size:24px;font-weight:600;color:var(--ink);padding:8px 0}
.conv-input:focus{outline:none}
.conv-cur{flex:0 0 auto;border:none;border-radius:10px;background:var(--paper);padding:10px 6px 10px 10px;font-family:"Space Grotesk",monospace;font-size:15px;font-weight:700;color:var(--ink);cursor:pointer}
.conv-swap{width:44px;height:44px;border-radius:50%;border:1px solid rgba(11,21,48,.14);background:var(--panel);color:var(--euro);display:grid;place-items:center;cursor:pointer;transition:transform .25s,border-color .15s,background .15s}
.conv-swap:hover{border-color:var(--euro);background:#F5F7FC}
.conv-swap svg{width:18px;height:18px}
.conv-swap.turned{transform:rotate(180deg)}
.conv-rate{grid-column:1/-1;min-height:18px;font-size:13px;color:var(--muted)}
@media(max-width:560px){.conv{grid-template-columns:1fr;gap:6px}.conv-swap{justify-self:center;transform:rotate(90deg)}.conv-swap.turned{transform:rotate(270deg)}.conv-input{font-size:22px}}
.chart-head{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.chartbox .chart-head h2{margin:0}
.chart-rng{display:flex;gap:2px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:3px}
.chart-rng button{border:none;background:none;border-radius:7px;padding:5px 9px;font:inherit;font-size:12.5px;font-weight:600;color:var(--muted);cursor:pointer}
.chart-rng button[aria-pressed=true]{background:var(--euro);color:#fff}
.chart-wrap{position:relative}
.chart-cur{display:flex;gap:2px;flex-wrap:wrap;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:3px}
.chart-cur button{display:inline-flex;align-items:center;gap:5px;border:none;background:none;border-radius:7px;padding:5px 8px;font-family:"Space Grotesk",monospace;font-size:12.5px;font-weight:700;color:var(--muted);cursor:pointer}
.chart-cur button[aria-pressed=true]{background:var(--paper);color:var(--ink);box-shadow:inset 0 0 0 1px var(--line)}
.chart-cur .flag{width:16px;height:12px}
@media(max-width:700px){.chart-head h2{flex-basis:100%}}
.chart{touch-action:pan-y;cursor:crosshair}
.chart-vl{stroke:var(--euro);stroke-width:1;stroke-dasharray:3 3;opacity:0;vector-effect:non-scaling-stroke}
.chart-dot{fill:var(--panel);stroke:var(--euro);stroke-width:2.5;opacity:0;vector-effect:non-scaling-stroke}
.chartbox.hover .chart-vl,.chartbox.hover .chart-dot{opacity:1}
.chart-tip{position:absolute;top:8px;transform:translateX(-50%);background:var(--ink);color:#fff;font-size:13px;font-weight:600;padding:5px 9px;border-radius:8px;white-space:nowrap;pointer-events:none}
.chartbox.loading .chart{opacity:.5}
.chart-cap .up{color:#0E8A5F}.chart-cap .down{color:#C0392B}
.foot .contact{margin-top:10px}
.foot .fb{display:inline-flex;align-items:center;gap:5px;color:#1877F2;font-weight:600;text-decoration:none}
.foot .fb{vertical-align:middle}
.foot .fb svg{width:22px;height:22px}
.foot .links{display:inline-flex;align-items:center;gap:14px;flex-wrap:wrap;vertical-align:middle}
.foot .mail{display:inline-flex;align-items:center;gap:5px;color:inherit;font-weight:600;text-decoration:none}
.foot .mail:hover{text-decoration:underline}
.foot .mail svg{width:20px;height:20px}
.conv.js .conv-cur{display:none}
.conv-cell{position:relative}
.cur-btn{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;border:none;border-radius:10px;background:var(--paper);padding:9px 8px 9px 10px;font-family:"Space Grotesk",monospace;font-size:15px;font-weight:700;color:var(--ink);cursor:pointer}
.cur-btn:hover{background:var(--line)}
.cur-btn svg{width:14px;height:14px;opacity:.6}
.flag{width:20px;height:15px;border-radius:3px;object-fit:cover;box-shadow:0 0 0 1px rgba(11,21,48,.1);flex:0 0 auto;display:inline-block}
.cur-pop{position:absolute;z-index:40;top:calc(100% + 6px);right:0;width:min(320px,calc(100vw - 32px));background:var(--panel);border:1px solid var(--line);border-radius:14px;box-shadow:0 14px 40px rgba(11,21,48,.18);padding:8px}
.cur-q{width:100%;border:1px solid var(--line);border-radius:10px;padding:9px 11px;font:inherit;font-size:15px;background:var(--paper);color:var(--ink);margin-bottom:6px}
.cur-q:focus{outline:2px solid var(--euro);outline-offset:-1px}
.cur-list{max-height:280px;overflow:auto;overscroll-behavior:contain}
.cur-list button{display:flex;align-items:center;gap:10px;width:100%;border:none;background:none;padding:9px 8px;border-radius:8px;font:inherit;font-size:14.5px;color:var(--ink);cursor:pointer;text-align:left}
.cur-list button:hover,.cur-list button[aria-selected=true]{background:var(--paper)}
.cur-list b{font-family:"Space Grotesk",monospace;width:40px;flex:0 0 auto}
.cur-list span{color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`;

const BASE_CSS = `:root{--paper:#F1F4F7;--panel:#FFFFFF;--ink:#0B1530;--euro:#1B3A8F;--euro-2:#2E54B8;--gold:#B58A23;--muted:#5A6478;--line:rgba(11,21,48,.10);--radius:18px}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{font-family:"Noto Sans Georgian",system-ui,sans-serif;background:var(--paper);color:var(--ink);line-height:1.55;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
.num{font-family:"Space Grotesk",monospace;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.wrap{width:100%;max-width:720px;margin:0 auto;padding:0 20px}
a{color:inherit}
:focus-visible{outline:2.5px solid var(--euro);outline-offset:3px;border-radius:6px}
.top{border-bottom:1px solid var(--line);background:var(--paper)}
.top-in{display:flex;align-items:center;justify-content:space-between;height:60px}
.brand{display:flex;align-items:center;gap:9px;font-weight:700;font-size:19px;letter-spacing:-.02em;text-decoration:none}
.brand .mark{width:30px;height:30px;border-radius:8px;background:var(--euro);color:var(--gold);display:grid;place-items:center;font-family:Georgia,serif;font-size:19px;font-weight:700}
.brand .dot{color:var(--euro)}
.back{font-size:14px;color:var(--muted);text-decoration:none}
.back:hover{color:var(--ink)}
main{padding:42px 0 10px}
h1{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:clamp(23px,5.2vw,33px);font-weight:700;letter-spacing:-.01em;margin-bottom:8px}
.sub{color:var(--muted);font-size:15px;margin-bottom:26px}
.result{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:26px 24px;box-shadow:0 1px 2px rgba(11,21,48,.04)}
.result .big{font-size:clamp(40px,11vw,72px);font-weight:600;line-height:1;color:var(--ink);display:inline-block;min-width:3.5ch}
.result .cur{font-size:clamp(19px,5vw,28px);color:var(--euro);font-weight:500;margin-left:6px}
.result .meta{margin-top:14px;font-size:13.5px;color:var(--muted);display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.live{width:7px;height:7px;border-radius:50%;background:#0E8A5F;display:inline-block}
.pill{display:inline-flex;align-items:center;gap:6px;background:var(--paper);border:1px solid var(--line);border-radius:999px;padding:4px 11px;font-size:12.5px}
.rev{margin-top:16px;font-size:15px;color:#33405A}
.rev a{color:var(--euro);font-weight:600;text-decoration:none}
.rev a:hover{text-decoration:underline}
.prose{margin-top:28px}
.prose h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:20px;margin-bottom:10px;font-weight:700}
.prose p{color:#33405A;font-size:15.5px;margin-bottom:14px;max-width:64ch}
.prose .num{color:var(--ink);font-weight:600}
.related{margin-top:30px}
.related h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:18px;margin-bottom:12px;font-weight:700}
/* ისტორიული გრაფიკი — path-ს Worker ავსებს ედჯზე (data-chart), იხ. src/index.js */
.chartbox{margin-top:34px}
.chartbox h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:22px;margin-bottom:12px;font-weight:700}
.chart{display:block;width:100%;height:auto;background:var(--panel);border:1px solid var(--line);border-radius:var(--radius)}
.chart-area{fill:rgba(46,84,184,.10);stroke:none}
.chart-line{fill:none;stroke:var(--euro);stroke-width:2;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}
.chart-cap{margin-top:10px;font-size:13.5px;color:var(--muted)}
.chart-cap .num{color:var(--ink);font-weight:500}
.chips{display:flex;flex-wrap:wrap;gap:10px}
.chip{background:var(--panel);border:1px solid var(--line);border-radius:999px;padding:8px 14px;font-size:14px;text-decoration:none;font-weight:500;transition:border-color .15s,color .15s}
.chip:hover{border-color:var(--euro);color:var(--euro)}
.cta{display:inline-block;margin-top:24px;background:var(--euro);color:#fff;font-weight:600;font-size:15px;padding:11px 18px;border-radius:10px;text-decoration:none}
.cta:hover{background:var(--euro-2)}
.foot{border-top:1px solid var(--line);margin-top:36px;padding:24px 0 50px;color:var(--muted);font-size:13px}
.foot .disc{margin-top:10px;font-size:12px;color:#5A6478;max-width:60ch}
.foot .gh{display:inline-flex;align-items:center;gap:5px;color:var(--euro);font-weight:600;text-decoration:none;margin-top:10px}
.foot .gh:hover{color:var(--euro-2)}
.foot .gh svg{width:15px;height:15px}
.err{color:#C0392B;font-weight:500}
${UI_CSS}
@media(max-width:560px){main{padding:26px 0 10px}main .chartbox,main .block{margin-top:26px}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`;

// შრიფტები self-hosted (public/fonts/, OFL) — Google Fonts-ის render-blocking CSS-ისა და ორი
// დამატებითი კავშირის ნაცვლად. ფაილის სახელში Google-ის ვერსიაა (v48…) ⇒ Worker მათ immutable-ად
// ქეშავს. ქართული ფაილების preload მხოლოდ KA-ზე: build-i18n სხვა ენებზე data-ka-only-ს შლის.
const FONT_FACES = `@font-face{font-family:"Noto Sans Georgian";font-style:normal;font-weight:400 700;font-display:swap;src:url(/fonts/noto-sans-georgian-v48-georgian.woff2) format("woff2");unicode-range:U+10A0-10FF,U+1C90-1CBA,U+1CBD-1CBF,U+205A,U+2D00-2D2F,U+2E31}@font-face{font-family:"Noto Sans Georgian";font-style:normal;font-weight:400 700;font-display:swap;src:url(/fonts/noto-sans-georgian-v48-latin-ext.woff2) format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF}@font-face{font-family:"Noto Sans Georgian";font-style:normal;font-weight:400 700;font-display:swap;src:url(/fonts/noto-sans-georgian-v48-latin.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}@font-face{font-family:"Noto Serif Georgian";font-style:normal;font-weight:600 700;font-display:swap;src:url(/fonts/noto-serif-georgian-v29-georgian.woff2) format("woff2");unicode-range:U+10A0-10FF,U+1C90-1CBA,U+1CBD-1CBF,U+205A,U+2D00-2D2F,U+2E31}@font-face{font-family:"Noto Serif Georgian";font-style:normal;font-weight:600 700;font-display:swap;src:url(/fonts/noto-serif-georgian-v29-latin-ext.woff2) format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF}@font-face{font-family:"Noto Serif Georgian";font-style:normal;font-weight:600 700;font-display:swap;src:url(/fonts/noto-serif-georgian-v29-latin.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}@font-face{font-family:"Space Grotesk";font-style:normal;font-weight:400 700;font-display:swap;src:url(/fonts/space-grotesk-v22-latin.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}`;

const FONT_LINKS = `<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/space-grotesk-v22-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/noto-serif-georgian-v29-georgian.woff2" as="font" type="font/woff2" crossorigin data-ka-only>
<link rel="preload" href="/fonts/noto-sans-georgian-v48-georgian.woff2" as="font" type="font/woff2" crossorigin data-ka-only>
<style id="fonts">${FONT_FACES}</style>`;

// Google Analytics (gtag.js) — ყველა გვერდის <head>-ში.
const GA_TAG = `<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-JV4KXX3MYF"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());

  gtag('config', 'G-JV4KXX3MYF');
</script>`;

// ღია კოდის (open source) ბმული — ფუტერში ყველა გვერდზე.
const GITHUB_LINK = `<a class="gh" href="https://github.com/Cib-o/evro-ge" target="_blank" rel="noopener" aria-label="საიტის ღია კოდი GitHub-ზე"><svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg> ღია კოდი</a>`;

// client-side helpers — ავსებს [data-ssr]-ს /api/rates-დან (Worker-ის edge SSR-ის სარკე).
const SSR_HELPERS_JS = `
  function fmt(n,d){d=(d==null?4:d);return n.toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d});}
  function evalSSR(spec,map){var x=/^(?:(\\d+(?:\\.\\d+)?)([*\\/]))?([A-Z]{3})(?:\\/([A-Z]{3}))?$/.exec(spec);if(!x)return null;var r=map[x[3]];if(r==null||!isFinite(r))return null;if(x[4]){var d=map[x[4]];if(d==null||!isFinite(d)||d===0)return null;r=r/d;}if(!x[1])return r;var a=parseFloat(x[1]);return x[2]==="*"?a*r:a/r;}
  function fillSSR(map){var ns=document.querySelectorAll("[data-ssr]");for(var i=0;i<ns.length;i++){var el=ns[i],spec=el.getAttribute("data-ssr");if(spec==="date")continue;var dp=parseInt(el.getAttribute("data-dp")||"4",10);var v=evalSSR(spec,map);if(v==null)continue;var s=fmt(v,dp);if(el.tagName==="INPUT")el.value=s;else el.textContent=s;}}
  function nbgMap(data,codes){var day=Array.isArray(data)?data[0]:data;if(!day||!day.currencies)return null;var m={};day.currencies.forEach(function(c){m[c.code]=c;});var map={},ok=false;codes.forEach(function(c){if(m[c]&&m[c].rate){map[c]=m[c].rate/m[c].quantity;ok=true;}});if(!ok)return null;var an=m[codes[0]];return{map:map,date:((an&&an.validFromDate)||day.date||"").slice(0,10),src:"ეროვნული ბანკი"};}
  function erMap(d,codes){var r=d.rates||d.conversion_rates;if(!r||!r.GEL)return null;var map={},ok=false;codes.forEach(function(c){if(c==="EUR"){map[c]=r.GEL;ok=true;}else if(r[c]){map[c]=r.GEL/r[c];ok=true;}});if(!ok)return null;return{map:map,date:d.time_last_update_utc?new Date(d.time_last_update_utc).toISOString().slice(0,10):"",src:"საბაზრო კურსი"};}`;

const SOURCES_JS = `[{url:"/api/rates",p:"nbg"},{url:"https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/ka/json",p:"nbg"},{url:"https://open.er-api.com/v6/latest/EUR",p:"er"}]`;

// ── amount გვერდის შაბლონი ────────────────────────────────────────────────────
function buildAmountPage(a, curKey, toGel) {
  const c = CUR[curKey];
  const slug = toGel ? `${a}-${c.slug}-lari` : `${a}-lari-${c.slug}`;
  const canonical = `${SITE}/${slug}/`;

  const h1 = toGel
    ? `${a} ${c.nom} რამდენი ლარია — ${a} ${c.code} to GEL`
    : `${a} ლარი რამდენი ${c.a} — ${a} GEL to ${c.code}`;
  const sub = toGel
    ? `${a} ${c.gen} ღირებულება ლარში დღევანდელი ოფიციალური კურსით`
    : `${a} ლარის ღირებულება ${c.loc} დღევანდელი ოფიციალური კურსით`;
  const title = toGel
    ? `${a} ${c.nom} რამდენი ლარია დღეს | evro.ge`
    : `${a} ლარი რამდენი ${c.a} დღეს | evro.ge`;
  const desc = toGel
    ? `${a} ${c.nom} (${c.code}) რამდენი ლარია (GEL) დღეს? ნახე ${a} ${c.gen} ღირებულება ლარში ეროვნული ბანკის ოფიციალური კურსით — ცოცხალი, ყოველდღიურად განახლებადი გადათვლა.`
    : `${a} ლარი (GEL) რამდენი ${c.a} (${c.code}) დღეს? ნახე ${a} ლარის ღირებულება ${c.loc} ეროვნული ბანკის ოფიციალური კურსით — ცოცხალი, ყოველდღიურად განახლებადი გადათვლა.`;
  const keywords = toGel
    ? `${a} ${c.nom} ლარი, ${a} ${c.latin} lari, ${a} ${c.code} GEL, ${a} ${c.nom} რამდენი ლარია`
    : `${a} ლარი ${c.nom}, ${a} lari ${c.latin}, ${a} GEL ${c.code}, ${a} ლარი რამდენი ${c.a}`;

  const resultCur = toGel ? "₾ ლარი" : `${c.sym} ${c.nom}`;
  const resultExpr = toGel ? `${a}*${c.code}` : `${a}/${c.code}`;
  const revExpr = toGel ? `${a}/${c.code}` : `${a}*${c.code}`;

  const ra = nearestIn(amountsFor(c, !toGel), a);
  const revSlug = toGel ? `${ra}-lari-${c.slug}` : `${ra}-${c.slug}-lari`;
  const revLabel = toGel ? `${ra} ლარი ${c.loc}` : `${ra} ${c.nom} ლარში`;
  const revStatic = toGel
    ? `ან: ${a} ლარი = <span class="num" data-ssr="${revExpr}" data-dp="2">—</span> ${c.nom} · <a href="/${revSlug}/">${revLabel} →</a>`
    : `ან: ${a} ${c.nom} = <span class="num" data-ssr="${revExpr}" data-dp="2">—</span> ლარი · <a href="/${revSlug}/">${revLabel} →</a>`;

  const rel = relatedAmounts(a, amountsFor(c, toGel))
    .map((x) => {
      const rslug = toGel ? `${x}-${c.slug}-lari` : `${x}-lari-${c.slug}`;
      const label = toGel ? `${x} ${c.nom}` : `${x} ლარი`;
      return `<a class="chip" href="/${rslug}/">${label}</a>`;
    })
    .join("");

  // ჯვარედინი ბმული მომდევნო ვალუტის კლასტერზე (link-equity კლასტერებს შორის).
  // თანხა უახლოესზე ჯდება, რადგან სიები ვალუტების მიხედვით განსხვავდება
  // (100000 რუბლს ევროში ანალოგი არ აქვს).
  const oc = CUR[ORDER[(ORDER.indexOf(curKey) + 1) % ORDER.length]];
  const ox = nearestIn(amountsFor(oc, toGel), a);
  const crossSlug = toGel ? `${ox}-${oc.slug}-lari` : `${ox}-lari-${oc.slug}`;
  const crossLabel = toGel ? `${ox} ${oc.nom} ლარში` : `${ox} ლარი ${oc.loc}`;
  const crossChip = `<a class="chip" href="/${crossSlug}/">${crossLabel}</a>`;

  const proseH2 = toGel ? `${a} ${c.nom} ლარში დღეს` : `${a} ლარი ${c.loc} დღეს`;

  const breadcrumb = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "მთავარი", item: `${SITE}/` },
      { "@type": "ListItem", position: 2, name: h1, item: canonical },
    ],
  });

  return `<!DOCTYPE html>
<html lang="ka">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${GA_TAG}
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="keywords" content="${esc(keywords)}">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="evro.ge">
<meta property="og:locale" content="ka_GE">
<meta property="og:title" content="${esc(h1)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}/og.svg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(h1)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${SITE}/og.svg">
${FONT_LINKS}
<script type="application/ld+json">${breadcrumb}</script>
<style>
${BASE_CSS}
</style>
</head>
<body>
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="/"><span class="mark">€</span>evro<span class="dot">.ge</span></a>
    <a class="back" href="/">← მთავარი</a>
  </div>
</header>

<main>
  <div class="wrap">
    <h1>${h1}</h1>
    <p class="sub">${sub}</p>

    <div class="result">
      <div><span class="big num" id="result" data-ssr="${resultExpr}" data-dp="2">—</span><span class="cur">${resultCur}</span></div>
      <div class="meta">
        <span>1 ${c.nom} = <span class="num" data-ssr="${c.code}" data-dp="4">—</span> ₾</span>
        <span class="pill"><span class="live"></span> <span id="date" data-ssr="date">იტვირთება…</span></span>
      </div>
      <div class="rev">${revStatic}</div>
    </div>

    <div class="prose">
      <h2>${proseH2}</h2>
      <p>${workedExample(a, c, toGel)}</p>
      <p>${paragraph(a, c, toGel)}</p>
    </div>

    <div class="related">
      <h2>სხვა თანხები</h2>
      <div class="chips">${rel}<a class="chip" href="/${revSlug}/">${revLabel}</a>${crossChip}</div>
    </div>

    <a class="cta" href="${c.landing}">${c.gen} კურსი და კონვერტერი →</a>
  </div>
</main>

<footer class="foot">
  <div class="wrap">
    <div>© <span id="yr">${TODAY.slice(0, 4)}</span> evro.ge — ევრო ლარის კურსი</div>
    <p class="disc">კურსები ინფორმაციული დანიშნულებისაა და ეყრდნობა საქართველოს ეროვნული ბანკის ოფიციალურ მონაცემებს. ბანკის ან გადამცვლელის რეალური კურსი შესაძლოა განსხვავდებოდეს.</p>
    <div class="contact">კონტაქტი, რეკლამა და თანამშრომლობა: ${CONTACT_LINKS}</div>
    <div>${GITHUB_LINK}</div>
  </div>
</footer>

<script>
(function(){
  "use strict";
  var CODE="${c.code}";
  var SOURCES=${SOURCES_JS};
  var dateEl=document.getElementById("date");
  var y=document.getElementById("yr"); if(y) y.textContent=new Date().getFullYear();
${SSR_HELPERS_JS}
  function paint(o){ fillSSR(o.map); if(dateEl) dateEl.textContent=o.date?("კურსი "+o.date+" · "+o.src):o.src; }
  function fail(){ var r=document.getElementById("result"); if(r) r.innerHTML='<span class="err">ვერ ჩაიტვირთა</span>'; if(dateEl) dateEl.textContent=""; }
  (function go(i){
    if(i>=SOURCES.length){fail();return;}
    var s=SOURCES[i];
    fetch(s.url,{cache:"no-store"})
      .then(function(r){if(!r.ok)throw 0;return r.json();})
      .then(function(d){var o=s.p==="nbg"?nbgMap(d,[CODE]):erMap(d,[CODE]);if(o&&o.map[CODE]!=null)paint(o);else throw 0;})
      .catch(function(){go(i+1);});
  })(0);
})();
</script>
<script src="/conv.js?v=3" defer></script>
<script src="/chart.js?v=3" defer></script>
</body>
</html>
`;
}

// ── დოლარის სადესანტო გვერდი /dolari-lari/ ────────────────────────────────────
function buildDollarLanding() {
  const canonical = `${SITE}/dolari-lari/`;
  const title = `დოლარის კურსი დღეს — USD/GEL ოფიციალური კურსი | evro.ge`;
  const ogTitle = `დოლარის კურსი დღეს — USD/GEL ოფიციალური კურსი`;
  const desc = `დოლარის კურსი ლარში დღეს — 1 დოლარი რამდენი ლარია ეროვნული ბანკის ოფიციალური კურსით. გადათვალე დოლარი ლარში ცოცხალი კონვერტერით (dolaris kursi).`;
  const keywords = `დოლარის კურსი, დოლარი ლარი, რა ღირს დოლარი, dolaris kursi, dolari lari, dollar lari, USD GEL`;
  const h1 = `დოლარის კურსი დღეს — დოლარი ლარი`;

  const faq = [
    { q: `რა ღირს 1 დოლარი დღეს?`, a: `1 დოლარის დღევანდელი ოფიციალური კურსი ლარში ნაჩვენებია გვერდის თავში, საქართველოს ეროვნული ბანკის მონაცემებით. კურსი ავტომატურად ახლდება, ამიტომ ყოველთვის უახლეს მაჩვენებელს ხედავ.`, aHtml: `1 დოლარის დღევანდელი ოფიციალური კურსი ლარში ნაჩვენებია გვერდის თავში, საქართველოს ეროვნული ბანკის მონაცემებით. კურსი ავტომატურად ახლდება, ამიტომ ყოველთვის უახლეს მაჩვენებელს ხედავ.` },
    { q: `100 დოლარი რამდენი ლარია?`, a: `100 დოლარის ღირებულება ლარში გამოითვლება დღევანდელ კურსზე გამრავლებით. ზუსტი თანხის სანახავად გამოიყენე კონვერტერი ან გახსენი გვერდი „100 დოლარი ლარში“.`, aHtml: `100 დოლარის ღირებულება ლარში გამოითვლება დღევანდელ კურსზე გამრავლებით. ზუსტი თანხის სანახავად გამოიყენე კონვერტერი ან გახსენი გვერდი <a href="/100-dolari-lari/">„100 დოლარი ლარში“</a>.` },
    { q: `სად ვნახო დოლარის ოფიციალური კურსი?`, a: `დოლარის ოფიციალურ კურსს ადგენს საქართველოს ეროვნული ბანკი (nbg.gov.ge) ყოველ სამუშაო დღეს. evro.ge სწორედ ამ მონაცემებს იყენებს და გიჩვენებს ცოცხალ კურსს.`, aHtml: `დოლარის ოფიციალურ კურსს ადგენს საქართველოს ეროვნული ბანკი (nbg.gov.ge) ყოველ სამუშაო დღეს. evro.ge სწორედ ამ მონაცემებს იყენებს და გიჩვენებს ცოცხალ კურსს.` },
  ];

  const faqLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: "ka",
    mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  });
  const graphLd = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "მთავარი", item: `${SITE}/` },
          { "@type": "ListItem", position: 2, name: "დოლარის კურსი", item: canonical },
        ],
      },
      { "@type": "Organization", name: "evro.ge", url: SITE, logo: `${SITE}/og.svg` },
    ],
  });

  const popular = [50, 100, 200, 500, 1000]
    .map((x) => `<a class="chip" href="/${x}-dolari-lari/">${x} დოლარი ლარში</a>`)
    .join("");

  const faqHtml = faq
    .map((f) => `        <details>\n          <summary>${f.q}</summary>\n          <div class="ans">${f.aHtml}</div>\n        </details>`)
    .join("\n");

  return `<!DOCTYPE html>
<html lang="ka">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${GA_TAG}
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="keywords" content="${esc(keywords)}">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="evro.ge">
<meta property="og:locale" content="ka_GE">
<meta property="og:title" content="${esc(ogTitle)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}/og.svg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(ogTitle)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${SITE}/og.svg">
${FONT_LINKS}
<script type="application/ld+json">${graphLd}</script>
<script type="application/ld+json">${faqLd}</script>
<style>
${BASE_CSS}
.hero-rate{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:26px 24px;box-shadow:0 1px 2px rgba(11,21,48,.04)}
.hero-rate .eyebrow{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:16px;color:var(--muted);font-weight:600;margin-bottom:8px}
.hero-rate .big{font-size:clamp(46px,13vw,86px);font-weight:600;line-height:.95;display:inline-block;min-width:4ch}
.hero-rate .cur{font-size:clamp(20px,5vw,30px);color:var(--euro);font-weight:500;margin-left:6px}
.hero-rate .meta{margin-top:14px;font-size:13.5px;color:var(--muted);display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.strip{margin-top:18px;border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:16px 0;display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.strip-item{text-align:center;text-decoration:none}
.strip-item .pair{font-size:12px;color:var(--muted);font-weight:600;margin-bottom:3px}
.strip-item .val{font-size:18px;font-weight:600}
a.strip-item:hover .pair{color:var(--euro)}
@media(max-width:480px){.strip{grid-template-columns:repeat(2,1fr);gap:16px 8px}}
.faq{display:grid;gap:12px;margin-top:14px}
.faq details{background:var(--panel);border:1px solid var(--line);border-radius:14px}
.faq summary{cursor:pointer;list-style:none;padding:15px 18px;font-weight:600;font-size:16px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";color:var(--euro);font-size:22px;font-weight:600;line-height:1}
.faq details[open] summary::after{content:"−"}
.faq .ans{padding:0 18px 16px;color:#33405A;font-size:15px}
.faq .ans a{color:var(--euro);font-weight:600;text-decoration:none}
.faq .ans a:hover{text-decoration:underline}
.block{margin-top:34px}
.block h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:22px;margin-bottom:12px;font-weight:700}
.prose h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:22px;margin:30px 0 10px;font-weight:700}
.prose a{color:var(--euro);font-weight:600;text-decoration:none}
</style>
</head>
<body>
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="/"><span class="mark">€</span>evro<span class="dot">.ge</span></a>
    <a class="back" href="/">← ევროს კურსი</a>
  </div>
</header>

<main>
  <div class="wrap">
    <h1>${h1}</h1>
    <p class="sub">ამერიკული დოლარის (USD) ოფიციალური კურსი ლარში დღეს, საქართველოს ეროვნული ბანკის მონაცემებით.</p>

    <div class="hero-rate">
      <div class="eyebrow">1 დოლარი დღეს უდრის</div>
      <div><span class="big num" id="heroRate" data-ssr="USD" data-dp="4">—.————</span><span class="cur">₾ ლარს</span></div>
      <div class="meta">
        <span class="pill"><span class="live"></span> <span id="date" data-ssr="date">იტვირთება…</span></span>
        <span>წყარო: <span id="source">ეროვნული ბანკი</span></span>
      </div>
    </div>

    <div class="strip">
      <div class="strip-item"><div class="pair">EUR / GEL</div><div class="val num" data-ssr="EUR" data-dp="4">—</div></div>
      <div class="strip-item"><div class="pair">GBP / GEL</div><div class="val num" data-ssr="GBP" data-dp="4">—</div></div>
      <div class="strip-item"><div class="pair">TRY / GEL</div><div class="val num" data-ssr="TRY" data-dp="4">—</div></div>
      <div class="strip-item"><div class="pair">RUB / GEL</div><div class="val num" data-ssr="RUB" data-dp="4">—</div></div>
    </div>

${convBlock("USD")}

${chartBlock("დოლარის", "USD")}
    <div class="block">
      <h2>პოპულარული თანხები</h2>
      <div class="chips">${popular}<a class="chip" href="/">ევროს კურსი →</a><a class="chip" href="/valutis-kursi/">ვალუტის კურსი →</a><a class="chip" href="/kursi-tarighze/">კურსი თარიღის მიხედვით</a></div>
    </div>

    <div class="prose">
      <h2>დოლარის კურსი ლარში დღეს</h2>
      <p>ამ გვერდზე ნახავ ამერიკული დოლარის (USD) დღევანდელ ოფიციალურ კურსს ლარში (GEL) — ანუ რა ღირს 1 დოლარი დღეს. მონაცემები საქართველოს ეროვნული ბანკიდან მოდის და ავტომატურად ახლდება, ამიტომ დოლარის კურსი (dolaris kursi) ყოველთვის უახლესია. ზემოთ მოცემული კონვერტერით ნებისმიერ თანხას გადათვლი — ჩაწერ დოლარს და მაშინვე დაინახავ, რამდენი ლარია, ან პირიქით.</p>
      <h2>როგორ დგინდება დოლარის ოფიციალური კურსი</h2>
      <p>ეროვნული ბანკი დოლარის ოფიციალურ (ინდიკატიურ) კურსს ყოველ სამუშაო დღეს ადგენს ბანკთაშორის ვაჭრობაზე დაყრდნობით, და ის მეორე დღეს ამოქმედდება. ეს არ არის ფასი, რომლითაც პირდაპირ ყიდულობ ან ყიდი დოლარს — კომერციული ბანკები და გადამცვლელი პუნქტები საკუთარ ყიდვა-გაყიდვის კურსს აწესებენ, რომელიც ოფიციალურს ოდნავ სცდება.</p>
      <h2>1 დოლარი რამდენი ლარია და სად გადავცვალო</h2>
      <p>თუ გაინტერესებს, 1 დოლარი რამდენი ლარია ან 100 დოლარი რამდენ ლარად დაჯდება, ჯერ ნახე ზემოთ ნაჩვენები ოფიციალური კურსი, შემდეგ კი — სანამ რეალურად გადაცვლი — შეადარე რამდენიმე ბანკისა და გადამცვლელის კურსი. სხვაობა მცირე ჩანს, მაგრამ დიდ თანხაზე შესამჩნევია. ხშირად ძებნად კონკრეტულ თანხებს ცალკე გვერდები აქვს, მაგალითად <a href="/100-dolari-lari/">100 დოლარი ლარში</a> ან <a href="/500-dolari-lari/">500 დოლარი ლარში</a>.</p>
      <h2>რა მოქმედებს დოლარის კურსზე</h2>
      <p>დოლარი/ლარის კურსი იცვლება როგორც გლობალური ფაქტორებით (აშშ დოლარის სიძლიერე მსოფლიო ბაზარზე, ნავთობის ფასი), ისე ადგილობრივი მიზეზებით — ტურიზმის სეზონი, ფულადი გზავნილები, ექსპორტ-იმპორტის ბალანსი და ეროვნული ბანკის ინტერვენციები. სწორედ ამიტომ ღირს კურსზე თვალყურის დევნება, თუ რეგულარულად გადარიცხავ ან იღებ დოლარს.</p>
      <p>თუ ევროს კურსიც გაინტერესებს, ნახე <a href="/">ევრო ლარის კურსი მთავარ გვერდზე</a>.</p>
    </div>

    <div class="block">
      <h2>ხშირად დასმული კითხვები</h2>
      <div class="faq">
${faqHtml}
      </div>
    </div>
  </div>
</main>

<footer class="foot">
  <div class="wrap">
    <div>© <span id="yr">${TODAY.slice(0, 4)}</span> evro.ge — ვალუტის კურსი</div>
    <p class="disc">კურსები ინფორმაციული დანიშნულებისაა და ეყრდნობა საქართველოს ეროვნული ბანკის ოფიციალურ მონაცემებს. ბანკის ან გადამცვლელის რეალური კურსი შესაძლოა განსხვავდებოდეს.</p>
    <div class="contact">კონტაქტი, რეკლამა და თანამშრომლობა: ${CONTACT_LINKS}</div>
    <div>${GITHUB_LINK}</div>
  </div>
</footer>

<script>
(function(){
  "use strict";
  var CODES=["USD","EUR","GBP","TRY","RUB"];
  var SOURCES=${SOURCES_JS};
  var rate=null;
  var dateEl=document.getElementById("date"), sourceEl=document.getElementById("source");
  var y=document.getElementById("yr"); if(y) y.textContent=new Date().getFullYear();
${SSR_HELPERS_JS}
  function parseNum(s){return parseFloat(String(s).replace(/[^\\d.,-]/g,"").replace(",","."));}
  function paint(o){ rate=o.map.USD; fillSSR(o.map); if(dateEl) dateEl.textContent=o.date?("კურსი "+o.date):"განახლდა"; if(sourceEl) sourceEl.textContent=o.src; }
  function fail(){ var h=document.getElementById("heroRate"); if(h){h.textContent="ვერ ჩაიტვირთა";h.style.fontSize="clamp(28px,7vw,44px)";} if(dateEl) dateEl.textContent=""; }
  (function go(i){
    if(i>=SOURCES.length){fail();return;}
    var s=SOURCES[i];
    fetch(s.url,{cache:"no-store"})
      .then(function(r){if(!r.ok)throw 0;return r.json();})
      .then(function(d){var o=s.p==="nbg"?nbgMap(d,CODES):erMap(d,CODES);if(o&&o.map.USD!=null)paint(o);else throw 0;})
      .catch(function(){go(i+1);});
  })(0);
})();
</script>
<script src="/conv.js?v=3" defer></script>
<script src="/chart.js?v=3" defer></script>
</body>
</html>
`;
}

// ── ცალკეული ვალუტის სადესანტო გვერდები (GBP/TRY/RUB) ────────────────────────
// "ფუნტის კურსი", "ლირის კურსი", "რუბლის კურსი" — ე.წ. "მსგავსი სიტყვები".
const LANDINGS = [
  {
    code: "GBP", slug: "funtis-kursi", full: "ბრიტანული ფუნტი",
    nom: "ფუნტი", gen: "ფუნტის", loc: "ფუნტში", a: "ფუნტია", latin: "funtis kursi",
    title: "ფუნტის კურსი დღეს — GBP/GEL ოფიციალური კურსი | evro.ge",
    og: "ფუნტის კურსი დღეს — GBP/GEL ოფიციალური კურსი",
    h1: "ფუნტის კურსი დღეს — ფუნტი ლარი",
    keywords: "ფუნტის კურსი, ფუნტი ლარი, funtis kursi, ბრიტანული ფუნტი, GBP GEL",
    context: "ფუნტი დიდი ბრიტანეთის ვალუტაა და მისი კურსი გლობალურ ბაზარზე იცვლება. ეროვნული ბანკი ადგენს ოფიციალურ კურსს, ბანკებსა და გადამცვლელ პუნქტებში კი ყიდვა-გაყიდვის კურსი ოდნავ განსხვავდება — ამიტომ სანამ ფუნტს გადაცვლი, შეადარე პირობები.",
  },
  {
    code: "TRY", slug: "liris-kursi", full: "თურქული ლირა", inv: 2,
    nom: "ლირა", gen: "ლირის", loc: "ლირაში", a: "ლირაა", latin: "liris kursi",
    title: "ლირის კურსი დღეს — TRY/GEL ოფიციალური კურსი | evro.ge",
    og: "ლირის კურსი დღეს — TRY/GEL ოფიციალური კურსი",
    h1: "ლირის კურსი დღეს — თურქული ლირა ლარი",
    keywords: "ლირის კურსი, თურქული ლირა, liris kursi, ლირა ლარი, TRY GEL",
    context: "საქართველოსა და თურქეთს შორის ვაჭრობისა და მოგზაურობის გამო ლირის კურსი ბევრს აინტერესებს. ეროვნული ბანკი ლირის ოფიციალურ კურსს ყოველ სამუშაო დღეს ადგენს, კომერციული კურსი გადამცვლელებში კი ოდნავ განსხვავდება.",
  },
  {
    code: "RUB", slug: "rublis-kursi", full: "რუსული რუბლი", inv: 2,
    // Yandex-ში ეს გვერდი საიტის ჩვენებების 43%-ია (/ru/): ის, რასაც საძიებოს კონვერტერი ვერ იძლევა —
    // NBG-ის 100-რუბლიანი კოტირება და სად/როგორ გადაცვალო.
    exchange: `      <h2>სად გადავცვალო რუბლი საქართველოში</h2>
      <p>ეროვნული ბანკი რუბლის კურსს 100 რუბლზე აქვეყნებს: 100 რუბლი = <span class="num" data-ssr="100*RUB" data-dp="2">—</span> ლარი. ამიტომ nbg.gov.ge-ზე ნაჩვენები რიცხვი 100 რუბლის ფასია და არა ერთის.</p>
      <p>ნაღდ რუბლს ყიდულობენ გადამცვლელი პუნქტები (თბილისსა და ბათუმში ბევრია) და ბანკების ნაწილი. მათი ყიდვის კურსი ოფიციალურზე დაბალია, გაყიდვის კი — მაღალი, თანაც ადგილიდან ადგილამდე შესამჩნევად იცვლება, ამიტომ ჯობია ორი-სამი ადგილი შეადარო.</p>
      <p>აეროპორტსა და ტურისტულ ადგილებში კურსი, როგორც წესი, ნაკლებად ხელსაყრელია. გადაცვლამდე იკითხე ყიდვის კურსი — რომლითაც პუნქტი შენგან რუბლს ყიდულობს — და შეადარე ზემოთ კონვერტერში ოფიციალურ კურსს.</p>`,
    nom: "რუბლი", gen: "რუბლის", loc: "რუბლში", a: "რუბლია", latin: "rublis kursi",
    title: "რუბლის კურსი დღეს — RUB/GEL ოფიციალური კურსი | evro.ge",
    og: "რუბლის კურსი დღეს — RUB/GEL ოფიციალური კურსი",
    h1: "რუბლის კურსი დღეს — რუსული რუბლი ლარი",
    keywords: "რუბლის კურსი, რუსული რუბლი, rublis kursi, რუბლი ლარი, RUB GEL",
    context: "რუბლის კურსი ხშირად აქტუალურია ფულადი გზავნილების დროს. ეროვნული ბანკი რუბლის ოფიციალურ კურსს ყოველ სამუშაო დღეს ადგენს, ბანკებსა და გადამცვლელ პუნქტებში კი კურსი ოდნავ განსხვავდება.",
  },
];

function buildCurrencyLanding(cfg) {
  const canonical = `${SITE}/${cfg.slug}/`;
  const desc = `${cfg.gen} კურსი ლარში დღეს — 1 ${cfg.nom} რამდენი ლარია ეროვნული ბანკის ოფიციალური კურსით. გადათვალე ${cfg.full} ლარში (${cfg.latin}).`;

  const faq = [
    { q: `რა ღირს 1 ${cfg.nom} დღეს?`, a: `1 ${cfg.gen} დღევანდელი ოფიციალური კურსი ლარში ნაჩვენებია გვერდის თავში, საქართველოს ეროვნული ბანკის მონაცემებით. კურსი ავტომატურად ახლდება.` },
    { q: `100 ${cfg.nom} რამდენი ლარია?`, a: `100 ${cfg.gen} ღირებულება ლარში გამოითვლება დღევანდელ კურსზე გამრავლებით. ზუსტი თანხის სანახავად გამოიყენე ზემოთ მოცემული კონვერტერი.` },
    { q: `სად ვნახო ${cfg.gen} ოფიციალური კურსი?`, a: `${cfg.gen} ოფიციალურ კურსს ადგენს საქართველოს ეროვნული ბანკი (nbg.gov.ge) ყოველ სამუშაო დღეს. evro.ge სწორედ ამ მონაცემებს გიჩვენებს ცოცხლად.` },
  ];
  if (cfg.inv) faq.push({
    q: `რამდენი ${cfg.a} 1 ლარი?`,
    a: `1 ლარის ღირებულება ${cfg.loc} ნაჩვენებია გვერდის თავში, კურსის ქვეშ — ის ეროვნული ბანკის ოფიციალური კურსით ითვლება და ყოველდღე ახლდება. ნებისმიერი თანხისთვის ჩაწერე ლარი კონვერტერის მარჯვენა ველში.`,
  });
  const faqLd = JSON.stringify({
    "@context": "https://schema.org", "@type": "FAQPage", inLanguage: "ka",
    mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  });
  const graphLd = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "მთავარი", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: cfg.h1, item: canonical },
      ] },
      { "@type": "Organization", name: "evro.ge", url: SITE, logo: `${SITE}/og.svg` },
    ],
  });
  const faqHtml = faq.map((f) => `        <details>\n          <summary>${f.q}</summary>\n          <div class="ans">${f.a}</div>\n        </details>`).join("\n");

  // თუ ამ ვალუტას amount-კლასტერი აქვს, სადესანტო გვერდიდან მასზე ვლინკავთ —
  // ეს landing ყველაზე ძლიერი გვერდია, ანუ crawl-equity-საც და ტრაფიკსაც გადასცემს.
  const ac = CUR[cfg.code];
  const popularBlock = ac
    ? `\n    <div class="block">
      <h2>პოპულარული თანხები</h2>
      <div class="chips">${ac.amounts
        .filter((x) => x >= 100)
        .slice(0, 6)
        .map((x) => `<a class="chip" href="/${x}-${ac.slug}-lari/">${x} ${ac.nom} ლარში</a>`)
        .join("")}<a class="chip" href="/100-lari-${ac.slug}/">100 ლარი ${ac.loc}</a></div>
    </div>\n`
    : "";

  return `<!DOCTYPE html>
<html lang="ka">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${GA_TAG}
<title>${esc(cfg.title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="keywords" content="${esc(cfg.keywords)}">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="evro.ge">
<meta property="og:locale" content="ka_GE">
<meta property="og:title" content="${esc(cfg.og)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}/og.svg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(cfg.og)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${SITE}/og.svg">
${FONT_LINKS}
<script type="application/ld+json">${graphLd}</script>
<script type="application/ld+json">${faqLd}</script>
<style>
${BASE_CSS}
.hero-rate{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:26px 24px;box-shadow:0 1px 2px rgba(11,21,48,.04)}
.hero-rate .eyebrow{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:16px;color:var(--muted);font-weight:600;margin-bottom:8px}
.hero-rate .big{font-size:clamp(46px,13vw,86px);font-weight:600;line-height:.95;display:inline-block;min-width:4ch}
.hero-rate .cur{font-size:clamp(20px,5vw,30px);color:var(--euro);font-weight:500;margin-left:6px}
.hero-rate .inv{margin-top:12px;font-size:16px;font-weight:600;color:#33405A}
.hero-rate .inv .num{color:var(--ink)}
.hero-rate .meta{margin-top:14px;font-size:13.5px;color:var(--muted);display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.faq{display:grid;gap:12px;margin-top:14px}
.faq details{background:var(--panel);border:1px solid var(--line);border-radius:14px}
.faq summary{cursor:pointer;list-style:none;padding:15px 18px;font-weight:600;font-size:16px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";color:var(--euro);font-size:22px;font-weight:600;line-height:1}
.faq details[open] summary::after{content:"−"}
.faq .ans{padding:0 18px 16px;color:#33405A;font-size:15px}
.block{margin-top:34px}
.block h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:22px;margin-bottom:12px;font-weight:700}
.prose h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:22px;margin:30px 0 10px;font-weight:700}
.prose a{color:var(--euro);font-weight:600;text-decoration:none}
.chips{display:flex;flex-wrap:wrap;gap:10px}
.chip{background:var(--panel);border:1px solid var(--line);border-radius:999px;padding:8px 14px;font-size:14px;text-decoration:none;font-weight:500}
.chip:hover{border-color:var(--euro);color:var(--euro)}
</style>
</head>
<body>
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="/"><span class="mark">€</span>evro<span class="dot">.ge</span></a>
    <a class="back" href="/valutis-kursi/">← ვალუტის კურსი</a>
  </div>
</header>

<main>
  <div class="wrap">
    <h1>${cfg.h1}</h1>
    <p class="sub">${cfg.full} (${cfg.code}) ოფიციალური კურსი ლარში დღეს, საქართველოს ეროვნული ბანკის მონაცემებით.</p>

    <div class="hero-rate">
      <div class="eyebrow">1 ${cfg.nom} დღეს უდრის</div>
      <div><span class="big num" id="heroRate" data-ssr="${cfg.code}" data-dp="4">—.————</span><span class="cur">₾ ლარს</span></div>${cfg.inv ? `
      <div class="inv">1 ლარი = <span class="num" data-ssr="1/${cfg.code}" data-dp="${cfg.inv}">—</span> ${cfg.nom}</div>` : ""}
      <div class="meta">
        <span class="pill"><span class="live"></span> <span id="date" data-ssr="date">იტვირთება…</span></span>
        <span>წყარო: <span id="source">ეროვნული ბანკი</span></span>
      </div>
    </div>

${convBlock(cfg.code)}

${chartBlock(cfg.gen, cfg.code)}
${popularBlock}
    <div class="block">
      <h2>სხვა ვალუტა</h2>
      <div class="chips">
        <a class="chip" href="/valutis-kursi/">ვალუტის კურსი</a>
        <a class="chip" href="/">ევროს კურსი</a>
        <a class="chip" href="/dolari-lari/">დოლარის კურსი</a>
        <a class="chip" href="/kursi-tarighze/">კურსი თარიღის მიხედვით</a>
      </div>
    </div>

    <div class="prose">
      <h2>${cfg.gen} კურსი ლარში დღეს</h2>
      <p>ამ გვერდზე ნახავ ${cfg.gen} (${cfg.code}) დღევანდელ ოფიციალურ კურსს ლარში — ანუ რა ღირს 1 ${cfg.nom} დღეს. მონაცემები საქართველოს ეროვნული ბანკიდან მოდის და ავტომატურად ახლდება, ამიტომ ${cfg.gen} კურსი (${cfg.latin}) ყოველთვის უახლესია. კონვერტერით ნებისმიერ თანხას გადათვლი ლარში ან პირიქით.</p>
      <p>${cfg.context} იხილე ასევე <a href="/valutis-kursi/">ვალუტის კურსი</a> და <a href="/">ევროს კურსი</a>.</p>
    </div>
${cfg.exchange ? `
    <div class="prose">
${cfg.exchange}
    </div>
` : ""}
    <div class="block">
      <h2>ხშირად დასმული კითხვები</h2>
      <div class="faq">
${faqHtml}
      </div>
    </div>
  </div>
</main>

<footer class="foot">
  <div class="wrap">
    <div>© <span id="yr">${TODAY.slice(0, 4)}</span> evro.ge — ვალუტის კურსი</div>
    <p class="disc">კურსები ინფორმაციული დანიშნულებისაა და ეყრდნობა საქართველოს ეროვნული ბანკის ოფიციალურ მონაცემებს. ბანკის ან გადამცვლელის რეალური კურსი შესაძლოა განსხვავდებოდეს.</p>
    <div class="contact">კონტაქტი, რეკლამა და თანამშრომლობა: ${CONTACT_LINKS}</div>
    <div>${GITHUB_LINK}</div>
  </div>
</footer>

<script>
(function(){
  "use strict";
  var CODE="${cfg.code}";
  var SOURCES=${SOURCES_JS};
  var rate=null;
  var dateEl=document.getElementById("date"), sourceEl=document.getElementById("source");
${SSR_HELPERS_JS}
  function parseNum(s){return parseFloat(String(s).replace(/[^\\d.,-]/g,"").replace(",","."));}
  function paint(o){ rate=o.map[CODE]; fillSSR(o.map); if(dateEl) dateEl.textContent=o.date?("კურსი "+o.date):"განახლდა"; if(sourceEl) sourceEl.textContent=o.src; }
  function fail(){ var h=document.getElementById("heroRate"); if(h){h.textContent="ვერ ჩაიტვირთა";h.style.fontSize="clamp(28px,7vw,44px)";} if(dateEl) dateEl.textContent=""; }
  (function go(i){
    if(i>=SOURCES.length){fail();return;}
    var s=SOURCES[i];
    fetch(s.url,{cache:"no-store"})
      .then(function(r){if(!r.ok)throw 0;return r.json();})
      .then(function(d){var o=s.p==="nbg"?nbgMap(d,[CODE]):erMap(d,[CODE]);if(o&&o.map[CODE]!=null)paint(o);else throw 0;})
      .catch(function(){go(i+1);});
  })(0);
})();
</script>
<script src="/conv.js?v=3" defer></script>
<script src="/chart.js?v=3" defer></script>
</body>
</html>
`;
}

// ── ვალუტის კურსის hub /valutis-kursi/ ────────────────────────────────────────
// ── /kursi-tarighze/ — NBG-ის ოფიციალური კურსი ნებისმიერ თარიღზე (2015-დან) ─────────────
// მონაცემი public/data/rates/<CUR>-<YYYY>.json-იდან (client-ზე, ქეშირებადი); მხოლოდ ის 1–2
// დღე, რომელიც ჯერ არ ჩაწერილა (`fetched`-ის შემდეგ), მოდის /api/rates?date=-ით.
// ⚠️ სემანტიკა NBG-ისაა: v[i] = validFromDate-ის კურსი; დღე, როცა ახალი კურსი არ
// გამოქვეყნებულა (კვირა/ორშაბათი/უქმე), = ბოლო გამოქვეყნებული — ზუსტად ის, რასაც NBG-ის
// API აბრუნებს ?date=-ზე. ყველა ტექსტი HTML-შია (i18n pipeline თარგმნის), JS-ში ქართული არ წერია.
function buildDatePage() {
  const slug = "kursi-tarighze";
  const canonical = `${SITE}/${slug}/`;
  const h1 = "ეროვნული ბანკის კურსი თარიღის მიხედვით";
  const title = "ვალუტის კურსი თარიღის მიხედვით — ეროვნული ბანკის კურსი 2015-დან | evro.ge";
  const desc = "ეროვნული ბანკის ოფიციალური კურსი ნებისმიერ თარიღზე 2015 წლიდან — ევრო, დოლარი, ფუნტი, ლირა და რუბლი. აირჩიე დღე და გადათვალე თანხა ლარში.";
  const faq = [
    { q: "საიდან არის ეს კურსები?", a: "ყველა მაჩვენებელი საქართველოს ეროვნული ბანკის ოფიციალური კურსია (nbg.gov.ge), 2015 წლის 1 იანვრიდან დღემდე. ახალ კურსს ეროვნული ბანკი წინა დღის მეორე ნახევარში აქვეყნებს და ის მომდევნო დღიდან მოქმედებს." },
    { q: "რომელი კურსი მოქმედებს დასვენების დღეებში?", a: "ეროვნული ბანკი ახალ კურსს სამუშაო დღეებში აწესებს. დღეს, როცა ახალი კურსი არ გამოქვეყნებულა (მაგალითად, კვირას ან უქმე დღეს), ძალაშია ბოლო გამოქვეყნებული კურსი — ასეთ შემთხვევაში ხელსაწყო ამას ცალკე მიუთითებს." },
    { q: "რომელი კურსი გამოვიყენო დეკლარაციის ან ინვოისისთვის?", a: "უცხოურ ვალუტაში მიღებული თანხის ლარში გადასაანგარიშებლად, როგორც წესი, ეროვნული ბანკის ოფიციალური კურსი გამოიყენება იმ დღისთვის, როცა თანხა მიიღე. ზუსტი წესი შენს შემთხვევაზე გადაამოწმე ბუღალტერთან ან შემოსავლების სამსახურთან." },
    { q: "როგორ გავუზიარო შედეგი სხვას?", a: "თარიღი, ვალუტა და თანხა გვერდის მისამართში ინახება — დააკოპირე ბმული და ის ზუსტად იმავე შედეგს გახსნის." },
  ];
  const faqLd = JSON.stringify({
    "@context": "https://schema.org", "@type": "FAQPage", inLanguage: "ka",
    mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  });
  const graphLd = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "მთავარი", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: h1, item: canonical },
      ] },
      { "@type": "Organization", name: "evro.ge", url: SITE, logo: `${SITE}/og.svg` },
    ],
  });
  const faqHtml = faq.map((f) => `        <details>\n          <summary>${f.q}</summary>\n          <div class="ans">${f.a}</div>\n        </details>`).join("\n");
  // NBG-ის ერთეული: რუბლი 100-ზე (nbg.gov.ge-ზეც ასეა), დანარჩენი — 1-ზე
  const rows = [["EUR", 1], ["USD", 1], ["GBP", 1], ["TRY", 1], ["RUB", 100]]
    .map(([c, q]) => `          <tr><td>${q} ${c}</td><td class="num" id="r${c}" data-ssr="${q === 1 ? c : `${q}*${c}`}" data-dp="4">—</td></tr>`)
    .join("\n");

  return `<!DOCTYPE html>
<html lang="ka">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${GA_TAG}
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="keywords" content="კურსი თარიღის მიხედვით, ეროვნული ბანკის კურსი, ვალუტის კურსი თარიღზე, nbg kursi, ოფიციალური კურსი">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="evro.ge">
<meta property="og:locale" content="ka_GE">
<meta property="og:title" content="${esc(h1)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}/og.svg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(h1)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${SITE}/og.svg">
${FONT_LINKS}
<script type="application/ld+json">${graphLd}</script>
<script type="application/ld+json">${faqLd}</script>
<style>
${BASE_CSS}
.tool{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:18px;box-shadow:0 1px 2px rgba(11,21,48,.04)}
.dpick{display:flex;gap:8px;align-items:stretch}
.thead{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
.tl{font-size:13px;font-weight:600;color:var(--muted)}
.dpick input{flex:1;min-width:0;text-align:center;font-family:"Space Grotesk",monospace;font-size:18px;font-weight:600;color:var(--ink);padding:10px 12px;border:1px solid rgba(11,21,48,.16);border-radius:12px;background:var(--paper)}
.step,.today{border:1px solid rgba(11,21,48,.16);background:var(--panel);border-radius:12px;color:var(--euro);cursor:pointer;font-family:inherit}
.step{width:44px;flex:0 0 auto;font-size:24px;line-height:1}
.today{padding:6px 12px;font-size:13.5px;font-weight:600}
.step:disabled{opacity:.35;cursor:default}
.step:hover:not(:disabled),.today:hover{border-color:var(--euro)}
.tnote{margin:14px 2px 6px;font-size:14px;color:var(--muted)}
.tnote .d{color:var(--ink);font-weight:600;font-family:"Space Grotesk",monospace}
.tnote.err{color:#C0392B}
.dtable{width:100%;border-collapse:collapse}
.dtable td{padding:10px 2px;border-bottom:1px solid var(--line);font-size:15px}
.dtable tr:last-child td{border-bottom:none}
.dtable td:first-child{font-weight:600;color:var(--muted);font-family:"Space Grotesk",monospace}
.dtable td.num{text-align:right;font-size:19px;font-weight:600;color:var(--ink)}
.dtable tr.sel td{color:var(--euro)}
.dtable td.num::after{content:" ₾";color:var(--muted);font-size:15px;font-weight:500}
.cbox{margin-top:12px;padding-top:14px;border-top:1px solid var(--line)}
.cbox .lbl{font-size:13px;font-weight:600;color:var(--muted);margin-bottom:8px}
.crow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:17px}
.crow input,.crow select{font-family:"Space Grotesk",monospace;font-size:18px;font-weight:600;color:var(--ink);padding:9px 10px;border:1px solid rgba(11,21,48,.16);border-radius:10px;background:var(--paper)}
.crow input{width:7.5em}
.crow select{background:var(--panel)}
.crow .res{white-space:nowrap;font-size:18px}
.crow .out{font-family:"Space Grotesk",monospace;font-size:22px;font-weight:700}
.tool.loading .num,.tool.loading .out{opacity:.35}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.faq{display:grid;gap:10px;margin-top:14px}
.faq details{background:var(--panel);border:1px solid var(--line);border-radius:14px}
.faq summary{cursor:pointer;list-style:none;padding:14px 18px;font-weight:600;font-size:16px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";color:var(--euro);font-size:22px;font-weight:600;line-height:1}
.faq details[open] summary::after{content:"−"}
.faq .ans{padding:0 18px 16px;color:#33405A;font-size:15px}
.block{margin-top:34px}
.block h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:22px;margin-bottom:12px;font-weight:700}
.prose a{color:var(--euro);font-weight:600;text-decoration:none}
</style>
</head>
<body>
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="/"><span class="mark">€</span>evro<span class="dot">.ge</span></a>
    <a class="back" href="/valutis-kursi/">← ვალუტის კურსი</a>
  </div>
</header>

<main>
  <div class="wrap">
    <h1>${h1}</h1>
    <p class="sub">აირჩიე დღე — ნახავ საქართველოს ეროვნული ბანკის ოფიციალურ კურსს, რომელიც იმ დღეს მოქმედებდა. მონაცემები 2015 წლიდან.</p>

    <div class="tool" id="tool">
      <div class="thead"><label class="tl" for="dIn">თარიღი</label><button class="today" type="button" id="todayBtn">დღეს</button></div>
      <div class="dpick">
        <button class="step" type="button" id="prevDay"><span aria-hidden="true">‹</span><span class="vh">წინა დღე</span></button>
        <input class="conv-input" type="date" id="dIn" min="2015-01-01">
        <button class="step" type="button" id="nextDay"><span aria-hidden="true">›</span><span class="vh">მომდევნო დღე</span></button>
      </div>
      <p class="tnote" id="nOk">ეროვნული ბანკის ოფიციალური კურსი, <span class="d" data-ssr="day">—</span></p>
      <p class="tnote" id="nCarry" hidden>ამ დღეს ახალი კურსი არ გამოქვეყნებულა — მოქმედებს <span class="d">—</span>-ის კურსი.</p>
      <p class="tnote err" id="nErr" hidden>ამ თარიღისთვის კურსი ვერ მოიძებნა.</p>
      <table class="dtable">
        <tbody>
${rows}
        </tbody>
      </table>
      <div class="cbox">
        <div class="lbl">თანხის გადათვლა ამ დღის კურსით</div>
        <div class="crow">
          <label class="vh" for="aIn">თანხა</label>
          <input class="conv-input" id="aIn" inputmode="decimal" value="100">
          <label class="vh" for="cSel">ვალუტა</label>
          <select id="cSel"><option>EUR</option><option>USD</option><option>GBP</option><option>TRY</option><option>RUB</option></select>
          <span class="res">= <b class="out" id="aOut" data-ssr="100*EUR" data-dp="2">—</b> ₾</span>
        </div>
      </div>
    </div>

    <div class="prose">
      <h2>ოფიციალური კურსი ნებისმიერ დღეს</h2>
      <p>ეს ხელსაწყო გიჩვენებს ევროს, დოლარის, ფუნტის, ლირისა და რუბლის ოფიციალურ კურსს ლარში ნებისმიერ დღეს 2015 წლიდან — მაგალითად, ხელშეკრულების, ინვოისის ან ბუღალტრული აღრიცხვისთვის. დღევანდელი კურსისთვის ნახე <a href="/">ევროს კურსი</a> და <a href="/valutis-kursi/">ვალუტის კურსი</a>.</p>
    </div>

    <div class="block">
      <h2>ხშირად დასმული კითხვები</h2>
      <div class="faq">
${faqHtml}
      </div>
    </div>
  </div>
</main>

<footer class="foot">
  <div class="wrap">
    <div>© <span id="yr">${TODAY.slice(0, 4)}</span> evro.ge — ვალუტის კურსი</div>
    <p class="disc">კურსები ინფორმაციული დანიშნულებისაა და ეყრდნობა საქართველოს ეროვნული ბანკის ოფიციალურ მონაცემებს. ბანკის ან გადამცვლელის რეალური კურსი შესაძლოა განსხვავდებოდეს.</p>
    <div class="contact">კონტაქტი, რეკლამა და თანამშრომლობა: ${CONTACT_LINKS}</div>
    <div>${GITHUB_LINK}</div>
  </div>
</footer>

<script>
(function(){
  "use strict";
  var CODES=["EUR","USD","GBP","TRY","RUB"],QTY={RUB:100},MIN="2015-01-01",DAY=864e5;
  var $=function(id){return document.getElementById(id);};
  var tool=$("tool"),dIn=$("dIn"),aIn=$("aIn"),cSel=$("cSel"),aOut=$("aOut"),nOk=$("nOk"),nCarry=$("nCarry"),nErr=$("nErr");
  var years={},live=null,max=null,cur=null,day=null,seq=0,touched=false;
  function pad(n){return(n<10?"0":"")+n;}
  function ms(s){return Date.UTC(+s.slice(0,4),+s.slice(5,7)-1,+s.slice(8,10));}
  function iso(t){var d=new Date(t);return d.getUTCFullYear()+"-"+pad(d.getUTCMonth()+1)+"-"+pad(d.getUTCDate());}
  function add(s,n){return iso(ms(s)+n*DAY);}
  function human(s){return s.slice(8,10)+"."+s.slice(5,7)+"."+s.slice(0,4);}
  function today(){var d=new Date();return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());}
  function valid(s){return /^\\d{4}-\\d{2}-\\d{2}$/.test(s||"")&&iso(ms(s))===s;}
  function fmt(n,d){return n.toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d});}
  function num(s){var x=parseFloat(String(s).replace(/\\s/g,"").replace(",","."));return isFinite(x)?x:NaN;}
  function getJSON(u){return fetch(u).then(function(r){if(!r.ok)throw new Error(r.status);return r.json();});}
  function nbgDay(data){var d=Array.isArray(data)?data[0]:data;if(!d||!d.currencies)return null;var r={},n=0;
    d.currencies.forEach(function(c){if(CODES.indexOf(c.code)>=0&&c.rate){r[c.code]=c.rate/(c.quantity||1);n++;}});
    return n?{eff:String(d.date).slice(0,10),rates:r}:null;}
  function year(c,y){var k=c+"-"+y;if(!years[k])years[k]=getJSON("/data/rates/"+k+".json").catch(function(){delete years[k];return null;});return years[k];}
  // ბოლო გამოქვეყნებული კურსი თარიღზე ან მის წინ (კვირას შაბათისა მოქმედებს — NBG-ის ლოგიკა)
  function hist(c,s){var y=+s.slice(0,4);return year(c,y).then(function(doc){
    if(!doc)return null;
    var i=Math.round((ms(s)-ms(doc.start))/DAY),last=doc.fetched?Math.round((ms(doc.fetched)-ms(doc.start))/DAY):-1;
    if(i>last)return{gap:true};
    for(var k=Math.min(i,doc.v.length-1);k>=0;k--)if(doc.v[k]!=null)return{rate:doc.v[k],eff:add(doc.start,k)};
    return y>2015?hist(c,(y-1)+"-12-31"):null;});}
  function load(s){
    if(live&&s>=live.eff)return Promise.resolve(live);
    return Promise.all(CODES.map(function(c){return hist(c,s);})).then(function(res){
      if(res.some(function(r){return r&&r.gap;}))return getJSON("/api/rates?date="+s).then(nbgDay);
      var out={eff:null,rates:{}};
      res.forEach(function(r,i){if(r&&r.rate!=null){out.rates[CODES[i]]=r.rate;if(!out.eff||r.eff>out.eff)out.eff=r.eff;}});
      return out.eff?out:null;});}
  function render(){
    var c=cSel.value,r=day&&day.rates;
    CODES.forEach(function(k){var el=$("r"+k);el.textContent=r&&r[k]!=null?fmt(r[k]*(QTY[k]||1),4):"—";el.parentNode.className=k===c?"sel":"";});
    var a=num(aIn.value);
    aOut.textContent=r&&r[c]!=null&&!isNaN(a)?fmt(a*r[c],2):"—";
    var carried=!!day&&day.eff!==cur;
    nErr.hidden=!!day;nOk.hidden=!day||carried;nCarry.hidden=!carried;
    if(day)(carried?nCarry:nOk).querySelector(".d").textContent=human(day.eff);}
  function save(){if(!touched)return;
    var q="?d="+cur+"&c="+cSel.value+(num(aIn.value)!==100?"&a="+encodeURIComponent(aIn.value):"");
    try{history.replaceState(null,"",location.pathname+q);}catch(e){}}
  function go(s){
    if(!valid(s))s=today();
    if(max&&s>max)s=max;if(s<MIN)s=MIN;
    cur=s;dIn.value=s;$("prevDay").disabled=s<=MIN;$("nextDay").disabled=!!max&&s>=max;
    var my=++seq;tool.classList.add("loading");
    load(s).then(function(d){if(my===seq){day=d;render();}},function(){if(my===seq){day=null;render();}})
      .then(function(){if(my===seq)tool.classList.remove("loading");});
    save();}
  var p=new URLSearchParams(location.search);
  if(CODES.indexOf(p.get("c"))>=0)cSel.value=p.get("c");
  if(!isNaN(num(p.get("a")))&&p.get("a"))aIn.value=p.get("a");
  dIn.addEventListener("change",function(){touched=true;go(dIn.value);});
  $("prevDay").addEventListener("click",function(){touched=true;go(add(cur,-1));});
  $("nextDay").addEventListener("click",function(){touched=true;go(add(cur,1));});
  $("todayBtn").addEventListener("click",function(){touched=true;go(today());});
  cSel.addEventListener("change",function(){touched=true;render();save();});
  aIn.addEventListener("input",function(){touched=true;render();save();});
  getJSON("/api/rates").then(nbgDay).catch(function(){return null;}).then(function(d){
    live=d;var t=today();max=d&&d.eff>t?d.eff:t;dIn.max=max;
    go(p.get("d")||t);});
})();
</script>
</body>
</html>
`;
}

function buildHubPage() {
  const canonical = `${SITE}/valutis-kursi/`;
  const title = `ვალუტის კურსი დღეს — დოლარი, ევრო, ფუნტი | evro.ge`;
  const ogTitle = `ვალუტის კურსი დღეს — დოლარი, ევრო, ფუნტი`;
  const desc = `ვალუტის კურსი ლარში დღეს — დოლარის, ევროს, ფუნტის, ლირის და რუბლის ოფიციალური კურსი ეროვნული ბანკის მონაცემებით (valutis kursi).`;
  const keywords = `ვალუტის კურსი, ვალუტის კურსი დღეს, valutis kursi, ეროვნული ბანკის კურსი, დოლარის კურსი, ევროს კურსი`;
  const h1 = `ვალუტის კურსი დღეს`;

  // ყველა NBG ვალუტა: დროშა + კოდი + კურსი NBG-ის ერთეულით (SSR); სახელს client ჩასვამს
  // გვერდის ენაზე (Intl.DisplayNames, .cn). landing-იანი 5 ვალუტა → „→" ბმული.
  const LANDING = { USD: "/dolari-lari/", EUR: "/", GBP: "/funtis-kursi/", TRY: "/liris-kursi/", RUB: "/rublis-kursi/" };
  const rows = Object.entries(NBG_QTY)
    .map(([c, q]) => `        <tr data-conv-pick="${c}" tabindex="0">\n          <td><img class="flag" src="/flags/${FLAG[c]}.svg" alt="" width="20" height="15" loading="lazy"> <b class="code">${q > 1 ? q + " " : ""}${c}</b> <span class="cn"></span></td>\n          <td class="r"><span class="num" data-ssr="${q > 1 ? q + "*" + c : c}" data-dp="4">—</span> ₾</td>\n          <td class="r go">${LANDING[c] ? `<a href="${LANDING[c]}" aria-label="${c}">→</a>` : ""}</td>\n        </tr>`)
    .join("\n");

  const faq = [
    { q: `რა არის დღევანდელი ვალუტის კურსი?`, a: `დღევანდელი ოფიციალური ვალუტის კურსი ნაჩვენებია ზემოთ მოცემულ ცხრილში — დოლარი, ევრო, ფუნტი, ლირა და რუბლი ლარის მიმართ, საქართველოს ეროვნული ბანკის მონაცემებით.` },
    { q: `სად ვნახო ოფიციალური ვალუტის კურსი?`, a: `ოფიციალურ ვალუტის კურსს ადგენს საქართველოს ეროვნული ბანკი (nbg.gov.ge) ყოველ სამუშაო დღეს. evro.ge სწორედ ამ მონაცემებს გიჩვენებს ცოცხლად.` },
    { q: `რამდენ ხანში ნახლდება კურსი?`, a: `კურსი დღეში ერთხელ ნახლდება — ეროვნული ბანკი ახალ ოფიციალურ კურსს ყოველ სამუშაო დღეს აქვეყნებს, ეს გვერდი კი ავტომატურად იღებს უახლეს მაჩვენებელს.` },
  ];
  const faqLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: "ka",
    mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  });
  const graphLd = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "მთავარი", item: `${SITE}/` },
          { "@type": "ListItem", position: 2, name: "ვალუტის კურსი", item: canonical },
        ],
      },
      { "@type": "Organization", name: "evro.ge", url: SITE, logo: `${SITE}/og.svg` },
    ],
  });

  const faqHtml = faq
    .map((f) => `        <details>\n          <summary>${f.q}</summary>\n          <div class="ans">${f.a}</div>\n        </details>`)
    .join("\n");

  return `<!DOCTYPE html>
<html lang="ka">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${GA_TAG}
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="keywords" content="${esc(keywords)}">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="evro.ge">
<meta property="og:locale" content="ka_GE">
<meta property="og:title" content="${esc(ogTitle)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}/og.svg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(ogTitle)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${SITE}/og.svg">
${FONT_LINKS}
<script type="application/ld+json">${graphLd}</script>
<script type="application/ld+json">${faqLd}</script>
<style>
${BASE_CSS}
.rates{width:100%;border-collapse:collapse;margin-top:6px;background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}
.rates th,.rates td{text-align:left;padding:14px 18px;border-bottom:1px solid var(--line);font-size:15px}
.rates th{font-size:12px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.03em}
.rates tr:last-child td{border-bottom:none}
.rates td.r{text-align:right;font-weight:600;white-space:nowrap}
.rates .code{color:var(--muted);font-size:13px;font-weight:600}
.rates a{color:var(--euro);font-weight:600;text-decoration:none}
.rates a:hover{text-decoration:underline}
@media(max-width:480px){.rates th,.rates td{padding:12px 10px;font-size:14px}.rates td.r a{font-size:13px}}
.rates-q{width:100%;margin:22px 0 10px;border:1px solid var(--line);border-radius:12px;padding:11px 13px;font:inherit;font-size:15px;background:var(--panel);color:var(--ink)}
.rates-all tr[data-conv-pick]{cursor:pointer}
.rates-all tr[data-conv-pick]:hover td,.rates-all tr[data-conv-pick]:focus td{background:var(--paper)}
.rates-all td{vertical-align:middle}
.rates-all .flag{vertical-align:-2px;margin-right:4px}
.rates-all .code{font-family:"Space Grotesk",monospace}
.rates-all .cn{color:var(--muted);font-size:13.5px}
.rates-all td.go{width:36px}
.rates-all td.go a{font-size:18px}
@media(max-width:480px){.rates-all .cn{display:block;margin:2px 0 0 28px}}
.faq{display:grid;gap:12px;margin-top:14px}
.faq details{background:var(--panel);border:1px solid var(--line);border-radius:14px}
.faq summary{cursor:pointer;list-style:none;padding:15px 18px;font-weight:600;font-size:16px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";color:var(--euro);font-size:22px;font-weight:600;line-height:1}
.faq details[open] summary::after{content:"−"}
.faq .ans{padding:0 18px 16px;color:#33405A;font-size:15px}
.block{margin-top:34px}
.block h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:22px;margin-bottom:12px;font-weight:700}
.prose h2{font-family:"Noto Serif Georgian",Georgia,"Noto Serif",serif;font-size:22px;margin:30px 0 10px;font-weight:700}
.prose a{color:var(--euro);font-weight:600;text-decoration:none}
</style>
</head>
<body>
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="/"><span class="mark">€</span>evro<span class="dot">.ge</span></a>
    <a class="back" href="/">← მთავარი</a>
  </div>
</header>

<main>
  <div class="wrap">
    <h1>${h1}</h1>
    <p class="sub">დოლარის, ევროს, ფუნტის, ლირის და რუბლის ოფიციალური კურსი ლარში დღეს, საქართველოს ეროვნული ბანკის მონაცემებით.</p>

${convBlock("USD")}

    <input class="rates-q" type="search" placeholder="USD, AMD, KZT …" aria-label="Search" autocomplete="off">
    <table class="rates rates-all">
      <thead>
        <tr><th>ვალუტა</th><th class="r">კურსი ₾</th><th class="r"></th></tr>
      </thead>
      <tbody>
${rows}
      </tbody>
    </table>
    <p class="sub" style="margin-top:12px"><span class="pill"><span class="live"></span> <span id="date" data-ssr="date">იტვირთება…</span></span></p>

    <div class="prose">
      <h2>ვალუტის კურსი ლარში დღეს</h2>
      <p>ცხრილში ნაჩვენებია ძირითადი ვალუტების — დოლარის (USD), ევროს (EUR), ფუნტის (GBP), თურქული ლირისა (TRY) და რუბლის (RUB) — დღევანდელი ოფიციალური კურსი ლარში. მონაცემები საქართველოს ეროვნული ბანკიდან მოდის და ავტომატურად ახლდება, ამიტომ ვალუტის კურსი (valutis kursi) ყოველთვის უახლესია.</p>
      <h2>ოფიციალური და კომერციული კურსი</h2>
      <p>ეროვნული ბანკი ადგენს ოფიციალურ (ინდიკატიურ) კურსს, რომელიც საბაზისოა. ბანკებსა და გადამცვლელ პუნქტებში ყიდვა-გაყიდვის კურსი ამ მაჩვენებელს ოდნავ სცდება, ამიტომ სანამ ვალუტას გადაცვლი, ღირს პირობების შედარება. დეტალური კონვერტერისთვის ნახე <a href="/">ევროს კურსი</a> ან <a href="/dolari-lari/">დოლარის კურსი</a>.</p>
    </div>

    <div class="block">
      <div class="chips"><a class="chip" href="/kursi-tarighze/">კურსი თარიღის მიხედვით</a></div>
    </div>

    <div class="block">
      <h2>ხშირად დასმული კითხვები</h2>
      <div class="faq">
${faqHtml}
      </div>
    </div>
  </div>
</main>

<footer class="foot">
  <div class="wrap">
    <div>© <span id="yr">${TODAY.slice(0, 4)}</span> evro.ge — ვალუტის კურსი</div>
    <p class="disc">კურსები ინფორმაციული დანიშნულებისაა და ეყრდნობა საქართველოს ეროვნული ბანკის ოფიციალურ მონაცემებს. ბანკის ან გადამცვლელის რეალური კურსი შესაძლოა განსხვავდებოდეს.</p>
    <div class="contact">კონტაქტი, რეკლამა და თანამშრომლობა: ${CONTACT_LINKS}</div>
    <div>${GITHUB_LINK}</div>
  </div>
</footer>

<script>
(function(){
  "use strict";
  var CODES=["USD","EUR","GBP","TRY","RUB"];
  var SOURCES=${SOURCES_JS};
  var dateEl=document.getElementById("date");
${SSR_HELPERS_JS}
  function paint(o){ fillSSR(o.map); if(dateEl) dateEl.textContent=o.date?("კურსი "+o.date+" · "+o.src):o.src; }
  function fail(){ if(dateEl) dateEl.textContent="კურსი ვერ ჩაიტვირთა"; }
  (function go(i){
    if(i>=SOURCES.length){fail();return;}
    var s=SOURCES[i];
    fetch(s.url,{cache:"no-store"})
      .then(function(r){if(!r.ok)throw 0;return r.json();})
      .then(function(d){var o=s.p==="nbg"?nbgMap(d,CODES):erMap(d,CODES);if(o&&o.map.USD!=null)paint(o);else throw 0;})
      .catch(function(){go(i+1);});
  })(0);
})();
</script>
<script src="/conv.js?v=3" defer></script>
<script src="/chart.js?v=3" defer></script>
</body>
</html>
`;
}

// ── crawl/index ფაილები ───────────────────────────────────────────────────────
function buildRobots() {
  return `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`;
}
function buildSitemap(urls) {
  const body = urls
    .map((u) => `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${TODAY}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

// ── გაშვება ──────────────────────────────────────────────────────────────────
function writePage(slug, html) {
  const dir = path.join(PUBLIC, slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), html, "utf8");
}

function main() {
  const urls = [
    { loc: `${SITE}/`, priority: "1.0" },
    { loc: `${SITE}/valutis-kursi/`, priority: "0.9" },
    { loc: `${SITE}/dolari-lari/`, priority: "0.9" },
  ];
  let count = 0;

  ORDER.forEach((cur) => {
    const c = CUR[cur];
    [true, false].forEach((toGel) => {
      amountsFor(c, toGel).forEach((a) => {
        const slug = toGel ? `${a}-${c.slug}-lari` : `${a}-lari-${c.slug}`;
        writePage(slug, buildAmountPage(a, cur, toGel));
        urls.push({ loc: `${SITE}/${slug}/`, priority: "0.8" });
        count++;
      });
    });
  });

  writePage("dolari-lari", buildDollarLanding());
  writePage("valutis-kursi", buildHubPage());
  writePage("kursi-tarighze", buildDatePage());
  urls.push({ loc: `${SITE}/kursi-tarighze/`, priority: "0.85" });
  LANDINGS.forEach((cfg) => {
    writePage(cfg.slug, buildCurrencyLanding(cfg));
    urls.push({ loc: `${SITE}/${cfg.slug}/`, priority: "0.85" });
  });

  fs.writeFileSync(path.join(PUBLIC, "robots.txt"), buildRobots(), "utf8");
  fs.writeFileSync(path.join(PUBLIC, "sitemap.xml"), buildSitemap(urls), "utf8");
  fs.writeFileSync(path.join(PUBLIC, `${INDEXNOW_KEY}.txt`), INDEXNOW_KEY, "utf8");

  console.log(`✓ ${count} amount pages (${ORDER.join(" + ")})`);
  console.log(`✓ landings: /dolari-lari/ /valutis-kursi/ /funtis-kursi/ /liris-kursi/ /rublis-kursi/`);
  console.log(`✓ robots.txt + sitemap.xml (${urls.length} URLs) + IndexNow key file`);
}

main();
