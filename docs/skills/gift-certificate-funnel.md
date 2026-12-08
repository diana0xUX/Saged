# Skill — Gift certificate funnel (landing → Stripe → records → Meta ads)

_Last used: 2026-12-05 (handpan gift certificate, RU + UA, €30). Built page, checkout, ads and tests in one session._

## Problem

A new gift offer needs: a landing page that sells it, payment, records + alert when someone pays, ads that bring the right people, and proof the whole path works. Each piece has bitten us once; the ceramics gift (2 Dec) then sold nothing in its first 80 visits.

## Recipe

**1. Page — clone, don't invent.** Copy `gifts/index.html` (RU first, per Russian-first rule) to `gifts/<offer>/index.html`; fix relative paths (`../` → `../../`). Change: title/meta/og/canonical, hero, steps, package choices, FAQ, sticky label (keep it short: «Купить · 30 €» — the long one wraps on phones), `PRICES`, payload `product`, sessionStorage key, Pixel `content_name`. Keep the form short: recipient name, buyer name, buyer WhatsApp — certificate goes to the buyer's WhatsApp (`delivery: 'buyer'`). Asking for the recipient's contact and a delivery choice was too much on a phone (2026-12-08). Keep the validation and return-from-Stripe logic as is.

**2. DM-first, always (CLAUDE.md rule, offers ≤ €100).** «Написать в WhatsApp» equal to «Купить» in the hero (`.cta-row`), in the sticky bar (`.sticky__row`), and «Не уверены? Напишите…» under the pay button. Pre-filled structured message. The offer's contact person's number (handpan = Denis).

**3. Checkout server — extend, don't fork.** `infra/saged-gifts/server.js`: add a product constant (amount in cents, label, per-language `page` and Stripe item `name`), branch on `d.product` in `checkout`, set `product` in metadata, branch Money `Group`/`Source` and Gift-table type in `recordGift`, mark the Telegram alert. Before deploy: `diff` live vs repo (`ssh … cat /opt/saged-gifts/server.js`), `node --check`, back up the live file, `scp`, `systemctl restart saged-gifts`, `curl /gift/health`.

**4. Test the funnel before ads spend a cent.**
- API: POST `/gift/checkout` for every product × language, incl. the old ceramics ones (regression). Read the session (`expand[]=line_items`) — check item name, amount, `success_url`. Then `…/expire` every test session.
- Browser (live site): entry link/card → page with UTMs → images load → WhatsApp links carry «— Источник: …» → empty submit and short phone show errors → Stripe opens with the right item → «Вернуться» gives the cancel note with the form refilled → `?paid=1&p=…` shows the thank-you.
- Paid step without charging: on the server, sign a fake `checkout.session.completed` with `STRIPE_WEBHOOK_SECRET` (HMAC of `t.body`), POST to `127.0.0.1:3002/gift/webhook`, send it twice (must not duplicate), send it unsigned to the public URL (must be 400). Check the Money + Gift rows, then delete them (NocoDB v1 DELETE).
- Phone width: Chrome won't shrink below ~680 px; load the page in a 390 px `<iframe>` and check `scrollWidth === 390`.

**5. Ads.** See `meta-api-write-preflight.md` first. RU and UA separate campaigns; video with burned-in Russian captions = RU only (UA gets a still photo). Optimise for **LANDING_PAGE_VIEWS**, not LINK_CLICKS. Place manually without `facebook_reels_overlay` (14 clicks → 4 page loads on 1–5 Dec). Add Pixel `tracking_specs` to each ad. Create PAUSED; new ads need Diana's admin approval (error 2446984) before they run.

**6. Tracking.** Every page loads `assets/tracking.js` (directly or via `script.js`): consent banner, Pixel only after «Разрешить». Never paste a raw Pixel snippet into a page (tile-painting and Razom did, firing without consent).

## When it doesn't sell
Check in this order: enough visits (cold traffic ≈ 1–2 buyers per 100 page loads) → breakdown by placement/age/device → server log: any real `checkout created`? → is the WhatsApp path as visible as pay? → is the Pixel even seeing anyone (consent rate)?

## Closing the sale
- Unpaid checkouts expire after 1 h and send a Telegram «⏳ Не оплатили» alert with a WhatsApp follow-up link (server `abandonedAlert`). Use test names with «ТЕСТ» so tests don't alert.
- Deadlines on pages carry `data-until` and hide themselves after the date — never leave a false promise live.

## Anti-patterns
- Splitting €30 over 19 days into two €15 ad sets: Meta's minimum is ~€16 for that length → shorten the dates instead.
- Building paths with `'/ua/' in path` when paths have no leading slash (`ua/gifts/…`): the UA page got the RU depth and alt. Use `path.startswith('ua/')`.
- Writing a new Meta script without opening this folder's skills first (re-hit the `standard_enhancements` deprecation that was already documented).
