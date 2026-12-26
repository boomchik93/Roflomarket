import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const sha = 'a'.repeat(40);
const script = resolve('deploy/deploy-server.sh');

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'roflomarket-deploy-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'checkout'), bin = join(dir, 'bin'), backups = join(dir, 'backups');
  mkdirSync(root); mkdirSync(bin);
  writeFileSync(join(root, '.env.production'), 'test only\n');
  const mock = `#!/bin/sh
name=\$(basename "$0")
printf '%s %s\\n' "$name" "$*" >> "$ROFLO_MOCK_LOG"
if [ "$name" = git ]; then
  case "$1" in
    status) [ "\${ROFLO_MOCK_DIRTY:-}" = 1 ] && echo ' M changed' ;;
    rev-parse) echo "\${ROFLO_MOCK_REMOTE_SHA:-$ROFLO_MOCK_SHA}" ;;
    show) cat "$ROFLO_MOCK_SOURCE" ;;
    checkout) printf 'migration' > "$ROFLO_DEPLOY_ROOT/checkout-file" ;;
    fetch)
      n=0
      [ ! -f "$ROFLO_MOCK_FETCH_COUNT" ] || n=$(cat "$ROFLO_MOCK_FETCH_COUNT")
      n=$((n + 1))
      printf '%s' "$n" > "$ROFLO_MOCK_FETCH_COUNT"
      [ "$n" -gt "\${ROFLO_MOCK_FETCH_FAILURES:-0}" ] || exit 1 ;;
  esac
fi
if [ "$name" = docker ]; then
  case "$*" in
    *pg_isready*) cat >/dev/null ;;
    *pg_dump*) [ "\${ROFLO_MOCK_FAIL:-}" = backup ] && exit 1; printf 'test-backup' ;;
    *'run --rm --no-deps migrate'*) [ "\${ROFLO_MOCK_FAIL:-}" = migrate ] && exit 1 ;;
  esac
fi
exit 0
`;
  for (const name of ['git', 'docker', 'flock', 'curl']) writeFileSync(join(bin, name), mock, { mode: 0o755 });
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const logPath = join(dir, 'calls');
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, ROFLO_DEPLOY_ROOT: root,
    ROFLO_BACKUP_DIR: backups, ROFLO_DEPLOY_LOCK: join(dir, 'lock'), ROFLO_MOCK_LOG: logPath, ROFLO_MOCK_SHA: sha,
    ROFLO_MOCK_SOURCE: script, ROFLO_MOCK_FETCH_COUNT: join(dir, 'fetch-count') };
  return {
    backups,
    root,
    run: (extra = {}, commit = sha) => spawnSync('bash', [script, commit], { env: { ...env, ...extra }, encoding: 'utf8' }),
    runViaGuard: () => spawnSync('bash', ['-c', 'source "$1"; run_deploy_script "$2"', 'test', resolve('deploy/authorized-deploy-guard.sh'), sha], { env, encoding: 'utf8' }),
    runGuardFetch: extra => spawnSync('bash', ['-c', 'source "$1"; fetch_main', 'test', resolve('deploy/authorized-deploy-guard.sh')], { env: { ...env, ...extra }, encoding: 'utf8' }),
    calls: () => { try { return readFileSync(logPath, 'utf8'); } catch { return ''; } },
  };
}

test('guard runs the whole deployment when a subprocess consumes stdin', t => {
  const f = fixture(t), result = f.runViaGuard();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Deployed/);
  assert.match(f.calls(), /pg_dump/);
  assert.match(f.calls(), /run --rm --no-deps migrate/);
  assert.match(f.calls(), /up -d --no-deps app/);
  assert.equal(readdirSync(f.backups).filter(name => name.endsWith('.dump')).length, 1);
  assert.equal(statSync(join(f.root, 'checkout-file')).mode & 0o777, 0o644);
  const backup = readdirSync(f.backups).find(name => name.endsWith('.dump'));
  assert.equal(statSync(join(f.backups, backup)).mode & 0o777, 0o600);
});

