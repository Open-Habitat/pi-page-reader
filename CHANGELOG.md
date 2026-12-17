# Changelog

## [0.2.0] - 2026-12-17

- Let hosts select an absolute Chrome executable and run each read in a separate sandboxed headless process with a disposable profile. Standalone Pi keeps its existing defaults.

## [0.1.0] - 2026-11-23

- First standalone release, extracted from Open Habitat with its page-reading,
  extraction, network-boundary and native Pi tests.
- Read JavaScript-rendered pages as Markdown with links and optional screenshots.
- Select a local Chromium executable or use Playwright's default browser cache;
  hosts may supply a locked browser directory and sandbox setup guidance.
- Preserve fresh contexts, mandatory Chromium sandboxing and per-read
  address-checking proxies on Linux.
