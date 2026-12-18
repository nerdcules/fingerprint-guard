# Security

## Reporting a vulnerability

Please use **GitHub → Security → Report a vulnerability** (private reporting) rather than a public issue.

## Threat model

Fingerprint Guard runs on every page, with access to all sites. It therefore treats everything outside its own extension pages as untrusted.

| Boundary | What could go wrong | Mitigation |
|---|---|---|
| **Web pages → extension** | A page forges fingerprinting events to poison the score, the history or the learned trackers, or to get a legitimate domain auto-blocked. | The bridge accepts only bounded JSON. The service worker accepts only the 27 known API names with their exact categories, clamps all numbers, and accepts `inline:` attributions only for the sending frame's own origin. A script only counts towards learning, auto-blocking or history if `webRequest` saw the tab actually load it. A page's mode is taken from the extension's own settings, never from the page. |
| **Content scripts → service worker** | A compromised renderer sends privileged commands (change modes, block domains, reload). | Privileged messages are accepted only from the extension's own pages (popup, dashboard, settings); content scripts can only send `fp-events`. There is no `externally_connectable` and there are no `web_accessible_resources`. |
| **Network → extension** | A tampered or broken list injects bad domains, breaks the blocking rules, or bloats storage. | Each domain must match a strict hostname pattern; lists are deduplicated and capped at 10,000. Versions must be `x.y.z`, and links must be `https://github.com/…`. Repo and branch settings are validated before they go into URLs. |
| **Extension pages** | Script injection through displayed data (site names, hosts, script URLs). | Everything is rendered with `textContent` and DOM APIs. Lint fails on `innerHTML`-style sinks, `eval` and `new Function`. A strict Content Security Policy is set (`script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`), and `connect-src` allows only GitHub. |
| **Ad-tracking rules** | A bad list entry or a rejected rule silently switches blocking off, or a redirect rule breaks navigation. | List domains are validated and capped. Platforms that also serve normal content are never blocked wholesale. Rules are installed one by one if a batch is rejected, and any skipped rules are shown on the dashboard. Click-ID redirects only remove known parameter names; matching is case-sensitive and split into small rules that fit Chrome's 2 KB regex limit. Trusted sites are exempt from all of it. |
| **Trackers vs. the protection itself** | A tracker reverses the canvas or audio noise to recover the real fingerprint. | The noise is keyed by 8 random picks from 256 seed files, chosen each browser session: about 2⁶³ possible keys, mixed with the site. Which files were picked is never visible to the page. |
| **Update channel** | A compromised repo or account pushes malicious code to every machine running the updater. | The updater follows CI-tested release tags only and fast-forwards only. It can require signed tags (`FPG_REQUIRE_SIGNED=1`), which is recommended. Actions are pinned to commit SHAs, checkouts don't persist credentials, and publishing jobs run in a protected `stores` environment. |
| **Supply chain** | Vulnerable or hijacked dependencies or actions. | The shipped extension has **no third-party code** (dependencies are dev-only: tests and lint). `npm audit` runs on every push. Dependabot is configured for npm and Actions. CodeQL (JavaScript and Actions) runs on every push and weekly. |

## Automated checks

All of these run in CI (`.github/workflows/security.yml`, `codeql.yml`), and the release workflow requires them to pass:

- **ESLint** with `eslint-plugin-security` and `eslint-plugin-no-unsanitized`, with zero warnings allowed
- **`npm audit`**
- **CodeQL** (`security-extended` queries) for JavaScript and GitHub Actions
- **zizmor**, which audits the GitHub Actions workflows
- **shellcheck** and **PSScriptAnalyzer** for the updater and release scripts
- **End-to-end tests** in real Chrome:
  - attack tests: forged events, unknown APIs, forged mode claims, and page access to extension messaging
  - ad tracking: pixels blocked by vendor, click IDs removed, third-party cookies off, and trusted sites left alone

## Known limits

- A page can still forge events about **itself**, which only changes its own score in your popup. It can't affect other sites, the learned list or blocking.
- `chrome.storage.local` is readable by the extension's content scripts. A fully compromised renderer could therefore read settings and history. This is a browser-level limitation. History stores sites only, not full URLs.
- The noise for one site in one session comes from a 32-bit state. Brute-forcing it is only useful to an attacker who already holds a reference copy of your real canvas.
