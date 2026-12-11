const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const script = path.join(__dirname, '..', 'scripts', 'playground-test.js');
const { chooseFailedChecks } = require('../scripts/playground-test');

/**
 * Run the Playground command without launching browser checks.
 *
 * @param {string[]} args          Command-line arguments.
 * @param {string[]} [nodeOptions] Options passed to Node before the script.
 * @return {import('node:child_process').SpawnSyncReturns<string>} Command result.
 */
function runPlaygroundTest(args, nodeOptions = []) {
  return spawnSync(process.execPath, [...nodeOptions, script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
  });
}

test('offers all, recent, and individual failures with all as the default', async () => {
  const failures = [
    { id: '012345', label: 'First check' },
    { id: 'abcdef', label: 'Second check' },
  ];
  const cancelled = Symbol('cancelled');
  let choice;
  const prompts = {
    select: async ({ options, initialValue }) => {
      assert.equal(initialValue, 'all');
      assert.deepEqual(
        options.map(({ value }) => value),
        ['all', 'recent', '012345', 'abcdef'],
      );
      assert.equal(options[2].label, '012345 - First check');
      return choice;
    },
    isCancel: (value) => value === cancelled,
  };
  for (const [value, expected] of [
    ['all', { checkIds: [], plan: 'All tests' }],
    [
      'recent',
      {
        checkIds: ['012345', 'abcdef'],
        plan: 'Recent failures (including prerequisites)\n  012345 - First check\n  abcdef - Second check',
      },
    ],
    [
      'abcdef',
      {
        checkIds: ['abcdef'],
        plan: 'abcdef - Second check (including prerequisites)',
      },
    ],
    [cancelled, cancelled],
  ]) {
    choice = value;
    assert.deepEqual(await chooseFailedChecks(prompts, failures), expected);
  }
});

test('reports no recent failures without prompting for a choice', async () => {
  const messages = [];
  const prompts = {
    log: {
      info: (message) => messages.push(message),
    },
  };
  assert.deepEqual(await chooseFailedChecks(prompts, []), {
    checkIds: [],
    plan: 'All tests',
  });
  assert.deepEqual(messages, ['No recent test failures recorded.']);
});

test('validates positional check IDs before preparing Playground', () => {
  for (const args of [['invalid'], ['012345', 'abcdef123456']]) {
    const result = runPlaygroundTest(args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /6-character check IDs/);
    assert.doesNotMatch(result.stderr, /\x1b\[/);
  }
  const result = runPlaygroundTest(['012345', 'abcdef', '--source=invalid']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid --source value/);
});

test('renders the final error in bold red on an interactive terminal', () => {
  const fakeTerminal = `
    for (const stream of [process.stdin, process.stdout, process.stderr]) {
      Object.defineProperty(stream, 'isTTY', { value: true });
    }
    delete process.env.NO_COLOR;
    process.env.FORCE_COLOR = '1';
  `;
  const result = runPlaygroundTest(
    ['invalid'],
    ['--import', 'data:text/javascript,' + encodeURIComponent(fakeTerminal)],
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /\x1b\[31m/);
  assert.match(result.stderr, /\x1b\[1mPlayground tests failed:/);
});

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

test('does not look up available betas for a stable-only run', async () => {
  const {
    resolveWordPressTargets,
  } = require('../scripts/playground-wordpress-targets');
  const result = await resolveWordPressTargets('stable', () => {
    throw new Error('Stable-only runs should not query for a beta');
  });

  assert.deepEqual(result, { targets: ['stable'], skippedBeta: false });
});

test('keeps the beta and stable targets when an RC is offered', async () => {
  const {
    resolveWordPressTargets,
  } = require('../scripts/playground-wordpress-targets');
  const response = new Response(
    JSON.stringify({
      offers: [{ response: 'autoupdate', version: '7.2-RC6' }],
    }),
  );

  assert.deepEqual(
    await resolveWordPressTargets('both', async () => response),
    {
      targets: ['beta', 'stable'],
      skippedBeta: false,
    },
  );
});

test('falls back to stable only when no beta or RC is offered', async () => {
  const {
    resolveWordPressTargets,
  } = require('../scripts/playground-wordpress-targets');
  const getOffers = async () =>
    new Response(
      JSON.stringify({
        offers: [
          { response: 'autoupdate', version: '7.1.5' },
          { response: 'development', version: '7.2-beta1' },
        ],
      }),
    );

  assert.deepEqual(await resolveWordPressTargets('both', getOffers), {
    targets: ['stable'],
    skippedBeta: true,
  });
  await assert.rejects(
    resolveWordPressTargets('beta', getOffers),
    /No WordPress beta or release candidate.*--wp=stable/,
  );
});

test('does not mistake a failed version lookup for a missing beta', async () => {
  const {
    resolveWordPressTargets,
  } = require('../scripts/playground-wordpress-targets');

  await assert.rejects(
    resolveWordPressTargets(
      'both',
      async () => new Response(null, { status: 503 }),
    ),
    /version API returned HTTP 503/,
  );
  await assert.rejects(
    resolveWordPressTargets('both', async () => new Response('{}')),
    /version API did not return release offers/,
  );
});

test('the launcher reports the skipped beta and prepares only stable', () => {
  const fakeVersionApi = `
    globalThis.fetch = async (resource) => {
      if (new URL(resource).pathname === '/core/version-check/1.7/') {
        return Response.json({ offers: [{ response: 'autoupdate', version: '7.1.5' }] });
      }
      throw new Error('Test stopped before downloading the plugin ZIP');
    };
  `;
  const result = runPlaygroundTest(
    ['--source=release', '--wp=both'],
    ['--import', 'data:text/javascript,' + encodeURIComponent(fakeVersionApi)],
  );

  assert.equal(result.status, 1);
  assert.match(result.stdout, /WordPress: latest stable\n/);
  assert.match(result.stdout, /Tests: All tests\n/);
  assert.match(result.stdout, /Skipped beta:/);
  assert.match(result.stderr, /Test stopped before downloading the plugin ZIP/);
});

test('the launcher includes explicitly selected IDs in the test plan', () => {
  const stopDownload = `
    globalThis.fetch = async () => {
      throw new Error('Test stopped before downloading the plugin ZIP');
    };
  `;
  const result = runPlaygroundTest(
    ['012345', 'abcdef', '--source=release', '--wp=stable'],
    ['--import', 'data:text/javascript,' + encodeURIComponent(stopDownload)],
  );

  assert.equal(result.status, 1);
  assert.match(
    result.stdout,
    /Tests: Selected IDs: 012345, abcdef \(including prerequisites\)/,
  );
  assert.match(result.stderr, /Test stopped before downloading the plugin ZIP/);
});
