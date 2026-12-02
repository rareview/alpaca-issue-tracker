const progressAnnotation = 'playground-progress-total';

class PlaygroundProgressReporter {
  constructor() {
    this.isInteractive = Boolean(process.stdout.isTTY) && !process.env.CI;
    this.hasColor = this.isInteractive && process.env.NO_COLOR === undefined;
    this.totalChecks = 0;
    this.completedChecks = 0;
    this.tests = [];
    this.results = [];
  }

  onBegin(_config, suite) {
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

    this.render(`Starting ${suiteTitle}`, 'start');
  }

  onStepBegin(test, _result, step) {
    if (step.category !== 'test.step') {
      return;
    }

    const suitePath = test.titlePath();
    const suiteTitle =
      suitePath.length > 1 ? suitePath[suitePath.length - 2] : test.title;

    this.render(`${suiteTitle}: ${step.title}`, 'running');
  }

  onStepEnd(_test, _result, step) {
    if (step.category !== 'test.step') {
      return;
    }

    this.completedChecks += 1;
    this.render(step.title, step.error ? 'failed' : 'passed');
  }

  onTestEnd(test, result) {
    this.results.push({ test, result });
  }

  onEnd(result) {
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
      `${testSummary || 'no tests completed'} (${result.status}).`;

    this.writeLine(
      result.status === 'passed'
        ? this.color(summary, '32')
        : this.color(summary, '31'),
    );

    for (const { test, result: testResult } of this.results) {
      if (testResult.status === 'passed') {
        continue;
      }

      this.writeLine(`  ${test.title}: ${testResult.status}`);
      for (const error of testResult.errors) {
        if (error.message) {
          this.writeLine(`    ${error.message}`);
        }
      }
    }
  }

  render(label, state) {
    const isRunning = state === 'running';
    const progress = Math.min(
      this.totalChecks,
      this.completedChecks + (isRunning ? 1 : 0),
    );

    if (!this.isInteractive) {
      if (state === 'start') {
        this.writeLine(`[${progress}/${this.totalChecks}] ${label}`);
        return;
      }

      if (state === 'running') {
        this.writeLine(`[${progress}/${this.totalChecks}] Running: ${label}`);
        return;
      }

      const marker = state === 'passed' ? 'PASS' : 'FAIL';
      this.writeLine(
        `${marker} [${this.completedChecks}/${this.totalChecks}] ${label}`,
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
    const terminalWidth = process.stdout.columns || 100;
    const availableLabelWidth = Math.max(
      12,
      terminalWidth - barWidth - progressLabel.length - 5,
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
    }
    const line = `${this.color(`[${bar}]`, colorCode)} ${progressLabel} ${this.color(visibleLabel, colorCode)}`;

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