test('GitHub fetch retries transient failures and stops safely if all attempts fail', t => {
  const recovered = fixture(t);
  const success = recovered.run({ ROFLO_MOCK_FETCH_FAILURES: '2' });
  assert.equal(success.status, 0, success.stderr);
  assert.equal((recovered.calls().match(/git fetch --no-tags origin main/g) || []).length, 3);
  assert.match(recovered.calls(), /up -d --no-deps app/);

  const failed = fixture(t);
  assert.notEqual(failed.run({ ROFLO_MOCK_FETCH_FAILURES: '4' }).status, 0);
  assert.equal((failed.calls().match(/git fetch --no-tags origin main/g) || []).length, 4);
  assert.doesNotMatch(failed.calls(), /git checkout|docker /);

  const stale = fixture(t);
  assert.equal(stale.run({ ROFLO_MOCK_FETCH_FAILURES: '2', ROFLO_MOCK_REMOTE_SHA: 'b'.repeat(40) }).status, 0);
  assert.doesNotMatch(stale.calls(), /git checkout|docker /);

  const guard = fixture(t);
  assert.equal(guard.runGuardFetch({ ROFLO_MOCK_FETCH_FAILURES: '2' }).status, 0);
  assert.equal((guard.calls().match(/git fetch --no-tags origin main/g) || []).length, 3);
  const guardFailed = fixture(t);
  assert.notEqual(guardFailed.runGuardFetch({ ROFLO_MOCK_FETCH_FAILURES: '4' }).status, 0);
  assert.equal((guardFailed.calls().match(/git fetch --no-tags origin main/g) || []).length, 4);
});

test('deploys only the application after a successful database backup and migration', t => {
  const f = fixture(t), result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const calls = f.calls();
  assert.ok(calls.indexOf('pg_dump') < calls.indexOf('build app migrate'));
  assert.ok(calls.indexOf('run --rm --no-deps migrate') < calls.indexOf('up -d --no-deps app'));
  assert.match(calls, /-p roflomarket/);
  assert.equal((calls.match(/--retry-all-errors/g) || []).length, 2);
  assert.doesNotMatch(calls, /\b(?:down|restart)\b/);
  assert.equal(readdirSync(f.backups).filter(name => name.endsWith('.dump')).length, 1);
});

test('stale CI result and dirty checkout never build or restart the application', t => {
  const stale = fixture(t);
  assert.equal(stale.run({ ROFLO_MOCK_REMOTE_SHA: 'b'.repeat(40) }).status, 0);
  assert.doesNotMatch(stale.calls(), /docker |git checkout/);
  const dirty = fixture(t);
  assert.notEqual(dirty.run({ ROFLO_MOCK_DIRTY: '1' }).status, 0);
  assert.doesNotMatch(dirty.calls(), /git fetch|docker /);
});

test('backup or migration failure prevents application update', t => {
  const backup = fixture(t);
  assert.notEqual(backup.run({ ROFLO_MOCK_FAIL: 'backup' }).status, 0);
  assert.doesNotMatch(backup.calls(), /build app migrate|up -d/);
  assert.equal(readdirSync(backup.backups).length, 0);
  const migration = fixture(t);
  assert.notEqual(migration.run({ ROFLO_MOCK_FAIL: 'migrate' }).status, 0);
  assert.doesNotMatch(migration.calls(), /up -d/);
  assert.equal(readdirSync(migration.backups).filter(name => name.endsWith('.dump')).length, 1);
});

