const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const PlaygroundProgressReporter = require('../../scripts/playwright-progress-reporter');
const { readFailures } = require('../../scripts/playground-failure-history');

test('shows only the total elapsed time before the progress label', () => {
  const originalNow = Date.now;
  const originalSetInterval = global.setInterval;
  const originalClearInterval = global.clearInterval;
  const originalWrite = process.stdout.write;
  const progressOutput = [];
  const output = [];
  const historyDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'playground-history-test-'),
  );
  let now = 1000;
  let tick;

  Date.now = () => now;
  process.stdout.write = (chunk) => {
    progressOutput.push(String(chunk));
    return true;
  };
  global.setInterval = (callback) => {
    tick = callback;
    return 1;
  };
  global.clearInterval = () => {};

  try {
    const reporter = new PlaygroundProgressReporter();
    reporter.failureHistoryPath = path.join(historyDirectory, 'history.json');
    reporter.selectedCheckIds = [];
    reporter.isInteractive = true;
    reporter.writeLine = (line) => output.push(line);
    const playwrightTest = {
      annotations: [{ type: 'playground-progress-total', description: '1' }],
      title: 'Board renders',
      titlePath: () => [
        'playground.spec.mjs',
        'WordPress stable',
        'Board renders',
      ],
    };

    reporter.onBegin({}, { allTests: () => [playwrightTest] });
    reporter.onTestBegin(playwrightTest);
    now = 2000;
    reporter.onStepBegin(
      playwrightTest,
      {},
      {
        category: 'test.step',
        title: 'Board is visible',
      },
    );
    now = 4500;
    tick();

    assert.ok(
      progressOutput.some((line) =>
        /\[1\/1\] \[00:03\] WordPress stable: Board is visible/.test(line),
      ),
    );
    assert.ok(
      progressOutput.every(
        (line) => !line.includes('(check ') && !line.includes('(test '),
      ),
    );

    now = 5000;
    reporter.onStepEnd(
      playwrightTest,
      {},
      {
        category: 'test.step',
        title: 'Board is visible',
      },
    );
    reporter.onTestEnd(playwrightTest, {
      status: 'passed',
      duration: 4000,
      errors: [],
    });

    now = 6000;
    reporter.isInteractive = false;
    reporter.onEnd({ status: 'passed' });

    assert.match(output[0], /finished: 1\/1 .* in 00:05\./);
    assert.equal(output[1], '  Board renders: passed');
  } finally {
    Date.now = originalNow;
    process.stdout.write = originalWrite;
    global.setInterval = originalSetInterval;
    global.clearInterval = originalClearInterval;
    fs.rmSync(historyDirectory, { recursive: true, force: true });
  }
});

test('prints failed checks in a table and saves verbose details', () => {
  const reporter = new PlaygroundProgressReporter();
  const output = [];
  const failureLogDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'playground-reporter-test-'),
  );
  const error = new Error(
    [
      '2 of 3 Playground checks failed:',
      '- [012345] "Board: card is visible": Timed out after 10000ms',
      '  Check error:',
      '    Error: expect(locator).toBeVisible()',
      '    Call log: locator was not found',
      '- [abcdef] "REST permission is denied": Expected HTTP 403, received 200',
      '  Check error:',
      '    Error: expected 403',
    ].join('\n'),
  );
  const playwrightTest = {
    title: 'board checks',
    titlePath: () => [
      'playground.spec.mjs',
      'Alpaca on WordPress stable',
      'board checks',
    ],
  };

  try {
    reporter.isInteractive = false;
    reporter.writeLine = (line) => output.push(line);
    reporter.failureLogDirectory = failureLogDirectory;
    reporter.failureHistoryPath = path.join(
      failureLogDirectory,
      '.history',
      'history.json',
    );
    reporter.runOptions = [
      'Alpaca: Current local codebase (version 2.0.0)',
      'WordPress: beta',
      'Browser: headless',
    ];
    reporter.results = [
      {
        test: playwrightTest,
        result: {
          status: 'failed',
          duration: 12_000,
          errors: [{ message: error.message, stack: error.stack }],
        },
      },
    ];

    reporter.onEnd({ status: 'failed' });

    assert.ok(output.some((line) => line === 'Failed checks:'));
    assert.ok(output.some((line) => line.includes('Board: card is visible')));
    assert.ok(
      output.some((line) => line.includes('REST permission is denied')),
    );
    assert.ok(output.some((line) => line.includes('10000ms')));
    assert.ok(output.some((line) => line.includes('012345')));
    assert.ok(
      output.some((line) =>
        line.includes('npm run playground:test <ID> [ID ...]'),
      ),
    );

    const reportName = fs
      .readdirSync(failureLogDirectory)
      .find((name) => name.startsWith('playground-test-'));
    assert.match(reportName, /^playground-test-.*\.txt$/);
    const report = fs.readFileSync(
      path.join(failureLogDirectory, reportName),
      'utf8',
    );
    assert.match(
      report,
      /Run options:\nAlpaca: Current local codebase \(version 2\.0\.0\)\nWordPress: beta\nBrowser: headless/,
    );
    assert.match(report, /Call log: locator was not found/);
    assert.match(report, /\[012345\] "Board: card is visible"/);
    assert.match(report, /Error: expected 403/);
    assert.doesNotMatch(report, /Duration:/);
    assert.deepEqual(readFailures(reporter.failureHistoryPath), [
      { id: '012345', label: 'Board: card is visible' },
      { id: 'abcdef', label: 'REST permission is denied' },
    ]);
  } finally {
    fs.rmSync(failureLogDirectory, { recursive: true, force: true });
  }
});

