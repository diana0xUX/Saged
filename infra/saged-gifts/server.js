// Saged gift certificates — Stripe Checkout + webhook.
// Runs on Hetzner as systemd unit `saged-gifts`, port 3002.
// nginx: https://api.saged.club/gift/  →  127.0.0.1:3002
// Secrets live in /etc/saged-gifts.env (never in this file — the repo is public).

const http = require("http")
const crypto = require("crypto")

const {
  STRIPE_SECRET_KEY,
  STRIPE_WEBHOOK_SECRET,
  NOCODB_TOKEN,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID,
} = process.env

const NOCO = "http://127.0.0.1:8080/api/v2/tables"
const NOCO_BASE = "p2txdvaha72xsn4"
const GIFT_TABLE = "mehyyrrdzlr6776"   // Gift Certificate
const MONEY_TABLE = "mdrcck8k7bk22x7"  // Money
const SITE = "https://saged.club"
const ALLOWED_ORIGINS = ["https://saged.club", "https://www.saged.club", "http://localhost:8000", "http://127.0.0.1:8000"]

const PACKAGES = {
  "1": { amount: 6000, label: "на одного", name: "Подарочный сертификат · 2 занятия керамикой · на одного" },
  "2": { amount: 12000, label: "на двоих", name: "Подарочный сертификат · 2 занятия керамикой · на двоих" },
}
// Handpan School gift: one trial lesson, Russian page only (Diana, 2026-12-05).
const HANDPAN = { amount: 3000, label: "хэндпан · пробное занятие",
  page: { ru: "/gifts/handpan/", uk: "/ua/gifts/handpan/" },
  name: { ru: "Подарочный сертификат · пробное занятие по хэндпану · 90 минут",
          uk: "Подарунковий сертифікат · пробне заняття з хендпану · 90 хвилин" } }

// Friends of Saged donations: fixed amounts only (euros).
const DONATION_AMOUNTS = [5, 10, 20, 50, 100]
const DONATION_PAGES = { ru: "/friends/", draft: "/drafts/friends-ru.html" }

const DELIVERY = { buyer: "Прислать покупателю в WhatsApp", send: "Отправить получателю", pickup: "Забрать распечатанный в студии" }

// Per-language page + what the buyer sees on Stripe. Internal records/alerts stay in Russian.
// Stripe Checkout has no Ukrainian, so "uk" uses locale "auto" (buyer's phone language, else English).
const LANGS = {
  ru: { page: "/gifts/", locale: "ru", forWord: "Для",
        names: { "1": PACKAGES["1"].name, "2": PACKAGES["2"].name }, delivery: DELIVERY },
  uk: { page: "/ua/gifts/", locale: "auto", forWord: "Для",
        names: { "1": "Подарунковий сертифікат · 2 заняття керамікою · на одного",
                 "2": "Подарунковий сертифікат · 2 заняття керамікою · на двох" },
        delivery: { buyer: "Надіслати покупцю у WhatsApp", send: "Надіслати отримувачу", pickup: "Забрати надрукований у студії" } },
}

// ---------- helpers ----------
const clean = (v, max = 120) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max)

function send(res, status, obj, origin) {
  const headers = { "Content-Type": "application/json" }
  if (origin) headers["Access-Control-Allow-Origin"] = origin
  res.writeHead(status, headers)
  res.end(JSON.stringify(obj))
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []
    req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("too big")); req.destroy() } else chunks.push(c) })
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

async function stripe(path, params, method = "POST") {
  const body = params ? new URLSearchParams(params).toString() : undefined
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })
  const d = await r.json()
  if (!r.ok) throw new Error(d.error?.message || `stripe ${r.status}`)
  return d
}

async function noco(path, opts = {}) {
  const r = await fetch(`${NOCO}/${path}`, {
    ...opts,
    headers: { "xc-token": NOCODB_TOKEN, "Content-Type": "application/json", ...(opts.headers || {}) },
  })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`nocodb ${r.status} ${JSON.stringify(d).slice(0, 200)}`)
  return d
}

