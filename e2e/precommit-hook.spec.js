/**
 * @file e2e/precommit-hook.spec.js
 * @description Runs .githooks/pre-commit in a throwaway git repo to make sure
 * the secret scanner actually looks at every kind of staged change.
 */
import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOOK = path.resolve('.githooks/pre-commit');
// Assembled at runtime so no key-shaped string is ever stored in this repo.
const KEY_SHAPED = ['AK', 'IA'].join('') + 'X'.repeat(16);

function scratchRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-'));
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
  };
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  const runHook = () => spawnSync('bash', [HOOK], { cwd: dir, encoding: 'utf8' });
  return { dir, git, write, runHook };
}

test.describe('pre-commit secret scan', () => {
  let repo;
  test.beforeEach(() => {
    repo = scratchRepo();
  });
  test.afterEach(() => {
    fs.rmSync(repo.dir, { recursive: true, force: true });
  });

  test('passes a clean commit', () => {
    repo.write('post.md', 'nothing to see here\n');
    repo.git('add', '.');
    expect(repo.runHook().status).toBe(0);
  });

  test('blocks a key-shaped string in a new file', () => {
    repo.write('post.md', `key ${KEY_SHAPED}\n`);
    repo.git('add', '.');
    const r = repo.runHook();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('AWS access key in post.md');
  });

  test('blocks a key-shaped string added to a renamed file', () => {
    const body = 'one\ntwo\nthree\nfour\nfive\nsix\n';
    repo.write('old.md', body);
    repo.git('add', '.');
    repo.git('commit', '-q', '-m', 'init');
    repo.git('mv', 'old.md', 'new.md');
    repo.write('new.md', `${body}key ${KEY_SHAPED}\n`);
    repo.git('add', '.');
    expect(repo.runHook().status).toBe(1);
  });

  test('blocks every GitHub token prefix, not just personal tokens', () => {
    for (const prefix of ['ghp', 'gho', 'ghu', 'ghs', 'ghr']) {
      // Assembled at runtime, as above.
      repo.write('post.md', `value ${[prefix, 'A'.repeat(36)].join('_')}\n`);
      repo.git('add', '.');
      const r = repo.runHook();
      expect(r.status, `${prefix}_ token was not blocked`).toBe(1);
      expect(r.stdout).toContain('GitHub token in post.md');
    }
  });

  test('blocks a 32-byte base64 key but not a lockfile integrity hash', () => {
    // 43 base64 characters plus one "=" is a 32-byte key (ESPHome API keys,
    // WireGuard keys). Assembled at runtime, as above.
    const key = `${'Ab3+'.repeat(10)}Ab3=`;
    expect(key).toHaveLength(44);
    repo.write('device.yaml', `api:\n  encryption:\n    key: "${key}"\n`);
    repo.git('add', '.');
    const blocked = repo.runHook();
    expect(blocked.status).toBe(1);
    expect(blocked.stdout).toContain('base64 32B key in device.yaml');
    repo.git('rm', '-q', '-f', '--cached', 'device.yaml');
    fs.rmSync(path.join(repo.dir, 'device.yaml'));

    // The repo's real lockfile is full of 88-character sha512 hashes.
    repo.write('package-lock.json', fs.readFileSync(path.resolve('package-lock.json'), 'utf8'));
    repo.git('add', '.');
    const lock = repo.runHook();
    expect(lock.status, lock.stdout).toBe(0);
  });

  test('the installer does not trip the scanner it installs', () => {
    repo.write('setup-hooks.sh', fs.readFileSync(path.resolve('setup-hooks.sh'), 'utf8'));
    repo.git('add', '.');
    const r = repo.runHook();
    expect(r.status, r.stdout).toBe(0);
  });

  test('reports each kind of finding once, by name', () => {
    repo.write('post.md', `key ${KEY_SHAPED}\nhost 192.168.${[1, 20].join('.')}\n`);
    repo.git('add', '.');
    const r = repo.runHook();
    expect(r.status).toBe(1);
    expect(r.stdout.split('AWS access key in post.md').length - 1).toBe(1);
    expect(r.stdout.split('Private IPv4 in post.md').length - 1).toBe(1);
  });

  test('blocks other common token shapes', () => {
    // Each sample is assembled at runtime, as above.
    const b64 = (n) => 'Ab1_'.repeat(Math.ceil(n / 4)).slice(0, n);
    const samples = {
      JWT: ['eyJ' + b64(20), 'eyJ' + b64(40), b64(43)].join('.'),
      'Slack token': ['xoxb', '1234567890', b64(24).replace(/_/g, 'x')].join('-'),
      'Google API key': 'AI' + 'za' + b64(35),
      'npm token': ['npm', 'a1'.repeat(18)].join('_'),
      'Tailscale key': ['tskey', 'auth', 'k' + 'A1'.repeat(8), 'B2'.repeat(12)].join('-'),
      'LLM API key': ['sk', 'ant', b64(40)].join('-'),
      'Stripe live key': ['sk', 'live', 'a1'.repeat(12)].join('_'),
    };
    for (const [name, value] of Object.entries(samples)) {
      repo.write('post.md', `Authorization: Bearer ${value}\n`);
      repo.git('add', '.');
      const r = repo.runHook();
      expect(r.status, `${name} was not blocked`).toBe(1);
      expect(r.stdout).toContain(`${name} in post.md`);
    }
  });

  test('checks the lines a commit adds, not lines that were already there', () => {
    // A post with a code sample the "assignment" pattern matches. It has to
    // stay editable, or every later fix to it needs --no-verify.
    const sample = ['const to', 'ken = opts?.carrierToken;'].join('');
    repo.write('post.md', `intro\n${sample}\noutro\n`);
    repo.git('add', '.');
    expect(repo.runHook().status, 'the sample itself is flagged when first added').toBe(1);
    repo.git('commit', '-q', '--no-verify', '-m', 'init');

    repo.write('post.md', `intro, reworded\n${sample}\noutro\nand a new ending\n`);
    repo.git('add', '.');
    const edit = repo.runHook();
    expect(edit.status, edit.stdout).toBe(0);

    // ...but a key added to that same file is still caught, and reported
    // with its line number in the file.
    repo.write('post.md', `intro\n${sample}\noutro\n\nkey ${KEY_SHAPED}\n`);
    repo.git('add', '.');
    const leak = repo.runHook();
    expect(leak.status).toBe(1);
    expect(leak.stdout).toContain('AWS access key in post.md');
    expect(leak.stdout).toContain(`5:key ${KEY_SHAPED}`);
    expect(leak.stdout).not.toContain('assignment');
  });

  test('a known secret from the denylist is blocked wherever it sits in the file', () => {
    repo.write('.secrets-denylist', '# comment\ndenylisted-example-string\n');
    repo.write('post.md', 'it says denylisted-example-string\n');
    repo.git('add', 'post.md');
    expect(repo.runHook().status).toBe(1);
    repo.git('commit', '-q', '--no-verify', '-m', 'init');
    repo.write('post.md', 'it says denylisted-example-string\nunrelated edit\n');
    repo.git('add', 'post.md');
    const r = repo.runHook();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('KNOWN SECRET (denylist) in post.md');
  });

  test('scans binary files without warnings', () => {
    repo.write('font.woff2', fs.readFileSync(path.resolve('assets/fonts/inter-latin-wght-normal.woff2')));
    repo.git('add', '.');
    const r = repo.runHook();
    expect(r.status, r.stdout).toBe(0);
    expect(r.stderr).toBe('');
  });

  test('sticks to bash 3.2 syntax so it also runs on stock macOS', () => {
    // macOS ships bash 3.2: no associative arrays, mapfile/readarray, case
    // conversion expansions or `&>>`. A hook that fails to load its patterns
    // protects nothing.
    const source = fs.readFileSync(HOOK, 'utf8');
    for (const bash4Only of ['declare -A', 'local -A', 'mapfile', 'readarray', ',,}', '^^}', '&>>', 'coproc ']) {
      expect(source.includes(bash4Only), `hook uses bash 4+ syntax: ${bash4Only}`).toBe(false);
    }
  });

  test('blocks a key-shaped string in a file with a non-ASCII name', () => {
    repo.write('nöte.md', `key ${KEY_SHAPED}\n`);
    repo.git('add', '.');
    expect(repo.runHook().status).toBe(1);
  });
});
