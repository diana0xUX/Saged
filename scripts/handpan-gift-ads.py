#!/usr/bin/env python3
"""
Handpan gift certificate ads — December 2026 (Diana, 2026-12-05).

Two campaigns, RU and UA kept separate (project rule), all created PAUSED.
Budget: €30 for the month in total → €15 lifetime per ad set, 6–20 Dec.
- RU: Diana's video (Russian captions) + Diana's text → saged.club/gifts/handpan/
- UA: still photo (no Russian captions) + Ukrainian text → saged.club/ua/gifts/handpan/

Locale IDs and the Valencia city key are verified against the API at runtime.
"""
import json, subprocess, sys, time
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parent.parent
env = {}
for line in (ROOT / ".env").read_text().splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, _, v = line.partition("="); env[k.strip()] = v.strip()
TOKEN, ACCOUNT, V = env["META_ACCESS_TOKEN"], env["META_AD_ACCOUNT_ID"], env["META_API_VERSION"]
G, GV = f"https://graph.facebook.com/{V}", f"https://graph-video.facebook.com/{V}"
PAGE_ID, IG_ID = "373458682506494", "17841428554040839"
VIDEO = Path.home() / "Downloads/Saged-Handpan-Holiday-Gift-RU.mp4"
THUMB = Path("/tmp/handpan-gift-thumb.jpg")
UA_IMAGE = ROOT / "assets/images/handpan-gift-hero.jpg"
START, END = "2026-12-06T00:00:00+0100", "2026-12-20T23:59:00+0100"   # Meta wants > €16 for 6–24 Dec, so 6–20 Dec
BUDGET_CENTS = 1500
OUT = ROOT / "data/raw/handpan-gift-ads-2026-12.json"

RU_TEXT = """Подарите близким не вещь, а новое впечатление ✨

Подарочный сертификат на пробное занятие по игре на хэндпане — возможность познакомиться с удивительным инструментом, почувствовать его мягкое звучание и сыграть свою первую мелодию.

Музыкальный опыт не нужен. Инструменты предоставляем.

• 90 минут погружения в музыку
• Стоимость — 30 €
• SAGED CLUB, исторический центр Валенсии

Подарите вдохновение в эти праздники.

Купить подарочный сертификат можно по ссылке."""

UA_TEXT = """Подаруйте близьким не річ, а нове враження ✨

Подарунковий сертифікат на пробне заняття з гри на хендпані — можливість познайомитися з дивовижним інструментом, відчути його м’яке звучання і зіграти свою першу мелодію.

Музичний досвід не потрібен. Інструменти надаємо.

• 90 хвилин занурення в музику
• Вартість — 30 €
• SAGED CLUB, історичний центр Валенсії

Подаруйте натхнення в ці свята.

Купити подарунковий сертифікат можна за посиланням."""

SETS = {
    "RU": dict(locale_name="Russian", locale_id=17, link="https://saged.club/gifts/handpan/",
               title="Подарочный сертификат на хэндпан", desc="Пробное занятие · 90 минут · 30 €",
               text=RU_TEXT, utm="ru-handpan-video"),
    "UA": dict(locale_name="Ukrainian", locale_id=52, link="https://saged.club/ua/gifts/handpan/",
               title="Подарунковий сертифікат на хендпан", desc="Пробне заняття · 90 хвилин · 30 €",
               text=UA_TEXT, utm="ua-handpan-photo"),
}


def call(method, path, base=G, **data):
    data["access_token"] = TOKEN
    r = requests.request(method, f"{base}/{path}", data=data if method == "POST" else None,
                         params=data if method == "GET" else None, timeout=300)
    d = r.json()
    if "error" in d:
        sys.exit(f"API error on {path}: {json.dumps(d['error'], ensure_ascii=False)[:700]}")
    return d


def verify_locale(name, expected):
    for item in call("GET", "search", type="adlocale", q=name)["data"]:
        if item["key"] == expected and item["name"].lower().startswith(name.lower()):
            print(f"  ✓ locale {expected} = {item['name']}"); return expected
    sys.exit(f"locale check failed: {name} is not {expected}")


def verify_valencia():
    for c in call("GET", "search", type="adgeolocation", q="Valencia", location_types='["city"]')["data"]:
        if c["key"] == "699854" and c.get("country_code") == "ES":
            print(f"  ✓ city 699854 = {c['name']}, {c.get('region')}, ES"); return
    sys.exit("Valencia city key check failed")


def main():
    print("── Verify targeting IDs")
    verify_valencia()
    for s in SETS.values():
        verify_locale(s["locale_name"], s["locale_id"])

    print("── Upload media")
    import os
    reuse = os.environ.get("REUSE")   # "video_id,thumb_hash,ua_hash" from an earlier run
    if reuse:
        video_id, thumb_hash, ua_hash = reuse.split(",")
        print(f"  reusing video {video_id}, thumbnail {thumb_hash}, UA photo {ua_hash}")
    else:
        video_id, thumb_hash, ua_hash = upload_media()
    run_sets(video_id, thumb_hash, ua_hash)


