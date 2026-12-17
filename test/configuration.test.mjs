import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, writeFile, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { registerPageReader, registerHostPageReader } from '../extension.mjs';

function tool(options, register = registerPageReader) {
  let registered;
  let shutdown;
  register({ registerTool(t) { registered = t; }, on(name, fn) { if (name === 'session_shutdown') shutdown = fn; } }, options);
  return { read: (url = 'http://127.0.0.1/', signal) => registered.execute('test', { url }, signal), shutdown };
}

test('explicit browser keeps the sandbox and returns generic or host-supplied guidance', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-config-'));
  const previous = process.env.PI_PAGE_READER_EXECUTABLE_PATH;
  try {
    const browser = join(dir, 'browser');
    const args = join(dir, 'args');
    await writeFile(browser, `#!/bin/sh\nprintf '%s\\n' "$@" > '${args}'\necho 'sandbox unavailable' >&2\nexit 1\n`, { mode: 0o700 });
    process.env.PI_PAGE_READER_EXECUTABLE_PATH = browser;
    for (const options of [undefined, { sandboxHint: 'HOST-SETUP-GUIDANCE' }]) {
      const reader = tool(options);
      try {
        await assert.rejects(reader.read(), e => {
          assert.match(e.message, /cannot start its sandbox/);
          assert.doesNotMatch(e.message, /Open Habitat|AppArmor/);
          assert.equal(e.message.includes('HOST-SETUP-GUIDANCE'), Boolean(options));
          return true;
        });
        const argv = (await readFile(args, 'utf8')).split('\n');
        assert.ok(!argv.includes('--no-sandbox'));
        assert.ok(argv.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'));
      } finally { await reader.shutdown(); }
    }
    // A host's locked directory wins even over a valid explicit executable.
    const missing = tool({ browserDirectory: join(dir, 'missing') });
    try { await assert.rejects(missing.read(), /ENOENT/); }
    finally { await missing.shutdown(); }
    const locked = join(dir, 'locked/chromium_headless_shell-1/platform');
    await mkdir(locked, { recursive: true });
    await writeFile(join(locked, 'headless_shell'), '#!/bin/sh\necho "sandbox locked-browser" >&2\nexit 1\n', { mode: 0o700 });
    process.env.PI_PAGE_READER_EXECUTABLE_PATH = '/nonexistent/environment-browser';
    const host = tool({ browserDirectory: join(dir, 'locked') });
    try { await assert.rejects(host.read(), /cannot start its sandbox/); }
    finally { await host.shutdown(); }
    const explicit = tool({ executablePath: browser, browserDirectory: '/nonexistent/locked-browsers', freshBrowser: true });
    try { await assert.rejects(explicit.read(), /cannot start its sandbox/); }
    finally { await explicit.shutdown(); }
    const absent = tool({ executablePath: join(dir, 'missing-host-chrome'), browserDirectory: join(dir, 'locked'), freshBrowser: true });
    try { await assert.rejects(absent.read(), /executable doesn't exist/i); }
    finally { await absent.shutdown(); }
  } finally {
    if (previous === undefined) delete process.env.PI_PAGE_READER_EXECUTABLE_PATH;
    else process.env.PI_PAGE_READER_EXECUTABLE_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test('relative executable paths are rejected instead of resolved from the workspace', async () => {
  const previous = process.env.PI_PAGE_READER_EXECUTABLE_PATH;
  process.env.PI_PAGE_READER_EXECUTABLE_PATH = './chromium';
  const reader = tool();
  const host = tool({ executablePath: './chrome', freshBrowser: true });
  try {
    await assert.rejects(reader.read(), /PI_PAGE_READER_EXECUTABLE_PATH must be an absolute path/);
    await assert.rejects(host.read(), /host browser executable must be an absolute path/);
  } finally {
    await reader.shutdown();
    await host.shutdown();
    if (previous === undefined) delete process.env.PI_PAGE_READER_EXECUTABLE_PATH;
    else process.env.PI_PAGE_READER_EXECUTABLE_PATH = previous;
  }
});

const chrome = process.env.PI_PAGE_READER_TEST_HOST_CHROME;
test('sandboxed host Chrome uses and removes a new profile for each read', { skip: !chrome, timeout: 45_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rp-'));
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = dir;
  const reader = tool({ executablePath: chrome, minimumBrowserVersion: '157.0.8103.38' }, registerHostPageReader);
  const profiles = () => readdir(dir).then(names => names.filter(n => n.startsWith('playwright_chromiumdev_profile-')));
  const seen = new Set();
  const abort = new AbortController();
  const concurrent = [];
  const page = '<title>Fresh profile test</title><p>Local test article.</p>';
  const server = createServer(async (req, res) => {
    if (req.url === '/cancel') { abort.abort(); return; }
    if (req.url.startsWith('/concurrent/')) {
      concurrent.push(res);
      if (concurrent.length !== 2) return;
      for (const profile of await profiles()) seen.add(profile);
      for (const response of concurrent) response.end(page);
      return;
    }
    for (const profile of await profiles()) seen.add(profile);
    res.end(page);
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    for (let n = 1; n <= 2; n++) {
      const result = await reader.read(base);
      assert.match(result.content[0].text, /Local test article/);
      assert.equal(seen.size, n);
      assert.deepEqual(await profiles(), []);
    }
    const pair = await Promise.all([reader.read(base + '/concurrent/1'), reader.read(base + '/concurrent/2')]);
    for (const result of pair) assert.match(result.content[0].text, /Local test article/);
    assert.equal(seen.size, 4);
    assert.deepEqual(await profiles(), []);
    await assert.rejects(reader.read(base + '/cancel', abort.signal), /Cancelled/);
    assert.deepEqual(await profiles(), []);
    const belowMinimum = tool({ executablePath: chrome, freshBrowser: true, minimumBrowserVersion: '999.0.0.0' });
    try { await assert.rejects(belowMinimum.read(base), /below the required version/); }
    finally { await belowMinimum.shutdown(); }
    assert.equal(seen.size, 4, 'the version check must run before navigation');
    assert.deepEqual(await readdir(dir), [], 'both Playwright profiles and Chrome state are disposable');
  } finally {
    await reader.shutdown();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
