const fs = require('node:fs');
const path = require('node:path');
const {
  historyPath,
  recordFailures,
  clearFailures,
} = require('./playground-failure-history');

const progressAnnotation = 'playground-progress-total';
const failureLinePattern = /^- \[([a-f0-9]{6})\] ("(?:\\.|[^"\\])*"): (.+)$/;
const noErrorDetails = 'No error details were provided by Playwright.';

function formatDuration(duration) {
  const totalSeconds = Math.floor(duration / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

class PlaygroundProgressReporter {
  constructor() {
    this.isInteractive = Boolean(process.stdout.isTTY) && !process.env.CI;
    this.hasColor = this.isInteractive && process.env.NO_COLOR === undefined;
    this.totalChecks = 0;
    this.completedChecks = 0;
    this.blockedChecks = 0;
    this.tests = [];
    this.results = [];
    this.runErrors = [];
    this.suiteStartedAt = 0;
    this.activeTest = null;
    this.activeLabel = '';
    this.activeState = 'start';
    this.elapsedInterval = null;
    this.failureLogDirectory = path.join(__dirname, '..', 'playground', 'log');
    this.failureHistoryPath = historyPath;
    this.selectedCheckIds = JSON.parse(
      process.env.ALPACA_E2E_CHECK_IDS || '[]',
    );
    this.runOptions = (process.env.ALPACA_E2E_RUN_OPTIONS || '')
      .split(/\r?\n/)
      .filter(Boolean);
  }

  onBegin(_config, suite) {
    this.suiteStartedAt = Date.now();
    this.tests = suite.allTests();
    this.totalChecks = this.tests.reduce((total, test) => {
      const annotation = test.annotations.find(
        (item) => item.type === progressAnnotation,
      );
      const checkCount = Number(annotation?.description);

      if (!Number.isInteger(checkCount) || checkCount < 1) {
        throw new Error(
          `Test "${test.title}" must declare a positive ${progressAnnotation} annotation.`,
        );
      }

      return total + checkCount;
    }, 0);

    this.render('Preparing browser checks', 'start');
  }

  onTestBegin(test) {
    const suitePath = test.titlePath();
    const suiteTitle =
      suitePath.length > 1 ? suitePath[suitePath.length - 2] : test.title;

    this.activeTest = test;
    this.activeLabel = `Starting ${suiteTitle}`;
    this.activeState = 'start';
    this.startElapsedTimer();
    this.render(this.activeLabel, this.activeState);
  }

  onStepBegin(test, _result, step) {
    if (step.category !== 'test.step') {
      return;
    }

    const suitePath = test.titlePath();
    const suiteTitle =
      suitePath.length > 1 ? suitePath[suitePath.length - 2] : test.title;

    this.activeLabel = `${suiteTitle}: ${step.title}`;
    this.activeState = 'running';
    this.render(this.activeLabel, this.activeState);
  }

  onStepEnd(_test, _result, step) {
    if (step.category !== 'test.step') {
      return;
    }

    this.completedChecks += 1;
    this.activeLabel = step.title;
    this.activeState = step.error ? 'failed' : 'passed';
    if (step.annotations?.some(({ type }) => type === 'skip')) {
      this.blockedChecks += 1;
      this.activeState = 'blocked';
    }
    this.render(this.activeLabel, this.activeState);
  }

  onTestEnd(test, result) {
    this.results.push({ test, result });
    this.stopElapsedTimer();
    this.activeTest = null;
  }

  onError(error) {
    this.runErrors.push(error);
  }

  onEnd(result) {
    this.stopElapsedTimer();
    if (this.isInteractive) {
      process.stdout.write('\n');
    }

    const counts = this.results.reduce((summary, entry) => {
      summary[entry.result.status] = (summary[entry.result.status] || 0) + 1;
      return summary;
    }, {});
    const testSummary = Object.entries(counts)
      .map(([status, count]) => `${count} ${status}`)
      .join(', ');
    const summary =
      `Browser checks finished: ${this.completedChecks}/${this.totalChecks} labelled expectations; ` +
      (this.blockedChecks ? `${this.blockedChecks} blocked; ` : '') +
      `${testSummary || 'no tests completed'} (${result.status}) in ` +
      `${formatDuration(Date.now() - this.suiteStartedAt)}.`;

    this.writeLine(
      result.status === 'passed'
        ? this.color(summary, '32')
        : this.color(summary, '31'),
    );

    const failedResults = this.results.filter(
      ({ result: testResult }) =>
        !['passed', 'skipped'].includes(testResult.status),
    );
    const failures = failedResults.flatMap(({ test, result: testResult }) =>
      this.getFailures(test, testResult),
    );
    if (failedResults.length > 0) {
      this.writeLine('');
      this.writeLine('Failed checks:');
      this.writeFailureTable(failures);
      if (failures.some(({ id }) => id)) {
        this.writeLine(
          'Rerun checks with: npm run playground:test <ID> [ID ...]',
        );
      }
    }

    if (this.runErrors.length > 0) {
      this.writeLine('');
      this.writeLine('Playwright errors:');
      for (const error of this.runErrors) {
        const message =
          error.message || error.value || error.stack || noErrorDetails;
        this.writeLine(`  ${message.trim().split(/\r?\n/, 1)[0]}`);
      }
    }

    let historyError = false;
    try {
      const failedChecks = failures
        .filter(({ id }) => id)
        .map(({ id, check }) => ({ id, label: check }));
      if (failedChecks.length > 0) {
        recordFailures(failedChecks, this.failureHistoryPath);
      } else if (
        result.status === 'passed' &&
        this.selectedCheckIds.length === 0 &&
        this.runErrors.length === 0 &&
        this.tests.length > 0 &&
        this.results.length === this.tests.length &&
        this.results.every(
          ({ result: testResult }) => testResult.status === 'passed',
        ) &&
        this.totalChecks > 0 &&
        this.completedChecks === this.totalChecks &&
        this.blockedChecks === 0
      ) {
        clearFailures(this.failureHistoryPath);
      }
    } catch (error) {
      this.writeLine(
        `Could not update Playground failure history: ${error.message}`,
      );
      historyError = true;
    }

    if (failedResults.length > 0 || this.runErrors.length > 0) {
      const reportPath = this.writeFailureReport(result, failedResults);
      this.writeLine(
        `Detailed error report: ${path.relative(
          path.join(__dirname, '..'),
          reportPath,
        )}`,
      );
      return historyError ? { status: 'failed' } : undefined;
    }

    for (const { test, result: testResult } of this.results) {
      this.writeLine(`  ${test.title}: ${testResult.status}`);
    }
    if (historyError) {
      return { status: 'failed' };
    }
  }

  getFailures(test, testResult) {
    const errors = testResult.errors || [];
    const checkFailures = errors.flatMap((error) => {
      const message = error.message || '';
      const suitePath = test.titlePath();
      const targetTitle = suitePath.find((title) =>
        title.startsWith('Alpaca on WordPress '),
      );
      const target = targetTitle
        ? targetTitle.replace('Alpaca on WordPress ', '')
        : 'unknown';

      return message
        .split(/\r?\n/)
        .map((line) => line.match(failureLinePattern))
        .filter(Boolean)
        .map((match) => ({
          target,
          id: match[1],
          check: JSON.parse(match[2]),
          reason: match[3],
        }));
    });

    if (checkFailures.length > 0) {
      return checkFailures;
    }

    const suitePath = test.titlePath();
    const targetTitle = suitePath.find((title) =>
      title.startsWith('Alpaca on WordPress '),
    );
    const target = targetTitle
      ? targetTitle.replace('Alpaca on WordPress ', '')
      : 'unknown';
    const firstError = errors.find((error) => error.message);

    return [
      {
        target,
        check: test.title,
        reason: firstError
          ? firstError.message.split(/\r?\n/, 1)[0].replace(/^Error:\s*/, '')
          : `Test ${testResult.status}`,
      },
    ];
  }

  writeFailureTable(failures) {
    const columns = [
      { title: 'WordPress', width: 12, key: 'target' },
      { title: 'ID', width: 6, key: 'id' },
      { title: 'Check', width: 42, key: 'check' },
      { title: 'Failure', width: 56, key: 'reason' },
    ];
    const border =
      '+' + columns.map(({ width }) => '-'.repeat(width + 2)).join('+') + '+';
    const formatRow = (values) =>
      `| ${values
        .map((value, index) => {
          const width = columns[index].width;
          const text =
            value.length > width ? `${value.slice(0, width - 3)}...` : value;

          return text.padEnd(width);
        })
        .join(' | ')} |`;

    this.writeLine(border);
    this.writeLine(formatRow(columns.map(({ title }) => title)));
    this.writeLine(border);
    for (const failure of failures) {
      this.writeLine(
        formatRow(columns.map(({ key }) => String(failure[key] || ''))),
      );
    }
    this.writeLine(border);
  }

  writeFailureReport(result, failedResults) {
    const timestamp = new Date().toISOString();
    const fileTimestamp = timestamp.replace(/[:.]/g, '-');
    const reportPath = path.join(
      this.failureLogDirectory,
      `playground-test-${fileTimestamp}.txt`,
    );
    const runOptionsSection = ['Run options:', ...this.runOptions].join('\n');
    const sections = [
      'Playground test failure report',
      `Generated: ${timestamp}`,
      runOptionsSection,
      `Suite status: ${result.status}`,
    ];

    if (this.runErrors.length > 0) {
      const errors = this.runErrors.map(
        (error) =>
          error.stack || error.message || error.value || noErrorDetails,
      );
      sections.push(`Playwright errors:\n${errors.join('\n\n')}`);
    }

    for (const { test, result: testResult } of failedResults) {
      const errors = (testResult.errors || [])
        .map((error) => error.stack || error.message || String(error))
        .join('\n\n');

      sections.push(
        [
          `Test: ${test.titlePath().join(' > ')}`,
          `Status: ${testResult.status}`,
          'Errors:',
          errors || noErrorDetails,
        ].join('\n'),
      );
    }

    fs.mkdirSync(this.failureLogDirectory, { recursive: true });
    fs.writeFileSync(reportPath, `${sections.join('\n\n')}\n`, 'utf8');
    return reportPath;
  }

  startElapsedTimer() {
    this.stopElapsedTimer();
    this.elapsedInterval = setInterval(() => {
      if (!this.activeTest) {
        return;
      }

      if (this.isInteractive) {
        this.render(this.activeLabel, this.activeState);
        return;
      }

      const elapsedSeconds = Math.floor(
        (Date.now() - this.suiteStartedAt) / 1000,
      );
      if (elapsedSeconds > 0 && elapsedSeconds % 10 === 0) {
        this.render(this.activeLabel, this.activeState);
      }
    }, 1000);
  }

  stopElapsedTimer() {
    if (this.elapsedInterval) {
      clearInterval(this.elapsedInterval);
      this.elapsedInterval = null;
    }
  }

  render(label, state) {
    const isRunning = state === 'running';
    const progress = Math.min(
      this.totalChecks,
      this.completedChecks + (isRunning ? 1 : 0),
    );
    const elapsedLabel = `[${formatDuration(Date.now() - this.suiteStartedAt)}]`;

    if (!this.isInteractive) {
      if (state === 'start') {
        this.writeLine(
          `[${progress}/${this.totalChecks}] ${elapsedLabel} ${label}`,
        );
        return;
      }

      if (state === 'running') {
        this.writeLine(
          `[${progress}/${this.totalChecks}] ${elapsedLabel} Running: ${label}`,
        );
        return;
      }

      const markers = { passed: 'PASS', failed: 'FAIL', blocked: 'SKIP' };
      const marker = markers[state];
      this.writeLine(
        `${marker} [${this.completedChecks}/${this.totalChecks}] ${elapsedLabel} ${label}`,
      );
      return;
    }

    const barWidth = 20;
    const filledWidth =
      this.totalChecks === 0
        ? 0
        : Math.floor((progress / this.totalChecks) * barWidth);
    const bar = '#'.repeat(filledWidth) + '-'.repeat(barWidth - filledWidth);
    const progressLabel = `[${progress}/${this.totalChecks}]`;
    const timerWidth = elapsedLabel.length;
    const terminalWidth = process.stdout.columns || 100;
    const availableLabelWidth = Math.max(
      12,
      terminalWidth - barWidth - progressLabel.length - timerWidth - 7,
    );
    const visibleLabel =
      label.length > availableLabelWidth
        ? `${label.slice(0, availableLabelWidth - 3)}...`
        : label;
    let colorCode = '36';
    if (state === 'passed') {
      colorCode = '32';
    } else if (state === 'failed') {
      colorCode = '31';
    } else if (state === 'blocked') {
      colorCode = '33';
    }
    const line = `${this.color(`[${bar}]`, colorCode)} ${progressLabel} ${elapsedLabel} ${this.color(visibleLabel, colorCode)}`;

    process.stdout.write(`\r\x1b[2K${line}`);
  }

  writeLine(message) {
    process.stdout.write(`${message}\n`);
  }

  color(value, code) {
    if (!this.hasColor) {
      return value;
    }

    return `\u001b[${code}m${value}\u001b[0m`;
  }
}

module.exports = PlaygroundProgressReporter;
