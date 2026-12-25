// deploy.sh against a local "origin", with pnpm and pm2 replaced by scripts that only write down their calls.
const assert = require('node:assert/strict');
const { it } = require('node:test');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');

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
  stub('pnpm', `[ "$1" = build ] && [ -f ${dir}/broken ] && exit 1; exit 0`);
  stub('pm2', `[ "$1" = describe ] && { [ -f ${dir}/app-started ]; exit; }; echo "$*" >> ${calls}`);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', `${dir}/origin`]);
  execFileSync('git', ['init', '-q', '-b', 'main', work]);
  git('remote', 'add', 'origin', `${dir}/origin`);
  push({ 'deploy.sh': script, 'src/index.ts': '1', 'src/app/routes.ts': '1' });
  execFileSync('git', ['clone', '-q', `${dir}/origin`, server]);

  return {
    push,
    set: (name, on) => (on ? fs.writeFileSync(path.join(dir, name), '') : fs.rmSync(path.join(dir, name))),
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
  assert.deepEqual(calls(), ['restart gbar-notifier', 'restart gbar-app']);

  // A notifier change whose build failed is not forgotten by the next deploy.
  server.set('broken', true);
  server.push({ 'src/scraper.ts': '3' });
  const failed = server.deploy();
  assert.notEqual(failed.status, 0);
  assert.deepEqual(failed.calls, []);
  server.set('broken', false);
  server.push({ 'public/app.css': '3' });
  assert.deepEqual(calls(), ['restart gbar-notifier', 'restart gbar-app']);
  server.close();
});

module.exports = { createServer };