test('SSH wrapper pins the host key and removes temporary credentials', t => {
  const dir = mkdtempSync(join(tmpdir(), 'roflomarket-ssh-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin'), scratch = join(dir, 'scratch'), log = join(dir, 'ssh-log'), output = join(dir, 'output');
  mkdirSync(bin); mkdirSync(scratch);
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh
printf '%s\n' "$*" >> "$ROFLO_MOCK_LOG"
case "$*" in
  *' -O exit '*) exit 0 ;;
  *roflomarket-status)
    n=0
    [ ! -f "$ROFLO_MOCK_COUNT" ] || n=$(cat "$ROFLO_MOCK_COUNT")
    n=$((n + 1))
    printf '%s' "$n" > "$ROFLO_MOCK_COUNT"
    [ "$n" -gt "\${ROFLO_MOCK_STATUS_FAILURES:-0}" ] || exit 255
    echo roflomarket-deploy-key-ok
    ;;
  *) cat >/dev/null; exit "\${ROFLO_MOCK_DEPLOY_EXIT:-0}" ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: scratch,
    ROFLO_DEPLOY_SHA: sha, ROFLO_SSH_KEY: 'test-private-key', ROFLO_SSH_KNOWN_HOSTS: 'test-known-host',
    ROFLO_SSH_USER: 'deployer', ROFLO_MOCK_LOG: log, ROFLO_MOCK_COUNT: join(dir, 'count'), GITHUB_OUTPUT: output };
  writeFileSync(output, '');
  const result = spawnSync('bash', ['deploy/deploy-over-ssh.sh'], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const calls = readFileSync(log, 'utf8');
  assert.match(calls, /StrictHostKeyChecking=yes/);
  assert.match(calls, /UserKnownHostsFile=/);
  assert.match(calls, /deployer@177\.202\.73\.214/);
  assert.doesNotMatch(calls + result.stdout + result.stderr, /test-private-key|test-known-host/);
  assert.deepEqual(readdirSync(scratch), []);
  rmSync(log); rmSync(env.ROFLO_MOCK_COUNT);
  const retries = spawnSync('bash', ['deploy/deploy-over-ssh.sh'], {
    env: { ...env, ROFLO_MOCK_STATUS_FAILURES: '2' }, encoding: 'utf8',
  });
  assert.equal(retries.status, 0, retries.stderr);
  const retryCalls = readFileSync(log, 'utf8');
  assert.equal((retryCalls.match(/roflomarket-status/g) || []).length, 3);
  assert.equal((retryCalls.match(/bash -s --/g) || []).length, 1);
  assert.match(retryCalls, /ControlPersist=60/);
  assert.match(retryCalls, /ControlMaster=no/);
  rmSync(log); rmSync(env.ROFLO_MOCK_COUNT);
  const neverConnects = spawnSync('bash', ['deploy/deploy-over-ssh.sh'], {
    env: { ...env, ROFLO_MOCK_STATUS_FAILURES: '4' }, encoding: 'utf8',
  });
  assert.notEqual(neverConnects.status, 0);
  const failedCalls = readFileSync(log, 'utf8');
  assert.equal((failedCalls.match(/roflomarket-status/g) || []).length, 4);
  assert.doesNotMatch(failedCalls, /bash -s --/);
  assert.equal(readFileSync(output, 'utf8'), 'retry_safe=true\n');
  writeFileSync(output, '');
  rmSync(log); rmSync(env.ROFLO_MOCK_COUNT);
  const uncertain = spawnSync('bash', ['deploy/deploy-over-ssh.sh'], {
    env: { ...env, ROFLO_MOCK_DEPLOY_EXIT: '255' }, encoding: 'utf8',
  });
  assert.notEqual(uncertain.status, 0);
  assert.equal((readFileSync(log, 'utf8').match(/bash -s --/g) || []).length, 1);
  assert.equal(readFileSync(output, 'utf8'), '');
  assert.deepEqual(readdirSync(scratch), []);
  const invalid = spawnSync('bash', ['deploy/deploy-over-ssh.sh'], {
    env: { ...env, ROFLO_DEPLOY_SHA: 'not-a-commit' }, encoding: 'utf8',
  });
  assert.notEqual(invalid.status, 0);
});

test('restricted SSH guard denies arbitrary commands without running them', () => {
  const guard = 'deploy/authorized-deploy-guard.sh';
  const run = command => spawnSync('bash', [guard], {
    env: { ...process.env, SSH_ORIGINAL_COMMAND: command }, encoding: 'utf8',
  });
  const status = run('roflomarket-status');
  assert.equal(status.status, 0);
  assert.equal(status.stdout.trim(), 'roflomarket-deploy-key-ok');
  for (const command of ['', 'id', 'bash -s', `bash -s -- '${sha};id'`, `bash -s -- '${sha}' ; id`]) {
    const result = run(command);
    assert.notEqual(result.status, 0, command);
    assert.equal(result.stdout, '');
  }
});
