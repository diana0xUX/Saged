#!/usr/bin/env python3
"""
Morning Meta ads report → Diana's Telegram, every day at 08:00 Madrid (2026-12-09).

Runs on the Hetzner server (systemd timer saged-ads-report.timer), because GitHub's
scheduled runs arrived 7–12 hours late. Standard library only.
Secrets: /etc/saged-ads-report.env (META_ACCESS_TOKEN, META_AD_ACCOUNT_ID, META_PIXEL_ID,
META_API_VERSION, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID). Read-only on Meta.

  python3 report.py          # send to Telegram
  python3 report.py --print  # just print
"""
import json, os, subprocess, sys, time, urllib.parse, urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

MONTHLY_BUDGET = 150
TZ = ZoneInfo("Europe/Madrid")
E = os.environ
G = f"https://graph.facebook.com/{E.get('META_API_VERSION', 'v26.0')}"


def get(path, **params):
    params["access_token"] = E["META_ACCESS_TOKEN"]
    url = f"{G}/{path}?{urllib.parse.urlencode(params)}"
    with urllib.request.urlopen(url, timeout=60) as r:
        return json.load(r)


def all_pages(path, **params):
    out, d = [], get(path, **params)
    while True:
        out += d.get("data", [])
        nxt = d.get("paging", {}).get("next")
        if not nxt: return out
        with urllib.request.urlopen(nxt, timeout=60) as r: d = json.load(r)


def act(row, kind):
    return int(float(next((a["value"] for a in row.get("actions", []) if a["action_type"] == kind), 0)))


def short(name):
    for cut in (" · Traffic", " · Dec 2026", " · 2026"):
        name = name.replace(cut, "")
    return name.replace("Saged · ", "")[:38]