def upload_media():
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "13", "-i", str(VIDEO), "-frames:v", "1", "-q:v", "3", str(THUMB)], check=True)
    def img_hash(p):
        with open(p, "rb") as f:
            r = requests.post(f"{G}/{ACCOUNT}/adimages", data={"access_token": TOKEN}, files={"filename": f}, timeout=120).json()
        if "error" in r: sys.exit(f"image upload: {r['error']}")
        return next(iter(r["images"].values()))["hash"]
    thumb_hash, ua_hash = img_hash(THUMB), img_hash(UA_IMAGE)
    print(f"  ✓ thumbnail {thumb_hash}, UA photo {ua_hash}")
    with open(VIDEO, "rb") as f:
        r = requests.post(f"{GV}/{ACCOUNT}/advideos", data={"access_token": TOKEN, "name": "Handpan gift · RU · Dec 2026"},
                          files={"source": (VIDEO.name, f, "video/mp4")}, timeout=600).json()
    if "error" in r: sys.exit(f"video upload: {r['error']}")
    video_id = r["id"]; print(f"  ✓ video {video_id}")
    for _ in range(30):
        st = call("GET", video_id, fields="status")["status"]["video_status"]
        if st == "ready": break
        time.sleep(10)
    print(f"  video status: {st}")
    return video_id, thumb_hash, ua_hash


def dof_spec():
    """Every Advantage+ creative feature switched off, copied from the ceramics gift creative."""
    spec = call("GET", "1141185688881513", fields="degrees_of_freedom_spec")["degrees_of_freedom_spec"]
    return {"creative_features_spec": spec["creative_features_spec"]}


def run_sets(video_id, thumb_hash, ua_hash):
    out = {"video_id": video_id, "thumb_hash": thumb_hash, "ua_image_hash": ua_hash}
    for lang, s in SETS.items():
        print(f"── {lang}")
        camp = call("POST", f"{ACCOUNT}/campaigns", name=f"Saged · Handpan gift · {lang} · Traffic · Dec 2026",
                    objective="OUTCOME_TRAFFIC", status="PAUSED", special_ad_categories="[]",
                    is_adset_budget_sharing_enabled="false")["id"]
        targeting = {
            "age_min": 25, "age_max": 54,
            "geo_locations": {"cities": [{"key": "699854", "radius": 17, "distance_unit": "kilometer"}], "location_types": ["home"]},
            "locales": [s["locale_id"]],
            "publisher_platforms": ["facebook", "instagram"],
            "targeting_automation": {"advantage_audience": 0},
        }
        adset = call("POST", f"{ACCOUNT}/adsets", name=f"Handpan gift · {lang} · Valencia 17km · 25–54 · €15",
                     campaign_id=camp, status="PAUSED", lifetime_budget=str(BUDGET_CENTS),
                     start_time=START, end_time=END, billing_event="IMPRESSIONS", optimization_goal="LINK_CLICKS",
                     bid_strategy="LOWEST_COST_WITHOUT_CAP", destination_type="WEBSITE",
                     targeting=json.dumps(targeting))["id"]
        cta = {"type": "ORDER_NOW", "value": {"link": s["link"]}}
        if lang == "RU":
            story = {"page_id": PAGE_ID, "instagram_user_id": IG_ID,
                     "video_data": {"video_id": video_id, "image_hash": thumb_hash, "title": s["title"],
                                    "message": s["text"], "link_description": s["desc"], "call_to_action": cta}}
        else:
            story = {"page_id": PAGE_ID, "instagram_user_id": IG_ID,
                     "link_data": {"image_hash": ua_hash, "link": s["link"], "name": s["title"],
                                   "message": s["text"], "description": s["desc"], "call_to_action": cta}}
        creative = call("POST", f"{ACCOUNT}/adcreatives", name=f"Handpan gift · {lang} · Dec 2026",
                        object_story_spec=json.dumps(story, ensure_ascii=False),
                        url_tags=f"utm_source=meta&utm_medium=paid&utm_campaign=handpan-gift&utm_content={s['utm']}",
                        degrees_of_freedom_spec=json.dumps(dof_spec()))["id"]
        ad = call("POST", f"{ACCOUNT}/ads", name=f"Handpan gift · {lang} · Dec 2026", adset_id=adset,
                  creative=json.dumps({"creative_id": creative}), status="PAUSED")["id"]
        print(f"  ✓ campaign {camp} · ad set {adset} · creative {creative} · ad {ad}")
        out[lang] = {"campaign": camp, "adset": adset, "creative": creative, "ad": ad}

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=2))
    print(f"All created PAUSED. IDs saved to {OUT}")


if __name__ == "__main__":
    main()
