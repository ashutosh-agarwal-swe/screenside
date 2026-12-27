#!/usr/bin/env python3
"""Checks the live site from outside.  python3 source/tools/monitor.py [--quick] [https://screenside.ca]

Is it up, is it the page that was published, is the certificate good, and is the mail and DNS set-up intact?
--quick leaves out the fingerprint: that means downloading the whole page, 22 MB, and GitHub Pages has a soft limit of 100 GB a month.
Ends with an error if anything is wrong. Python 3.9+ and nothing else.
"""
import datetime, gzip, hashlib, json, pathlib, socket, ssl, sys, time, urllib.error, urllib.parse, urllib.request

root = pathlib.Path(__file__).resolve().parents[2]
HOST = (root / "CNAME").read_text(encoding="utf-8").strip()
ARGS = [a for a in sys.argv[1:] if a != "--quick"]
QUICK = "--quick" in sys.argv[1:]
BASE = (ARGS[0] if ARGS else f"https://{HOST}").rstrip("/")
MAIL_DOMAIN = json.loads((root / "source/site.json").read_text(encoding="utf-8"))["mail"][1]
LIVE = BASE == f"https://{HOST}"
problems = []


def unzipped(r):
    body = r.read()
    return gzip.decompress(body) if r.headers.get("content-encoding") == "gzip" else body


def get(url, tries=3):
    """(status, body, seconds to the first byte); tries again, since one lost connection is not an outage"""
    for left in range(tries - 1, -1, -1):
        t = time.monotonic()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"accept-encoding": "gzip", "user-agent": "screenside-monitor"}), timeout=60) as r:
                wait = time.monotonic() - t
                return r.status, unzipped(r), wait
        except urllib.error.HTTPError as e:   # the 404 page comes compressed as well
            return e.code, unzipped(e), time.monotonic() - t
        except OSError:
            if not left:
                raise
            time.sleep(15 if LIVE else 0)


def check(name, fn):
    try:
        text, ok = fn(), True
    except Exception as e:   # any failure is a finding here, whatever its kind
        text, ok = f"{type(e).__name__}: {e}", False
        problems.append(name)
    print(f"{'ok  ' if ok else 'FAIL'}  {name}: {text}")


def need(ok, text):
    if not ok:
        raise RuntimeError(text)


def page_is_genuine():
    """The page must match the fingerprint published beside it, and that must be one from this repository. A release takes some minutes to
    reach every server, so a mismatch is looked at again before it counts."""
    for i in range(4):
        _, sums, _ = get(f"{BASE}/SHA256SUMS")
        status, body, wait = get(f"{BASE}/")
        have, said, repo = hashlib.sha256(body).hexdigest(), sums.decode().split()[0], (root / "SHA256SUMS").read_text().split()[0]
        if status == 200 and have == said == repo:
            need(wait < 5, f"right page, but {wait:.1f} s to the first byte")
            fr_said = next(line.split()[0] for line in sums.decode().splitlines() if line.endswith(" fr/index.html"))
            status, french, _ = get(f"{BASE}/fr/")
            need(status == 200 and hashlib.sha256(french).hexdigest() == fr_said, f"/fr/ answers {status} and does not match its fingerprint")
            return f"{have[:16]}…, and the French one too, {len(body) / 1e6:.1f} MB, first byte after {wait * 1000:.0f} ms"
        if i < 3 and LIVE:
            time.sleep(90)
    raise RuntimeError(f"status {status}; served {have}, SHA256SUMS online says {said}, the repository says {repo}")


def page_answers():
    t = time.monotonic()
    with urllib.request.urlopen(urllib.request.Request(f"{BASE}/", method="HEAD", headers={"accept-encoding": "gzip"}), timeout=60) as r:
        need(r.status == 200, f"answers {r.status}")
    wait = time.monotonic() - t
    with urllib.request.urlopen(urllib.request.Request(f"{BASE}/fr/", method="HEAD", headers={"accept-encoding": "gzip"}), timeout=60) as r:
        need(r.status == 200, f"/fr/ answers {r.status}")
    return f"answers after {wait * 1000:.0f} ms, and so does the French one (fingerprint not checked in a quick run)"


def pages():
    for p in ("about/", "privacy/", "terms/", "merge/", "fr/about/", "fr/merge/", "sitemap.xml", "robots.txt", "og.png", "og-fr.png", "favicon.ico"):
        status, body, _ = get(f"{BASE}/{p}")
        need(status == 200 and body, f"/{p} answers {status}")
    status, body, _ = get(f"{BASE}/no-such-page-{int(time.time())}")
    need(status == 404 and b"This page does not exist" in body, f"a missing page answers {status} without our own 404 page")
    return "all there, and a missing one gives our own 404"


def security_txt():
    _, body, _ = get(f"{BASE}/.well-known/security.txt")
    line = next(x for x in body.decode().splitlines() if x.startswith("Expires: "))
    left = (datetime.datetime.fromisoformat(line[9:].replace("Z", "+00:00")) - datetime.datetime.now(datetime.timezone.utc)).days
    need(left > 30, f"expires in {left} days: set a new date in source/site.json, build and release")
    return f"valid for {left} more days"


def certificate():
    ctx = ssl.create_default_context()
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    with socket.create_connection((HOST, 443), timeout=30) as raw, ctx.wrap_socket(raw, server_hostname=HOST) as s:
        until = ssl.cert_time_to_seconds(s.getpeercert()["notAfter"])
    left = int((until - time.time()) / 86400)
    need(left > 14, f"expires in {left} days and has not been renewed")
    return f"valid for {left} more days"


def redirects():
    for url in (f"http://{HOST}/", f"https://www.{HOST}/"):
        with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=60) as r:
            need(r.url == f"https://{HOST}/", f"{url} leads to {r.url}")
    return "http and www lead to the https address"


def dns(name, kind="TXT"):
    with urllib.request.urlopen(f"https://dns.google/resolve?{urllib.parse.urlencode({'name': name, 'type': kind})}", timeout=30) as r:
        return [a["data"].strip('"') for a in json.load(r).get("Answer", [])]


def mail_records():
    need("v=spf1 -all" in dns(HOST), f"{HOST} no longer says that it sends no mail (SPF)")
    need(any("p=reject" in x for x in dns(f"_dmarc.{HOST}")), f"{HOST} no longer rejects forged mail (DMARC)")
    need(any(x.startswith("v=spf1") for x in dns(MAIL_DOMAIN)), f"{MAIL_DOMAIN} has no SPF record")
    policy = next((x for x in dns(f"_dmarc.{MAIL_DOMAIN}") if x.startswith("v=DMARC1")), "")
    need(policy, f"{MAIL_DOMAIN} has no DMARC record")
    return f"SPF and DMARC in place" + (f". Advice: {MAIL_DOMAIN} still has p=none, which blocks nothing" if "p=none" in policy else "")


check("page", page_answers if QUICK else page_is_genuine)
check("other pages", pages)
check("security.txt", security_txt)
if LIVE:
    check("certificate", certificate)
    check("redirects", redirects)
    check("mail records", mail_records)
print(f"\n{len(problems)} problem(s): {', '.join(problems)}" if problems else "\nAll checks passed")
sys.exit(1 if problems else 0)