async function telegram(text) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
    })
  } catch (e) { console.error("telegram", e.message) }
}

function verifyStripe(raw, header) {
  if (!header || !STRIPE_WEBHOOK_SECRET) throw new Error("no signature")
  const parts = {}
  for (const p of header.split(",")) { const [k, v] = p.split("="); (parts[k] ||= []).push(v) }
  const t = parts.t?.[0]
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 300) throw new Error("stale")
  const expected = crypto.createHmac("sha256", STRIPE_WEBHOOK_SECRET).update(`${t}.${raw}`, "utf8").digest("hex")
  const ok = (parts.v1 || []).some(sig => sig.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex")))
  if (!ok) throw new Error("bad signature")
}

// ---------- routes ----------
async function checkout(req, res, origin) {
  let d
  try { d = JSON.parse(await readBody(req)) } catch { return send(res, 400, { error: "bad request" }, origin) }

  const handpan = d.product === "handpan"
  const pkg = handpan ? HANDPAN : PACKAGES[d.package]
  const pkgKey = handpan ? "h" : d.package
  const delivery = DELIVERY[d.delivery] ? d.delivery : null
  const recipientName = clean(d.recipient_name, 80)
  const recipientContact = clean(d.recipient_contact, 120)
  const buyerName = clean(d.buyer_name, 80)
  const buyerPhone = clean(d.buyer_phone, 40)
  const fromLine = clean(d.from_line, 80)
  const lang = LANGS[d.lang] ? d.lang : "ru"
  const L = LANGS[lang]
  const itemName = handpan ? HANDPAN.name[lang] : L.names[d.package]
  const page = handpan ? HANDPAN.page[lang] : L.page

  if (!pkg || !delivery || !recipientName || !buyerName || !buyerPhone)
    return send(res, 400, { error: "missing fields" }, origin)
  if (delivery === "send" && !recipientContact)
    return send(res, 400, { error: "recipient contact required" }, origin)

  const meta = {
    kind: "gift",
    product: handpan ? "handpan" : "ceramics",
    package: pkgKey,
    recipient_name: recipientName,
    recipient_contact: delivery === "send" ? recipientContact : "",
    delivery,
    buyer_name: buyerName,
    buyer_phone: buyerPhone,
    from_line: fromLine,
    lang,
  }
  const params = {
    mode: "payment",
    locale: L.locale,
    "adaptive_pricing[enabled]": "false",   // always charge in EUR (no local-currency conversion fee)
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "eur",
    "line_items[0][price_data][unit_amount]": String(pkg.amount),
    "line_items[0][price_data][product_data][name]": itemName,
    "line_items[0][price_data][product_data][description]": `${L.forWord}: ${recipientName} · ${L.delivery[delivery]}`,
    success_url: `${SITE}${page}?paid=1&p=${pkgKey}`,
    cancel_url: `${SITE}${page}?cancelled=1#order`,
    "payment_intent_data[description]": `Gift certificate ${handpan ? "handpan trial lesson" : pkg.label} for ${recipientName}`,
    // Unpaid checkouts expire after 1 hour (Stripe default is 24 h), so the "didn't pay" alert comes the same day.
    expires_at: String(Math.floor(Date.now() / 1000) + 60 * 60),
  }
  for (const [k, v] of Object.entries(meta)) {
    params[`metadata[${k}]`] = v
    params[`payment_intent_data[metadata][${k}]`] = v
  }
  try {
    const s = await stripe("checkout/sessions", params)
    console.log(`checkout created ${s.id} pkg=${pkgKey} delivery=${delivery} lang=${lang}`)
    send(res, 200, { url: s.url }, origin)
  } catch (e) {
    console.error("checkout", e.message)
    send(res, 502, { error: "payment unavailable" }, origin)
  }
}

