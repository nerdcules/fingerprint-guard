# Fingerprint Guard

A Chromium extension (Chrome, Brave, Edge, Chromium, Vivaldi) that:

1. **Detects** device fingerprinting as it happens: canvas, WebGL/GPU, audio, font probing, camera/mic lists, permission states, CPU/memory, OS version, battery, screen and WebRTC.
2. **Explains** it: a 0–100 score, which script did it (first or third party, and whether it's on a public fingerprinter list), and which hosts received data straight after the probing.
3. **Protects** you on sites you haven't trusted. It blurs canvas, audio and font readings and returns common, generic values for GPU, CPU, memory, OS version, devices and permissions. The blurring stays stable on a site for the session but differs on every other site.
4. **Blocks** known fingerprinting domains from Disconnect's list (the one Firefox uses), plus your own list and any trackers it learns about itself.
5. **Stops retargeting**. It does four things:
   - It blocks the ad "pixels" shops embed for Meta, Google, TikTok, Microsoft, LinkedIn, Pinterest, Snapchat, X, Reddit, Amazon and Criteo. Their own sites still work.
   - It blocks around 2,700 ad-network domains.
   - It removes click IDs (`fbclid`, `gclid`, `ttclid`, `msclkid` and others) from links before the page loads.
   - It turns off third-party cookies.
6. **Dashboard**: exposure per day, worst sites, trackers following you across sites, where your data went, list and update status.
7. **Updates itself**: tracker lists refresh daily, and new code arrives from your GitHub repo through a small updater on your machine.

## Setup (once)

### 1. Put it on GitHub

```bash
cd fingerprint-guard
git init -b main && git add . && git commit -m "Fingerprint Guard v0.2.0"
gh repo create nerdcules/fingerprint-guard --public --source . --push
```

If you use a different repo name, set it in **Settings → Updates**. The repo needs to be public for the extension's "new version available" check and for your own list. The updater itself also works with a private repo if git has your credentials.

### 2. Install from a clone

Clone into a folder you'll keep, then load that folder:

```bash
git clone https://github.com/nerdcules/fingerprint-guard ~/apps/fingerprint-guard
```

Open `brave://extensions` or `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the clone. Pin the shield icon.

Keep Developer mode on. Chrome disables unpacked extensions that reload themselves while it's off.

### 3. Turn on automatic code updates

Linux / Omarchy (a systemd user timer, no root needed):

```bash
~/apps/fingerprint-guard/updater/install-linux.sh
```

Windows (a scheduled task for the current user):

```powershell
powershell -ExecutionPolicy Bypass -File .\updater\install-windows.ps1
```

This runs `updater\fpg-update.ps1` at logon and every hour, and logs to `%LOCALAPPDATA%\FingerprintGuard\update.log`. To update straight away: `Start-ScheduledTask -TaskName FingerprintGuardUpdate`.

## How updating works

```mermaid
flowchart LR
  Dev["You push a new version<br/>(bump manifest version)"] --> GH[("GitHub repo")]
  GH -- "hourly: git fetch + fast-forward<br/>updater/fpg-update.sh" --> Disk["Extension folder<br/>on your machine"]
  Disk -- "every 15 min: reads manifest.json<br/>from its own folder" --> Ext["Extension"]
  Ext -- "newer on disk → chrome.runtime.reload()" --> Ext
  GH -. "every 6h: version check<br/>(dashboard banner)" .-> Ext
  DC[("Disconnect list")] -- "daily" --> Ext
  GH -- "daily: lists/fingerprinters.json" --> Ext
```

- **Code**: browsers never update an unpacked extension themselves. The updater does a fast-forward-only `git` pull. The extension reads its own `manifest.json` from disk, sees the newer version, and reloads itself onto it; settings and history are kept. Releasing is just: bump `version` in `manifest.json`, commit, push.
- **Safety**: the updater never merges or overwrites local commits. Set `FPG_REQUIRE_SIGNED=1` (in the systemd unit's `Environment=` line) to refuse any commit that isn't signed by a key git trusts. That's worth doing, because this extension can see every page.
- **Tracker lists**: Disconnect's fingerprinting categories are fetched daily, with a bundled snapshot for first run or offline use. Add your own domains to `lists/fingerprinters.json` in your repo; they're picked up daily and blocked.

## Ad tracking and retargeting

Ads follow you from shop to shop through three things. Each one is handled here:

| How you're tracked | What Fingerprint Guard does |
|---|---|
| A shop's product page loads a pixel (`facebook.com/tr`, `googleadservices.com`, `analytics.tiktok.com`…) that reports your visit to the ad platform. | Blocks those endpoints whenever another site loads them. Blocking only the tracking endpoints keeps Facebook logins, YouTube embeds and TikTok videos working. |
| An ad link carries a per-click ID (`?fbclid=…`, `?gclid=…`) tying your visit back to the ad and to you. | Removes it with a browser redirect before the page loads. The popup shows which IDs were removed. Optionally removes `utm_` campaign tags too. |
| Ad networks read the same third-party cookie on every site. | Blocks the ad networks on Disconnect's advertising list and turns third-party cookies off. A platform that also serves normal content, such as TikTok, Snapchat or Disqus, is never blocked as a whole domain. |

If a site breaks, either:
- click **Trust** in the popup (that site is then left alone entirely), or
- add the blocked domain under **Settings → Always allow these domains**.

The popup shows what was stopped on each page. The dashboard totals it by company.

## Releasing

```bash
./release.sh            # patch: 0.2.0 → 0.2.1   (also: minor, major, or an exact x.y.z)
```

On Windows, use `.\release.ps1`. The script checks that you're on an up-to-date, clean `main`. It bumps `manifest.json`, runs the checks and unit tests, commits, tags `vX.Y.Z` and pushes. Then GitHub Actions takes over:

```mermaid
flowchart LR
  R["./release.sh"] --> T["tag vX.Y.Z"]
  T --> CI["CI: static checks · unit tests · updater tests (Linux + Windows) · end-to-end in Chrome"]
  CI --> GR["GitHub Release + zip"]
  GR --> U["Your machines: updater pulls the tag → extension reloads"]
  GR -. "optional" .-> E["Edge Add-ons"]
  GR -. "optional" .-> C["Chrome Web Store"]
```

- **CI** runs on every push and pull request: `.github/workflows/ci.yml`.
- **A release** only happens if CI passes on the tag and the tag matches `manifest.json`: `.github/workflows/release.yml`.
- **The updater's default channel is `release`.** Your browser only ever moves to a tagged version that passed CI; commits on `main` are ignored. To follow every commit instead, set `FPG_CHANNEL=main` (Linux) or pass `-Channel main` (Windows), and choose "Every commit" in Settings.
- **To sign releases**, run `git config tag.gpgSign true`, then set `FPG_REQUIRE_SIGNED=1` on the updater.

### Optional: store publishing

Releases can also go to the stores automatically. This is off until you configure it. The first submission to each store must be made by hand.

- **Edge Add-ons**, which also reaches Edge on Android:
  1. Submit once in Partner Center.
  2. Under Publish API, create API credentials.
  3. In the GitHub repo, set the variable `EDGE_PRODUCT_ID` and the secrets `EDGE_CLIENT_ID` and `EDGE_API_KEY`.
- **Chrome Web Store**: set the variable `CHROME_EXTENSION_ID` and the secrets `CHROME_CLIENT_ID`, `CHROME_CLIENT_SECRET` and `CHROME_REFRESH_TOKEN`.

Both jobs run in a `stores` environment, so you can require approval before anything is published (Settings → Environments → `stores` → Required reviewers).

## Using it

- **Popup**: the score, the reasons, the scripts and the data destinations for the current page, plus a per-site mode:
  - **Protect** (the default) blurs values.
  - **Trust** reports only. Use it for sites whose login or payment breaks, such as GOV.UK One Login or banks. Trusted sites are also exempt from blocking.
  - **Default** follows the global setting.

  Reload the page after changing mode.
- **Dashboard**: open it from the popup. Choose 7, 30 or 90 days. Hover any bar for details; the daily chart has a table view. You can block a tracker straight from the list.
- **Settings**:
  - default mode
  - list blocking (invasive / all / off)
  - auto-block for learned trackers, and its threshold
  - WebRTC local-IP leak protection
  - update repo and branch, and auto-reload
  - per-site overrides, learned trackers and blocked domains

History is kept on your device only, for up to 90 days or 5,000 pages. It stores sites, not full URLs. You can export or clear it from the dashboard.

## Architecture

```mermaid
flowchart LR
  subgraph Page["Web page (each frame)"]
    S["8 random seed files + flag-protect/observe.js"] --> I["injected.js<br/>(MAIN world, document_start)"]
    P["Page scripts"] -- "canvas, WebGL, audio…" --> I
  end
  I -- "batched events" --> B["bridge.js"] --> SW
  subgraph SW["Service worker"]
    E["score.js · classify · explain"]
    N["webRequest: data after probing"]
    L["lists.js · learner → DNR block rules"]
    H["history.js"]
    U["updater.js"]
  end
  SW --> UI["Popup · badge · dashboard · settings"]
```

## Tests

- `npm run check`: manifest, referenced files, syntax, bundled data.
- `npm test`: scoring, classification, destinations, domains, list parsing and matching, version compare, history aggregation.
- `bash test/updater.test.sh` and `test\updater.test.ps1`: updater channels, no downgrades, signature checks, never overwriting local commits. On Windows it also tests the scheduled task.
- `npm run test:e2e`: loads the extension in real Chrome and checks protection, trust mode, scoring, history, blocking rules and the pages.
- End-to-end in Chrome 158:
  - Protect mode changed fingerprint values; the hash was stable per site and different across sites; Trust gave the real values back.
  - Visits were recorded in history, and the 377-domain list block rule was installed.
  - Self-update: running v0.2.9 → updater pulled v0.3.0 → the extension detected it on disk → reloaded → running v0.3.0, enabled, no errors.
  - The dashboard rendered in light and dark mode, with working tooltips.

## Security

See [SECURITY.md](SECURITY.md) for the threat model, the mitigations and the automated checks: security lint, `npm audit`, CodeQL, zizmor, shellcheck, PSScriptAnalyzer and end-to-end attack tests. Releases are blocked unless all of them pass.

## Limits

- **Server-side conversion APIs** (Meta Conversions API, Google enhanced conversions) send your purchase from the shop's server straight to the ad platform. Your browser never sees them. Only giving shops an email alias helps there.
- **First-party tracking** isn't covered. Neither are trackers renamed to look like part of the shop's own site (CNAME cloaking). A DNS blocker that unmasks CNAMEs, such as AdGuard Home or NextDNS, catches more of these.

- First-party fraud fingerprinting (e.g. GOV.UK One Login) can be blurred, not cleanly blocked. Use Trust if a login breaks.
- DOM-based font probing (`offsetWidth` on hidden spans) isn't intercepted. In Protect mode, canvas font probes see every font as installed.
- Server-side signals (IP address, TLS/HTTP fingerprints) are beyond any extension.
- Determined scripts can detect that values are blurred. That tells them you use a privacy tool, not who you are.
- Domain grouping uses a short built-in suffix list, not the full Public Suffix List.
- Disconnect's list is licensed CC BY-NC-SA 4.0: fine for personal use; keep the attribution if you redistribute.
