# Security policy

## Report a problem

Email **founder@joinscreenside.com** with "Security" in the subject, or use **Report a vulnerability** under this repository's Security tab. Please do not open a public issue first.

Say what you found, how to repeat it, and which browser you used. A sample file helps, as long as it holds nothing private. You will get an answer within five working days, and a fix or a plan within 30 days for anything serious. You are welcome to publish once a fix is out, and will be credited if you like. Good-faith research on your own copy or your own files will not lead to legal action. There is no bug bounty.

Only the current version at https://screenside.ca is supported.

## What counts

The promise is that the page never sends out a visitor's file. So these matter most:

- a way for the page, or a file opened in it, to send data anywhere without a click
- a file that runs code in the page
- redacted, sanitized or removed content that is still in the saved file
- protection that is weaker than stated (AES-256, revision 6)
- a way to change the published page without changing the public source

## How it is built to hold

| Layer | What it does | What it does not do |
|---|---|---|
| Content Security Policy | Only two scripts, named by hash, and scripts made in memory can run. The page's code cannot open connections, load images, frames or fonts from elsewhere, or submit forms. | It does not govern WebRTC, new windows or leaving the page. |
| `source/src/early.js` | Removes WebRTC, WebTransport and `window.open` first. In browsers with the Navigation API, blocks leaving for another site without a click. | Code already running in the page could still try to leave it in browsers without that API. |
| Workers for risky work | Ghostscript, text recognition and user-written patterns run in throwaway workers with time limits. Ghostscript's worker also gives up network and storage functions. | |
| Limits | Archives, images, streams and page lists have size caps. | |
| Pinned libraries | `build.py` stops if a bundled file differs from its SHA-256. | It does not make an old library new. |
| Published fingerprint | `SHA256SUMS`, checked four times a day against the live site by `monitor.yml`. | |

GitHub Pages cannot send security headers. `X-Content-Type-Options`, `Strict-Transport-Security` and `frame-ancestors` would need a proxy such as Cloudflare in front. The page refuses to run in a frame by script instead.

## Bundled software

The libraries and their versions are listed in [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md). They are checked against published advisories before each release. If you know of a flaw in one of them that can be reached through this site, please report it as above.