test('reports Playwright discovery errors when no tests complete', () => {
  const reporter = new PlaygroundProgressReporter();
  const output = [];
  const failureLogDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'playground-reporter-test-'),
  );
  const message =
    'Playground extension module /tmp/invalid.mjs must export registerChecks({ check, expect }).';
  const stack = `Error: ${message}\n    at playground.spec.mjs:111:11`;
  const result = { status: 'failed' };

  try {
    reporter.isInteractive = false;
    reporter.writeLine = (line) => output.push(line);
    reporter.failureLogDirectory = failureLogDirectory;
    reporter.onError?.({ message, stack });
    reporter.onError?.({ value: 'No tests found' });
    reporter.onBegin({}, { allTests: () => [] });

    assert.equal(reporter.onEnd(result), undefined);
    assert.equal(result.status, 'failed');

    const consoleReport = output.join('\n');
    assert.match(
      consoleReport,
      /0\/0 labelled expectations; no tests completed \(failed\)/,
    );
    assert.match(consoleReport, /Playwright errors:/);
    assert.ok(consoleReport.includes(message));
    assert.match(consoleReport, /No tests found/);
    assert.match(
      consoleReport,
      /Detailed error report: .*playground-test-.*\.txt/,
    );
    assert.doesNotMatch(consoleReport, /Failed checks:/);

    const [reportName] = fs.readdirSync(failureLogDirectory);
    const report = fs.readFileSync(
      path.join(failureLogDirectory, reportName),
      'utf8',
    );
    assert.match(report, /Suite status: failed/);
    assert.match(report, /Playwright errors:/);
    assert.ok(report.includes(stack));
    assert.match(report, /No tests found/);
  } finally {
    fs.rmSync(failureLogDirectory, { recursive: true, force: true });
  }
});

test('reports a blocked check as skipped rather than passed', () => {
  const reporter = new PlaygroundProgressReporter();
  const output = [];
  reporter.isInteractive = false;
  reporter.writeLine = (line) => output.push(line);
  reporter.onBegin(
    {},
    {
      allTests: () => [
        {
          annotations: [
            { type: 'playground-progress-total', description: '1' },
          ],
        },
      ],
    },
  );
  reporter.onStepEnd(
    {},
    {},
    {
      category: 'test.step',
      title: 'Rename [blocked by: Create]',
      annotations: [{ type: 'skip' }],
    },
  );
  reporter.onEnd({ status: 'failed' });

  assert.match(output.join('\n'), /SKIP .*Rename \[blocked by: Create\]/);
  assert.match(output.join('\n'), /1\/1 labelled expectations; 1 blocked;/);
  assert.doesNotMatch(output.join('\n'), /PASS/);
});

test('accumulates failures until a complete unfiltered successful run', () => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'playground-history-test-'),
  );
  const filePath = path.join(directory, 'history.json');
  const playwrightTest = {
    title: 'board checks',
    titlePath: () => ['Alpaca on WordPress stable', 'board checks'],
  };
  const run = ({ checkIds = [], status, errors = [], completed = 2 }) => {
    const reporter = new PlaygroundProgressReporter();
    reporter.isInteractive = false;
    reporter.writeLine = () => {};
    reporter.failureHistoryPath = filePath;
    reporter.failureLogDirectory = directory;
    reporter.selectedCheckIds = checkIds;
    reporter.tests = [playwrightTest];
    reporter.totalChecks = 2;
    reporter.completedChecks = completed;
    reporter.results = [{ test: playwrightTest, result: { status, errors } }];
    return reporter.onEnd({ status });
  };

  try {
    run({
      status: 'failed',
      errors: [{ message: '- [012345] "First check": First failure' }],
    });
    run({
      status: 'failed',
      checkIds: ['abcdef'],
      errors: [{ message: '- [abcdef] "Second check": Second failure' }],
    });
    assert.deepEqual(readFailures(filePath), [
      { id: '012345', label: 'First check' },
      { id: 'abcdef', label: 'Second check' },
    ]);

    run({ status: 'passed', checkIds: ['012345'] });
    run({ status: 'passed', completed: 1 });
    assert.equal(readFailures(filePath).length, 2);

    run({ status: 'passed' });
    assert.deepEqual(readFailures(filePath), []);
    assert.equal(fs.existsSync(filePath), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('surfaces history update errors as a failed run', () => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'playground-history-test-'),
  );
  const reporter = new PlaygroundProgressReporter();
  const output = [];
  reporter.isInteractive = false;
  reporter.writeLine = (line) => output.push(line);
  reporter.failureHistoryPath = directory;
  reporter.selectedCheckIds = [];
  reporter.tests = [{}];
  reporter.results = [
    { test: { title: 'Board' }, result: { status: 'passed' } },
  ];
  reporter.totalChecks = 1;
  reporter.completedChecks = 1;

  try {
    assert.deepEqual(reporter.onEnd({ status: 'passed' }), {
      status: 'failed',
    });
    assert.match(
      output.join('\n'),
      /Could not update Playground failure history/,
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