def build():
    acct = E["META_AD_ACCOUNT_ID"]
    now = datetime.now(TZ)
    yday = (now - timedelta(days=1)).date()

    rows = all_pages(f"{acct}/insights", level="campaign", date_preset="yesterday",
                     fields="campaign_id,campaign_name,spend,inline_link_clicks,actions")
    month = all_pages(f"{acct}/insights", date_preset="this_month", fields="spend")
    month_spend = float(month[0]["spend"]) if month else 0.0

    lines = [f"📊 Meta ads · {yday:%a %d %b}"]
    total = visits_total = 0
    rows.sort(key=lambda r: -float(r.get("spend", 0)))
    for r in rows:
        spend = float(r.get("spend", 0))
        if spend < 0.01: continue
        visits = act(r, "landing_page_view")
        dms = act(r, "onsite_conversion.messaging_conversation_started_7d")
        total += spend; visits_total += visits
        per = f" · €{spend / visits:.2f}/visit" if visits else ""
        extra = f" · {dms} chats" if dms else ""
        lines.append(f"• {short(r['campaign_name'])}: €{spend:.2f} · {visits} page visits{per}{extra}")
    if not rows or total == 0:
        lines.append("• No ads spent anything yesterday.")
    else:
        lines.append(f"Total yesterday: €{total:.2f} · {visits_total} page visits")
    lines.append(f"December so far: €{month_spend:.0f} of €{MONTHLY_BUDGET}")

    # Pixel: only visitors who said yes to cookies are counted.
    start = int(datetime(yday.year, yday.month, yday.day, tzinfo=TZ).timestamp())
    try:
        px = get(f"{E['META_PIXEL_ID']}/stats", aggregation="event", start_time=start, end_time=start + 86400)
        ev = {}
        for b in px.get("data", []):
            for d in b.get("data", []): ev[d["value"]] = ev.get(d["value"], 0) + d["count"]
        lines.append(f"\nOn the site (cookie-yes visitors only): {ev.get('Contact', 0)} WhatsApp/Telegram taps · "
                     f"{ev.get('InitiateCheckout', 0)} pressed a pay button · {ev.get('Purchase', 0)} paid")
    except Exception as e:
        lines.append(f"\n(Pixel numbers unavailable: {e})")

    # Gift certificates, straight from the checkout server's own log.
    try:
        since, until = f"{yday} 00:00", f"{yday + timedelta(days=1)} 00:00"
        log = subprocess.run(["journalctl", "-u", "saged-gifts", "--since", since, "--until", until,
                              "--no-pager", "-o", "cat"], capture_output=True, text=True, timeout=30,
                             env={**os.environ, "TZ": "Europe/Madrid"}).stdout
        started = log.count("checkout created")
        tests = log.count("expired test")
        paid = sum(1 for l in log.splitlines() if "gift recorded cs_live_" in l)
        lines.append(f"Gift certificates: {max(started - tests, 0)} opened payment · {paid} paid")
    except Exception:
        pass

    # Since start: every campaign that is running now, over its whole life.
    try:
        live = all_pages(f"{acct}/campaigns", fields="id,name,start_time", effective_status='["ACTIVE"]')
        if live:
            lines.append("\nSince start (running ads):")
            t_spend = t_visits = 0
            first = None
            for c in live:
                d = (get(f"{c['id']}/insights", date_preset="maximum",
                         fields="spend,inline_link_clicks,actions").get("data") or [{}])[0]
                spend, visits = float(d.get("spend", 0)), act(d, "landing_page_view")
                if spend < 0.01: continue   # switched on but never ran (e.g. "Parent")
                t_spend += spend; t_visits += visits
                st = datetime.strptime(c["start_time"], "%Y-%m-%dT%H:%M:%S%z").astimezone(TZ)
                first = min(first, st) if first else st
                per = f" · €{spend / visits:.2f}/visit" if visits else ""
                lines.append(f"• {short(c['name'])} (from {st:%d %b}): €{spend:.2f} · {visits} page visits{per}")
            if not first: raise LookupError("no running ad has spent yet")
            lines.append(f"Total since start: €{t_spend:.2f} · {t_visits} page visits")
            log = subprocess.run(["journalctl", "-u", "saged-gifts", "--since", f"{first:%Y-%m-%d} 00:00",
                                  "--no-pager", "-o", "cat"], capture_output=True, text=True, timeout=60,
                                 env={**os.environ, "TZ": "Europe/Madrid"}).stdout
            sold = sum(1 for l in log.splitlines() if "gift recorded cs_live_" in l)   # cs_test_ = my test runs
            lines.append(f"Gift certificates sold since {first:%d %b}: {sold}")
    except LookupError:
        lines.pop()   # drop the empty "Since start" heading
    except Exception as e:
        lines.append(f"(Since-start numbers unavailable: {e})")

    # Anything that needs Diana.
    problems = []
    for ad in all_pages(f"{acct}/ads", fields="name,effective_status,configured_status",
                        effective_status='["DISAPPROVED","WITH_ISSUES","PENDING_REVIEW","PENDING_BILLING_INFO"]'):
        if ad.get("configured_status") == "ACTIVE":
            problems.append(f"⚠️ {short(ad['name'])}: {ad['effective_status'].replace('_', ' ').lower()}")
    soon = now + timedelta(days=3)
    for s in all_pages(f"{acct}/adsets", fields="name,end_time,effective_status", effective_status='["ACTIVE"]'):
        if s.get("end_time"):
            end = datetime.strptime(s["end_time"], "%Y-%m-%dT%H:%M:%S%z")
            if now < end <= soon:
                problems.append(f"⏰ {short(s['name'])} ends {end.astimezone(TZ):%a %d %b}")
    if month_spend > MONTHLY_BUDGET:
        problems.append(f"💸 Over the €{MONTHLY_BUDGET} monthly budget")
    if problems:
        lines.append("\nNeeds a look:\n" + "\n".join(problems))
    return "\n".join(lines)


def send(text):
    data = urllib.parse.urlencode({"chat_id": E["TELEGRAM_CHAT_ID"], "text": text,
                                   "disable_web_page_preview": "true"}).encode()
    urllib.request.urlopen(f"https://api.telegram.org/bot{E['TELEGRAM_BOT_TOKEN']}/sendMessage", data, timeout=30)


if __name__ == "__main__":
    for attempt in range(3):
        try:
            text = build(); break
        except Exception as e:
            err = e; time.sleep(60)
    else:
        text = f"📊 Meta ads report failed this morning: {err}"
    if "--print" in sys.argv: print(text)
    else: send(text)