async function donate(req, res, origin) {
  let d
  try { d = JSON.parse(await readBody(req)) } catch { return send(res, 400, { error: "bad request" }, origin) }
  const amount = Number(d.amount)
  if (!DONATION_AMOUNTS.includes(amount)) return send(res, 400, { error: "bad amount" }, origin)
  const monthly = d.mode === "month"
  const page = DONATION_PAGES[d.page] || DONATION_PAGES.ru
  const base = origin && origin.startsWith("http://") ? origin : SITE   // local preview returns to localhost
  const meta = { kind: "donation", amount: String(amount), mode: monthly ? "month" : "once", lang: "ru" }
  const params = {
    mode: monthly ? "subscription" : "payment",
    locale: "ru",
    "adaptive_pricing[enabled]": "false",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "eur",
    "line_items[0][price_data][unit_amount]": String(amount * 100),
    "line_items[0][price_data][product_data][name]": monthly ? "Друзья Saged · ежемесячная поддержка" : "Друзья Saged · пожертвование",
    "line_items[0][price_data][product_data][description]": "Asociación Cultural Saged · керамическая мастерская в Валенсии",
    success_url: `${base}${page}?thanks=1&a=${amount}&m=${monthly ? "month" : "once"}`,
    cancel_url: `${base}${page}?cancelled=1#donate`,
  }
  if (monthly) params["line_items[0][price_data][recurring][interval]"] = "month"
  else params["payment_intent_data[description]"] = `Donation · Friends of Saged · €${amount}`
  for (const [k, v] of Object.entries(meta)) {
    params[`metadata[${k}]`] = v
    params[monthly ? `subscription_data[metadata][${k}]` : `payment_intent_data[metadata][${k}]`] = v
  }
  try {
    const s = await stripe("checkout/sessions", params)
    console.log(`donation checkout ${s.id} €${amount} ${meta.mode}`)
    send(res, 200, { url: s.url }, origin)
  } catch (e) {
    console.error("donate", e.message)
    send(res, 502, { error: "payment unavailable" }, origin)
  }
}

async function recordDonation({ externalId, amount, date, name, email, monthly, renewal }) {
  if (await exists(MONEY_TABLE, `(External ID,eq,${externalId})`)) { console.log(`donation ${externalId} already recorded`); return }
  await nocoInsert(MONEY_TABLE, {
    Title: `Пожертвование · Друзья Saged${monthly ? " · ежемесячно" : ""}`,
    Date: date,
    Amount: amount,
    Type: "Income",
    Group: "Other income",
    Channel: "Stripe",
    Who: name || email || "",
    Status: "Received",
    Source: "Friends of Saged (Stripe Checkout)",
    "External ID": externalId,
    Notes: `Donation${monthly ? (renewal ? " · monthly renewal" : " · monthly, first payment") : " · one-off"} · gross, before Stripe fees${email ? ` · ${email}` : ""}`,
  })
  await telegram(`💛 ${renewal ? "Ежемесячное пожертвование продлено" : "Новое пожертвование"} — €${amount}${monthly ? " в месяц" : ""}\nОт: ${name || "—"}${email ? ` · ${email}` : ""}`)
  console.log(`donation recorded ${externalId} €${amount}`)
}

