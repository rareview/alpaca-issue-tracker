const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const PlaygroundProgressReporter = require('../../scripts/playwright-progress-reporter');

test('shows only the total elapsed time before the progress label', () => {
  const originalNow = Date.now;
  const originalSetInterval = global.setInterval;
  const originalClearInterval = global.clearInterval;
  const originalWrite = process.stdout.write;
  const progressOutput = [];
  const output = [];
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
      '- Board card is visible: Timed out after 10000ms',
      '  Check error:',
      '    Error: expect(locator).toBeVisible()',
      '    Call log: locator was not found',
      '- REST permission is denied: Expected HTTP 403, received 200',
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
    assert.ok(output.some((line) => line.includes('Board card is visible')));
    assert.ok(
      output.some((line) => line.includes('REST permission is denied')),
    );
    assert.ok(output.some((line) => line.includes('10000ms')));

    const reportName = fs.readdirSync(failureLogDirectory)[0];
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
    assert.match(report, /Error: expected 403/);
    assert.doesNotMatch(report, /Duration:/);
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
