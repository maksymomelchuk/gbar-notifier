// deploy.sh against a local "origin", with pnpm and pm2 replaced by scripts that only write down their calls.
const assert = require('node:assert/strict');
const { it } = require('node:test');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');

const OLD_SCRIPT = `#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
git fetch --quiet origin main
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] && exit 0
git pull --ff-only origin main
pnpm install --frozen-lockfile
pnpm build
pm2 restart gbar-notifier
`;

function createServer(script = fs.readFileSync(path.join(ROOT, 'deploy.sh'))) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-'));
  const [work, server, bin] = ['work', 'server', 'bin'].map(name => path.join(dir, name));
  const calls = path.join(dir, 'calls');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', work, ...args], { stdio: 'pipe' });
  const push = files => {
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
      fs.writeFileSync(path.join(work, name), text);
    }
    git('add', '-A');
    git('commit', '-qm', 'x');
    git('push', '-q', 'origin', 'main');
  };

  fs.mkdirSync(bin);
  const stub = (name, text) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  stub('pnpm', `[ "$1" = build ] && { [ -f ${dir}/broken ] && exit 1; mkdir -p dist/app; touch dist/app/index.js; }; exit 0`);
  stub('pm2', `[ "$1" = describe ] && { [ -f ${dir}/app-started ]; exit; }; echo "$*" >> ${calls}`);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', `${dir}/origin`]);
  execFileSync('git', ['init', '-q', '-b', 'main', work]);
  git('remote', 'add', 'origin', `${dir}/origin`);
  push({ 'deploy.sh': script, '.gitignore': 'dist/', 'src/index.ts': '1', 'src/app/routes.ts': '1' });
  execFileSync('git', ['clone', '-q', `${dir}/origin`, server]);
  // Whatever runs there was built by the script that is there; the old one knew no app.
  if (script !== OLD_SCRIPT) execFileSync(path.join(bin, 'pnpm'), ['build'], { cwd: server });

  return {
    push,
    /** As if so many minutes had passed since a failed build. */
    pass(minutes) {
      const file = path.join(server, '.git/deploy-failed');
      const then = Date.now() / 1000 - minutes * 60;
      if (fs.existsSync(file)) fs.utimesSync(file, then, then);
    },
    set: (name, on) => (on ? fs.writeFileSync(path.join(dir, name), '') : fs.rmSync(path.join(dir, name), { force: true })),
    deploy() {
      fs.rmSync(calls, { force: true });
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, DEPLOYMENT_BRANCH: '', DEPLOYMENT_RESTART_CMD: '' };
      const { status, stderr } = spawnSync('bash', [path.join(server, 'deploy.sh')], { env, encoding: 'utf-8' });
      return { status, stderr, calls: fs.existsSync(calls) ? fs.readFileSync(calls, 'utf-8').trim().split('\n') : [] };
    },
    close: () => fs.rmSync(dir, { recursive: true }),
  };
}

it('restarts the notifier only when its own files changed', () => {
  const server = createServer();
  const calls = () => server.deploy().calls;
  assert.deepEqual(calls(), []);

  server.push({ 'src/index.ts': '2' });
  assert.deepEqual(calls(), ['restart gbar-notifier']);
  assert.deepEqual(calls(), []);

  server.set('app-started', true);
  server.push({ 'src/app/routes.ts': '2', 'public/app.css': '2' });
  assert.deepEqual(calls(), ['restart gbar-app']);
  server.push({ 'src/app/dates.ts': '2' });
  assert.deepEqual(calls(), ['restart gbar-app', 'restart gbar-notifier']);

  // A notifier change whose build failed is not forgotten by the next deploy.
  server.set('broken', true);
  server.push({ 'src/scraper.ts': '3' });
  const failed = server.deploy();
  assert.notEqual(failed.status, 0);
  assert.deepEqual(failed.calls, []);
  server.set('broken', false);
  server.push({ 'public/app.css': '3' });
  assert.deepEqual(calls(), ['restart gbar-app', 'restart gbar-notifier']);
  assert.deepEqual(calls(), []);
  server.close();
});

it('tries a failed build again after a pause', () => {
  const server = createServer();
  server.deploy();
  server.set('broken', true);
  server.push({ 'src/index.ts': '2' });
  assert.notEqual(server.deploy().status, 0);
  server.set('broken', false);
  // Cron runs every minute, a build takes most of the memory: not again at once.
  assert.deepEqual(server.deploy(), { status: 0, stderr: '', calls: [] });
  server.pass(16);
  assert.deepEqual(server.deploy().calls, ['restart gbar-notifier']);
  server.pass(16);
  assert.deepEqual(server.deploy().calls, []);
  server.close();
});

for (const [result, broken, calls] of [['works', false, []], ['fails', true, ['restart gbar-notifier']]]) {
  it(`after a first deploy that ${result} with the old script, the new one restarts ${calls.length} times`, () => {
    const server = createServer(OLD_SCRIPT);
    server.set('broken', broken);
    server.push({ 'deploy.sh': fs.readFileSync(path.join(ROOT, 'deploy.sh')), 'src/index.ts': '2' });
    assert.deepEqual(server.deploy().calls, broken ? [] : ['restart gbar-notifier']);
    if (broken) server.set('broken', false);
    assert.deepEqual(server.deploy().calls, calls);
    assert.deepEqual(server.deploy().calls, []);
    server.push({ 'src/app/routes.ts': '2' });
    assert.deepEqual(server.deploy().calls, []);
    server.close();
  });
}

module.exports = { createServer };