async function webhook(req, res) {
  let raw
  try { raw = await readBody(req, 512 * 1024) } catch { res.writeHead(400); return res.end() }
  try { verifyStripe(raw, req.headers["stripe-signature"]) } catch (e) {
    console.error("webhook signature", e.message); res.writeHead(400); return res.end("bad signature")
  }
  const evt = JSON.parse(raw)

  // Monthly donation renewals (the first month is handled by checkout.session.completed)
  if (evt.type === "invoice.paid") {
    const inv = evt.data.object
    const m = inv.subscription_details?.metadata || inv.parent?.subscription_details?.metadata || {}
    if (m.kind !== "donation" || inv.billing_reason !== "subscription_cycle") { res.writeHead(200); return res.end("ignored") }
    try {
      await recordDonation({ externalId: inv.id, amount: (inv.amount_paid || 0) / 100, date: new Date(inv.created * 1000).toISOString().slice(0, 10),
        name: inv.customer_name, email: inv.customer_email, monthly: true, renewal: true })
      res.writeHead(200); return res.end("ok")
    } catch (e) { console.error("record renewal", e.message); res.writeHead(500); return res.end("retry") }
  }

  // Started a gift checkout but didn't pay → Telegram alert with a WhatsApp link, so Diana can follow up.
  if (evt.type === "checkout.session.expired") {
    const s = evt.data.object
    if (s.metadata?.kind === "gift") await abandonedAlert(s)
    res.writeHead(200); return res.end("ok")
  }

  if (evt.type !== "checkout.session.completed") { res.writeHead(200); return res.end("ignored") }
  const s = evt.data.object
  if (s.metadata?.kind === "donation") {
    if (s.payment_status !== "paid") { res.writeHead(200); return res.end("not paid") }
    try {
      await recordDonation({ externalId: s.invoice || s.payment_intent || s.id, amount: (s.amount_total || 0) / 100,
        date: new Date(s.created * 1000).toISOString().slice(0, 10), name: s.customer_details?.name, email: s.customer_details?.email,
        monthly: s.mode === "subscription", renewal: false })
      res.writeHead(200); return res.end("ok")
    } catch (e) { console.error("record donation", e.message); res.writeHead(500); return res.end("retry") }
  }
  if (s.metadata?.kind !== "gift") { res.writeHead(200); return res.end("not a gift") }
  if (s.payment_status !== "paid") { res.writeHead(200); return res.end("not paid") }

  try {
    await recordGift(s)
    res.writeHead(200); res.end("ok")
  } catch (e) {
    console.error("record gift", e.message)
    res.writeHead(500); res.end("retry")   // Stripe retries on non-2xx
  }
}

async function abandonedAlert(s) {
  const m = s.metadata || {}
  if (/тест|test/i.test(`${m.recipient_name} ${m.buyer_name}`)) { console.log(`expired test ${s.id} — no alert`); return }
  const handpan = m.product === "handpan"
  const uk = m.lang === "uk"
  const what = handpan ? "хэндпан · пробное занятие" : `керамика · ${PACKAGES[m.package]?.label || m.package}`
  const digits = String(m.buyer_phone || "").replace(/\D/g, "")
  const text = uk
    ? `Вітаю, ${m.buyer_name}! Це Saged Club 🙂 Бачимо, ви почали оформлювати подарунковий сертифікат для ${m.recipient_name}, але оплата не завершилася. Можемо допомогти або оформити вручну — просто напишіть.`
    : `Здравствуйте, ${m.buyer_name}! Это Saged Club 🙂 Видим, вы начали оформлять подарочный сертификат для ${m.recipient_name}, но оплата не завершилась. Можем помочь или оформить вручную — просто напишите.`
  const wa = digits.length >= 7 ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : "(номер неполный)"
  await telegram(
    `⏳ Не оплатили сертификат — €${(s.amount_total || 0) / 100} · ${what}\n` +
    `Покупатель: ${m.buyer_name} · ${m.buyer_phone}\n` +
    `Для: ${m.recipient_name}${m.from_line ? ` · от: ${m.from_line}` : ""}\n` +
    `Язык: ${uk ? "🇺🇦 украинский" : "русский"}\n` +
    `Написать: ${wa}`
  )
  console.log(`abandoned alert ${s.id}`)
}

