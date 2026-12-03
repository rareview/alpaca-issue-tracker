const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const script = path.join(__dirname, '..', 'scripts', 'playground-test.js');

/**
 * Run the Playground command without launching browser checks.
 *
 * @param {string[]} args Command-line arguments.
 * @return {import('node:child_process').SpawnSyncReturns<string>} Command result.
 */
function runPlaygroundTest(args) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
  });
}

test('accepts a GitHub branch containing a slash', () => {
  const result = runPlaygroundTest([
    '--source=github',
    '--branch=feature/example',
    '--wp=invalid',
  ]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid --wp value/);
});

test('rejects empty and whitespace-padded GitHub branch names', () => {
  for (const branch of ['', ' main', 'main ']) {
    const result = runPlaygroundTest([
      '--source=github',
      `--branch=${branch}`,
      '--wp=stable',
    ]);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /valid GitHub branch name/i);
  }
});

test('rejects a branch option for other sources', () => {
  for (const source of ['current', 'release']) {
    const result = runPlaygroundTest([
      `--source=${source}`,
      '--branch=main',
      '--wp=stable',
    ]);

    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /--branch can only be used with --source=github/,
    );
  }
});
