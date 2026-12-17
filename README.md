# Pi page reader

A Pi extension that adds `read_page`: open a web page in local headless Chromium,
run its JavaScript, and return readable Markdown, links and an optional screenshot.
No hosted rendering service, browser account or additional API key is needed.

## Install

Requires Linux, Node.js 22 or later, Pi, and a Chromium executable whose sandbox
works for your account. Linux is required because the proxy checks connection
ownership through `/proc/self/net/tcp`; other operating systems are not supported.

```sh
pi install git:github.com/Open-Habitat/pi-page-reader@v0.2.0
```

Choose an existing Chromium executable explicitly:

```sh
export PI_PAGE_READER_EXECUTABLE_PATH=/absolute/path/to/chromium
pi
```

Without that variable, the extension uses Playwright 1.66.0's default headless
Chromium shell in its browser cache. Install that version's browser separately:

```sh
npx playwright-core@1.66.0 install chromium-headless-shell
```

Playwright honors `PLAYWRIGHT_BROWSERS_PATH` when you use a custom cache. Browser
system libraries and sandbox permission are the administrator's responsibility.
On hosts restricting unprivileged user namespaces, the executable may need an
AppArmor policy. The extension refuses a sandbox failure; it never retries with
`--no-sandbox`. Installing this package does not install a browser or change the
host's security policy. Keep your browser updated; test a replacement executable
before relying on it.

Ask Pi to read a URL that needs JavaScript. For example: “Read this page and
summarize it; use read_page so its JavaScript runs.” The tool accepts:

- `url`: HTTP or HTTPS URL (required).
- `screenshot`: include a JPEG screenshot (default false).
- `offset`, `max_chars`: page-text slice (default 20,000 characters, maximum 100,000).
- `timeout_seconds`: 5–60 seconds (default 30).

Each read has a 25 MiB transfer budget, including scripts, images and workers.
Two reads can run concurrently. Slow pages can return partial content; downloads
such as PDFs are refused with guidance to use another tool. Links, titles and
other page-controlled metadata are bounded too. Reading a later slice renders
the page again, so a changing page need not produce the same text.

## Privacy and network boundaries

Each read gets a fresh logged-out browser context. Cookies and storage do not
survive it; downloads are disabled and service workers are blocked. The browser
process can be reused briefly, but contexts are not shared. It closes when Pi's
session ends or after an idle minute.

Chromium always runs with its sandbox. Every page connection goes through the
read's own local proxy, which resolves DNS, checks the resolved addresses, and
connects to the checked address. It refuses the host's own addresses, loopback,
private, link-local and shared address ranges unless the URL the agent supplied
itself resolves entirely to local addresses. In that case the read may reach
local services as well. This is an explicit local-target exception, not an
allowlist limited to the original host. Public pages cannot opt into it through
redirects or scripts. WebRTC is restricted to the proxy; the proxy accepts only
connections owned by the same Unix user.

Rendering happens on the machine running Pi. URLs and page traffic reach the
sites and your DNS resolver, not a hosted renderer. Returned text and screenshots
become tool results in Pi and therefore reach its configured model provider and
session history. Web content is untrusted data, not instructions to the agent.
This does not isolate the extension from other code running as your Unix user.

## Host integration

Hosts should import `registerHostPageReader` and supply an absolute
`executablePath` and `minimumBrowserVersion`. It always uses a fresh browser
per read and never falls back to a cache or an environment override. Hosts
that keep their own Playwright cache can instead use `registerPageReader`.
An absolute `executablePath` selects the host's Chrome or Chromium and takes
precedence over `browserDirectory` and the executable environment variable.
`browserDirectory` selects a host-managed Playwright headless-shell directory
and takes precedence over the environment variable. Neither option falls back
when the chosen browser is unavailable. With `freshBrowser: true`, each read
gets its own headless process and temporary profile. The page context's proxy
forwards only the read's permitted traffic, while Chrome's background proxy
forwards nothing. `minimumBrowserVersion` rejects an older running browser
before navigation. `sandboxHint` appends host-specific administrator
guidance to the generic refusal. The sandbox and network policy apply in every mode.

## Development

```sh
npm ci --ignore-scripts
npx playwright-core@1.66.0 install chromium-headless-shell
npm test
```

The tests use synthetic local pages and a synthetic model endpoint, not real
credentials. Direct extraction/network tests may use an unsandboxed browser
against those fixtures only. Native Pi tests exercise the actual extension and
accept either sandboxed rendering or the explicit refusal; set
`PI_PAGE_READER_REQUIRE_SANDBOX=1` to require successful sandboxed rendering.
Set `PI_PAGE_READER_TEST_HOST_CHROME=/opt/google/chrome/chrome` to run the
browser suite and fresh-profile check against sandboxed host Chrome instead.
`PI_PAGE_READER_TEST_PACKAGE=git:github.com/Open-Habitat/pi-page-reader@v0.2.0`
checks installation and manifest discovery in a disposable Pi home.

## Attribution and license

MIT; see [LICENSE](LICENSE). Extracted from Open Habitat. The extraction approach
follows **pi-web-access by Nico Bailon (MIT)**: Mozilla Readability identifies the
article and Turndown converts it to Markdown. No pi-web-access code was copied.
Readability, Turndown and Playwright retain their own licenses in their packages.
