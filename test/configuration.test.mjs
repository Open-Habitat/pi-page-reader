import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { registerPageReader } from '../extension.mjs';

function tool(options) {
  let registered;
  let shutdown;
  registerPageReader({ registerTool(t) { registered = t; }, on(name, fn) { if (name === 'session_shutdown') shutdown = fn; } }, options);
  return { read: () => registered.execute('test', { url: 'http://127.0.0.1/' }), shutdown };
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
  try { await assert.rejects(reader.read(), /absolute path/); }
  finally {
    await reader.shutdown();
    if (previous === undefined) delete process.env.PI_PAGE_READER_EXECUTABLE_PATH;
    else process.env.PI_PAGE_READER_EXECUTABLE_PATH = previous;
  }
});