// NocoDB's v2 "create record" answers 422 on these tables even when the row is saved,
// so inserts go through the v1 API (which answers correctly). Reads use v2.
async function nocoInsert(table, row) {
  const r = await fetch(`http://127.0.0.1:8080/api/v1/db/data/noco/${NOCO_BASE}/${table}`, {
    method: "POST",
    headers: { "xc-token": NOCODB_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(row),
  })
  const d = await r.json().catch(() => ({}))
  if (!r.ok || !d.Id) throw new Error(`nocodb insert ${r.status} ${JSON.stringify(d).slice(0, 200)}`)
  return d
}

async function exists(table, where) {
  const d = await noco(`${table}/records?where=${encodeURIComponent(where)}&limit=1`)
  return Boolean(d.list?.length)
}

async function recordGift(s) {
  const m = s.metadata
  const amount = (s.amount_total || 0) / 100
  const pi = s.payment_intent || s.id
  const date = new Date(s.created * 1000).toISOString().slice(0, 10)
  const email = s.customer_details?.email || ""
  const handpan = m.product === "handpan"
  const pkgLabel = handpan ? HANDPAN.label : (PACKAGES[m.package]?.label || m.package)

  // Every step is idempotent, because Stripe retries and can deliver an event twice.
  // 1) Money row (keyed by payment intent)
  if (!(await exists(MONEY_TABLE, `(External ID,eq,${pi})`))) {
    await nocoInsert(MONEY_TABLE, {
      Title: `Подарочный сертификат ${pkgLabel} · ${m.recipient_name}`,
      Date: date,
      Amount: amount,
      Type: "Income",
      Group: handpan ? "Other income" : "Ceramic classes",
      Channel: "Stripe",
      Who: m.buyer_name,
      Status: "Received",
      Source: handpan ? "Handpan gift landing (Stripe Checkout)" : "Gift landing (Stripe Checkout)",
      "External ID": pi,
      Notes: "Gross amount, before Stripe fees",
    })
  }

  // 2) Gift Certificate row (keyed by checkout session id in Notes). The alert is sent only
  //    when this row is new, so a retried event never alerts twice.
  if (await exists(GIFT_TABLE, `(Notes,like,%${s.id}%)`)) { console.log(`gift ${s.id} already recorded`); return }
  await nocoInsert(GIFT_TABLE, {
      Title: `Сертификат ${pkgLabel} · ${m.recipient_name}`,
      Name: m.recipient_name,
      "Certificate Type": "Class / Workshop",
      Value: String(amount),
      "🧩 Type of class": handpan ? "Хэндпан · пробное занятие · 90 минут" : `Керамика · 2 занятия · ${pkgLabel}`,
      Recipient: [m.recipient_name, m.recipient_contact].filter(Boolean).join(" · "),
      Client: [m.buyer_name, m.buyer_phone, email].filter(Boolean).join(" · "),
      "Purchase Date": date,
      Payment: "via link",
      "Booking Status": "Payed",
      Status: "Active",
      Notes: `${DELIVERY[m.delivery] || m.delivery}${m.from_line ? ` · От: ${m.from_line}` : ""} · Язык страницы: ${m.lang === "uk" ? "украинский" : "русский"} · Stripe ${s.id}`,
  })

  await telegram(
    `🎁 Новый подарочный сертификат${handpan ? " · ХЭНДПАН (пробное занятие)" : ""} — €${amount}\n` +
    `Кому: ${m.recipient_name}${m.recipient_contact ? ` (${m.recipient_contact})` : ""}\n` +
    `Как передать: ${DELIVERY[m.delivery] || m.delivery}\n` +
    `Язык страницы: ${m.lang === "uk" ? "🇺🇦 украинский" : "русский"}\n` +
    (m.from_line ? `От кого: ${m.from_line}\n` : "") +
    `Покупатель: ${m.buyer_name} · ${m.buyer_phone}${email ? ` · ${email}` : ""}`
  )
  console.log(`gift recorded ${s.id} €${amount}`)
}

// ---------- server ----------
http.createServer(async (req, res) => {
  const origin = ALLOWED_ORIGINS.includes(req.headers.origin) ? req.headers.origin : null
  const url = req.url.split("?")[0]

  if (req.method === "OPTIONS" && (url === "/gift/checkout" || url === "/gift/donate")) {
    res.writeHead(204, {
      ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    })
    return res.end()
  }
  if (req.method === "GET" && url === "/gift/health") return send(res, 200, { ok: true })
  if (req.method === "POST" && url === "/gift/checkout") return checkout(req, res, origin)
  if (req.method === "POST" && url === "/gift/donate") return donate(req, res, origin)
  if (req.method === "POST" && url === "/gift/webhook") return webhook(req, res)
  res.writeHead(404); res.end("Not found")
}).listen(3002, "127.0.0.1", () => console.log("Saged gifts listening on 127.0.0.1:3002"))
