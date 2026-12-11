#!/usr/bin/env node

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { stdin, stdout, stderr } = require('node:process');
const { styleText } = require('node:util');
const { readFailures } = require('./playground-failure-history');
const { resolveWordPressTargets } = require('./playground-wordpress-targets');

const rootDir = path.resolve(__dirname, '..');
const generatedRoot = path.join(rootDir, 'playground', '.generated');
const seedSourcePath = path.join(
  rootDir,
  'playground',
  'seed-demo-content.php',
);
const e2eRecipientSourcePath = path.join(
  rootDir,
  'playground',
  'seed-e2e-recipient.php',
);
const pluginSlug = 'alpaca-issue-tracker';
const githubRepository = 'https://github.com/rareview/alpaca-issue-tracker.git';
let promptApi;

/**
 * Get a command-line option value.
 *
 * @param {string} name Option name without leading dashes.
 * @return {string|undefined} Value, when supplied.
 */
function getOption(name) {
  return getOptions(name)[0];
}

/**
 * Get all command-line option values with the supplied name.
 *
 * @param {string} name Option name without leading dashes.
 * @return {string[]} Values, in command-line order.
 */
function getOptions(name) {
  const prefix = `--${name}=`;
  return process.argv
    .filter((value) => value.startsWith(prefix))
    .map((argument) => argument.slice(prefix.length));
}

/**
 * Prompt for one choice, or use its command-line value.
 *
 * @param {string}                                               name           Option name.
 * @param {string}                                               message        Prompt text.
 * @param {Array<{value: string, label: string, hint?: string}>} choices        Available choices.
 * @param {string}                                               [defaultValue] Default for non-interactive runs.
 * @return {Promise<string|symbol>} Selected value or cancellation marker.
 */
async function choose(name, message, choices, defaultValue) {
  const suppliedValue = getOption(name);
  if (suppliedValue !== undefined) {
    if (choices.some((choice) => choice.value === suppliedValue)) {
      return suppliedValue;
    }

    throw new Error(
      `Invalid --${name} value "${suppliedValue}". Choose ${choices
        .map((choice) => choice.value)
        .join(', ')}.`,
    );
  }

  if ((!stdin.isTTY || !stdout.isTTY || process.env.CI) && defaultValue) {
    return defaultValue;
  }

  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error(
      `Missing --${name} in non-interactive mode. Pass --${name}=<${choices
        .map((choice) => choice.value)
        .join('|')}>.`,
    );
  }

  return promptApi.select({
    message,
    options: choices,
    initialValue: defaultValue,
  });
}

/**
 * Select all checks or checks from the user's failure history.
 *
 * @param {Object}                             prompts  Clack prompt API.
 * @param {Array<{id: string, label: string}>} failures Recorded failures.
 * @return {Promise<{checkIds: string[], plan: string}|symbol>} Selected checks or cancellation marker.
 */
async function chooseFailedChecks(prompts, failures) {
  if (failures.length === 0) {
    prompts.log.info('No recent test failures recorded.');
    return { checkIds: [], plan: 'All tests' };
  }

  const selection = await prompts.select({
    message: 'Which checks should run?',
    options: [
      { value: 'all', label: 'All tests', hint: 'Default' },
      { value: 'recent', label: 'Recent failures' },
      ...failures.map(({ id, label }) => ({
        value: id,
        label: `${id} - ${label}`,
      })),
    ],
    initialValue: 'all',
  });
  if (prompts.isCancel(selection)) {
    return selection;
  }
  if (selection === 'recent') {
    return {
      checkIds: failures.map(({ id }) => id),
      plan: `Recent failures (including prerequisites)\n${failures
        .map(({ id, label }) => `  ${id} - ${label}`)
        .join('\n')}`,
    };
  }
  if (selection === 'all') {
    return { checkIds: [], plan: 'All tests' };
  }
  const failure = failures.find(({ id }) => id === selection);
  if (!failure) {
    throw new Error(`Unknown Playground failure selection: ${selection}`);
  }
  return {
    checkIds: [failure.id],
    plan: `${failure.id} - ${failure.label} (including prerequisites)`,
  };
}

/**
 * Run a command and capture its output unless it should inherit the terminal.
 *
 * @param {string}   command           Command name.
 * @param {string[]} args              Command arguments.
 * @param {Object}   options           Command options.
 * @param {string}   [options.cwd]     Working directory.
 * @param {Object}   [options.env]     Environment variables.
 * @param {boolean}  [options.inherit] Inherit terminal streams.
 * @return {Promise<{stdout: string, stderr: string}>} Command output.
 */
function runCommand(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: options.cwd || rootDir,
    env: options.env || process.env,
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });

  return new Promise((resolve, reject) => {
    let commandStdout = '';
    let commandStderr = '';

    if (!options.inherit) {
      child.stdout.on('data', (chunk) => {
        commandStdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        commandStderr += chunk.toString();
      });
    }

    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolve({ stdout: commandStdout, stderr: commandStderr });
        return;
      }

      const output = [commandStdout, commandStderr].filter(Boolean).join('\n');
      reject(
        new Error(
          `${command} exited with ${code === null ? `signal ${signal}` : `status ${code}`}.${output ? `\n${output}` : ''}`,
        ),
      );
    });
  });
}

/**
 * Show progress around an asynchronous preparation step.
 *
 * @param {boolean}                        interactive    Whether to render a terminal spinner.
 * @param {string}                         message        Progress message.
 * @param {string|((result: *) => string)} successMessage Completion message.
 * @param {() => Promise<*>}               action         Asynchronous work.
 * @return {Promise<*>} Action result.
 */
async function runStage(interactive, message, successMessage, action) {
  if (!interactive) {
    stdout.write(`${message}...\n`);
    const result = await action();
    stdout.write(
      `${typeof successMessage === 'function' ? successMessage(result) : successMessage}\n`,
    );
    return result;
  }

  const stageSpinner = promptApi.spinner();
  stageSpinner.start(message);
  try {
    const result = await action();
    stageSpinner.stop(
      typeof successMessage === 'function'
        ? successMessage(result)
        : successMessage,
    );
    return result;
  } catch (error) {
    stageSpinner.stop(`${message} failed`);
    throw error;
  }
}

/**
 * Run an npm script and surface any failure.
 *
 * @param {string} scriptName npm script name.
 * @param {string} [cwd]      Working directory.
 * @return {Promise<void>} Resolves when the script succeeds.
 */
async function runNpmScript(scriptName, cwd) {
  await runCommand('npm', ['run', scriptName], {
    cwd,
    env: {
      ...process.env,
      COLUMNS: process.env.COLUMNS || '120',
      LINES: process.env.LINES || '40',
    },
  });
}

/**
 * Select and validate a GitHub branch name.
 *
 * @param {boolean} interactive Whether to prompt for a branch.
 * @return {Promise<string|symbol>} Branch name or cancellation marker.
 */
async function chooseGithubBranch(interactive) {
  let branch = getOption('branch');
  if (branch === undefined) {
    branch = interactive
      ? await promptApi.text({
          message: 'Which GitHub branch?',
          placeholder: 'main',
          defaultValue: 'main',
        })
      : 'main';
  }

  if (promptApi.isCancel(branch)) {
    return branch;
  }

  if (!branch || branch.trim() !== branch) {
    throw new Error('Provide a valid GitHub branch name with --branch.');
  }

  return branch;
}

/**
 * Fetch a GitHub branch into a host directory using a Playground resource.
 *
 * @param {string} branch       GitHub branch name.
 * @param {string} checkoutPath Destination directory.
 * @return {Promise<void>} Resolves when the branch is available locally.
 */
async function fetchGithubBranch(branch, checkoutPath) {
  const { runCLI } = await import('@wp-playground/cli');
  await runCLI({
    command: 'run-blueprint',
    php: '8.2',
    wp: 'latest',
    mount: [{ hostPath: checkoutPath, vfsPath: '/tmp/alpaca-github-source' }],
    blueprint: {
      steps: [
        {
          step: 'writeFiles',
          writeToPath: '/tmp/alpaca-github-source',
          filesTree: {
            resource: 'git:directory',
            url: githubRepository,
            ref: branch,
            refType: 'branch',
          },
        },
      ],
    },
  });
}

/**
 * Download the latest public plugin archive from WordPress.org.
 *
 * @param {string} outputPath Plugin ZIP destination.
 * @return {Promise<string>} Downloaded release version.
 */
async function downloadPublicRelease(outputPath) {
  const apiUrl = new URL('https://api.wordpress.org/plugins/info/1.2/');
  apiUrl.searchParams.set('action', 'plugin_information');
  apiUrl.searchParams.set('request[slug]', pluginSlug);

  const apiResponse = await fetch(apiUrl);
  if (!apiResponse.ok) {
    throw new Error(
      `WordPress.org plugin API returned HTTP ${apiResponse.status}.`,
    );
  }

  const pluginInfo = await apiResponse.json();
  if (
    typeof pluginInfo.download_link !== 'string' ||
    pluginInfo.download_link.length === 0
  ) {
    throw new Error('WordPress.org did not return a plugin download link.');
  }

  const zipResponse = await fetch(pluginInfo.download_link);
  if (!zipResponse.ok) {
    throw new Error(`Plugin ZIP download returned HTTP ${zipResponse.status}.`);
  }

  const zipContents = Buffer.from(await zipResponse.arrayBuffer());
  if (zipContents.length < 1000) {
    throw new Error('Downloaded plugin ZIP is unexpectedly small.');
  }

  fs.writeFileSync(outputPath, zipContents);
  return pluginInfo.version || 'latest';
}

/**
 * Extract a plugin archive to a temporary directory.
 *
 * @param {string} zipPath         Plugin ZIP path.
 * @param {string} destinationPath Extraction directory.
 * @return {Promise<string>} Extracted plugin directory.
 */
async function extractPluginArchive(zipPath, destinationPath) {
  const listing = await runCommand('unzip', ['-Z1', zipPath]);
  const entries = listing.stdout.split(/\r?\n/).filter(Boolean);

  for (const entry of entries) {
    const pathSegments = entry.split(/[\\/]/);
    if (
      path.isAbsolute(entry) ||
      /^[a-zA-Z]:/.test(entry) ||
      pathSegments.includes('..')
    ) {
      throw new Error(`Plugin ZIP contains an unsafe path: ${entry}`);
    }
  }

  fs.mkdirSync(destinationPath, { recursive: true });
  await runCommand('unzip', ['-q', '-o', zipPath, '-d', destinationPath]);

  const mainFile = 'alpacaissuetracker.php';
  if (fs.existsSync(path.join(destinationPath, mainFile))) {
    return destinationPath;
  }

  const nestedPluginPath = path.join(destinationPath, pluginSlug);
  if (fs.existsSync(path.join(nestedPluginPath, mainFile))) {
    return nestedPluginPath;
  }

  throw new Error(
    `The downloaded ZIP does not contain ${mainFile} at its root or in ${pluginSlug}/.`,
  );
}

/**
 * Read the plugin version from its main file header.
 *
 * @param {string} pluginPath Extracted plugin directory.
 * @return {string} Plugin version.
 */
function getPluginVersion(pluginPath) {
  const pluginFile = path.join(pluginPath, 'alpacaissuetracker.php');
  const pluginContents = fs.readFileSync(pluginFile, 'utf8');
  const versionMatch = pluginContents.match(
    /^\s*\*?\s*Version:\s*(\S.*?)\s*$/im,
  );

  if (!versionMatch) {
    throw new Error(`Could not read the plugin version from ${pluginFile}.`);
  }

  return versionMatch[1];
}

/**
 * Execute the Playwright suite with paths to the prepared plugin and fixture.
 *
 * @param {string}   pluginPath       Extracted plugin archive directory.
 * @param {string}   fixturePath      Directory containing the seed file.
 * @param {string[]} wordpressTargets WordPress channels to test.
 * @param {string[]} extensionModules Paths to extra check modules.
 * @param {string}   browserMode      Browser visibility mode.
 * @param {string[]} runOptions       Selected run options for failure reports.
 * @param {string[]} checkIds         Selected check identifiers.
 * @return {Promise<void>}
 */
async function runPlaywright(
  pluginPath,
  fixturePath,
  wordpressTargets,
  extensionModules,
  browserMode,
  runOptions,
  checkIds,
) {
  const executable = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const args = ['playwright', 'test'];
  if (browserMode === 'headed') {
    args.push('--headed');
  }

  await runCommand(executable, args, {
    inherit: true,
    env: {
      ...process.env,
      COLUMNS: process.env.COLUMNS || '120',
      LINES: process.env.LINES || '40',
      ALPACA_E2E_PLUGIN_PATH: pluginPath,
      ALPACA_E2E_FIXTURE_PATH: fixturePath,
      ALPACA_E2E_WORDPRESS_TARGETS: wordpressTargets.join(','),
      ALPACA_E2E_EXTENSION_MODULES: JSON.stringify(extensionModules),
      ALPACA_E2E_RUN_OPTIONS: runOptions.join('\n'),
      ALPACA_E2E_CHECK_IDS: JSON.stringify(checkIds),
    },
  });
}

/**
 * Run the interactive, disposable Playground regression workflow.
 *
 * @return {Promise<void>} Resolves when all selected browser checks pass.
 */
async function main() {
  if (process.argv.includes('--help')) {
    stdout.write(
      'Usage: npm run playground:test [--] [check-id ...] [--source=release|current|github --branch=<name> --wp=both|beta|stable --browser=headless|headed --extension=<module.mjs> ...]\n',
    );
    return;
  }

  promptApi = await import('@clack/prompts');
  const interactive = Boolean(stdin.isTTY && stdout.isTTY && !process.env.CI);
  if (interactive) {
    promptApi.intro('Alpaca Playground regression tests');
  }

  let runDirectory;
  let githubCheckoutDirectory;

  try {
    let checkIds = process.argv
      .slice(2)
      .filter((value) => !value.startsWith('--'));
    if (checkIds.some((id) => !/^[a-f0-9]{6}$/.test(id))) {
      throw new Error(
        'Provide 6-character check IDs from the failure table, separated by spaces.',
      );
    }
    let checkPlan = 'All tests';
    if (checkIds.length > 0) {
      checkPlan = `Selected IDs: ${checkIds.join(', ')} (including prerequisites)`;
    }
    if (interactive && checkIds.length === 0) {
      const failures = readFailures();
      const selection = await chooseFailedChecks(promptApi, failures);
      if (promptApi.isCancel(selection)) {
        promptApi.cancel('Test cancelled.');
        return;
      }
      checkIds = selection.checkIds;
      checkPlan = selection.plan;
    }
    const extensionModules = getOptions('extension').map((modulePath) => {
      if (!modulePath) {
        throw new Error('The --extension option requires a module path.');
      }

      const resolvedPath = path.resolve(process.cwd(), modulePath);
      if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
        throw new Error(
          `Playground extension module is not a file: ${resolvedPath}`,
        );
      }

      return resolvedPath;
    });

    const source = await choose('source', 'Which Alpaca version?', [
      {
        value: 'current',
        label: 'Current local codebase',
        hint: 'Lint, build, and test the packaged ZIP from this checkout',
      },
      {
        value: 'release',
        label: 'Latest public WordPress.org release',
        hint: 'Download the latest published plugin ZIP',
      },
      {
        value: 'github',
        label: 'GitHub branch',
        hint: 'Build and test fetched source (main by default)',
      },
    ]);
    if (promptApi.isCancel(source)) {
      promptApi.cancel('Test cancelled.');
      return;
    }

    let branch;
    if (source === 'github') {
      branch = await chooseGithubBranch(interactive);
      if (promptApi.isCancel(branch)) {
        promptApi.cancel('Test cancelled.');
        return;
      }
    } else if (getOption('branch') !== undefined) {
      throw new Error('--branch can only be used with --source=github.');
    }

    const wpSelection = await choose('wp', 'Which WordPress versions?', [
      {
        value: 'both',
        label: 'Beta and latest stable',
        hint: 'Recommended: compare both fresh instances',
      },
      { value: 'beta', label: 'Beta only' },
      { value: 'stable', label: 'Latest stable only' },
    ]);
    if (promptApi.isCancel(wpSelection)) {
      promptApi.cancel('Test cancelled.');
      return;
    }

    const browserMode = await choose(
      'browser',
      'How should browser checks run?',
      [
        {
          value: 'headless',
          label: 'Headless',
          hint: 'Run without a visible browser',
        },
        {
          value: 'headed',
          label: 'Visible browser',
          hint: 'Watch the checks in Chromium',
        },
      ],
      'headless',
    );
    if (promptApi.isCancel(browserMode)) {
      promptApi.cancel('Test cancelled.');
      return;
    }

    const { targets: wordpressTargets, skippedBeta } =
      await resolveWordPressTargets(wpSelection);
    let sourceLabel = 'Latest public WordPress.org release';
    if (source === 'current') {
      sourceLabel = 'Current local codebase';
    } else if (source === 'github') {
      sourceLabel = `GitHub branch: ${branch}`;
    }
    const wordpressLabel = wordpressTargets
      .map((target) => (target === 'stable' ? 'latest stable' : target))
      .join(' and ');
    const targetNotes = [];
    if (skippedBeta) {
      targetNotes.push(
        'Skipped beta: WordPress does not currently offer a beta or release candidate.',
      );
    }
    const planLines = [
      `Plugin: ${sourceLabel}`,
      `WordPress: ${wordpressLabel}`,
      `Browser: ${browserMode === 'headed' ? 'visible' : 'headless'}`,
      `Tests: ${checkPlan}`,
      ...targetNotes,
    ];
    if (extensionModules.length > 0) {
      planLines.push(
        `Extension checks: ${extensionModules
          .map((modulePath) => path.basename(modulePath))
          .join(', ')}`,
      );
    }

    if (interactive) {
      promptApi.note(planLines.join('\n'), 'Test plan');
    } else {
      stdout.write(`${planLines.join('\n')}\n`);
    }

    fs.mkdirSync(generatedRoot, { recursive: true });
    runDirectory = fs.mkdtempSync(path.join(generatedRoot, 'playground-test-'));

    const pluginZipPath = path.join(runDirectory, 'alpaca.zip');
    if (source === 'current') {
      await runStage(interactive, 'Linting project files', 'Lint passed', () =>
        runNpmScript('lint'),
      );
      await runStage(
        interactive,
        'Building plugin ZIP',
        'Plugin ZIP built',
        () => runNpmScript('zip'),
      );
      fs.copyFileSync(
        path.join(rootDir, 'alpaca-issue-tracker.zip'),
        pluginZipPath,
      );
    } else if (source === 'github') {
      githubCheckoutDirectory = fs.mkdtempSync(
        path.join(os.tmpdir(), 'alpaca-playground-github-'),
      );
      const checkoutPath = path.join(githubCheckoutDirectory, 'checkout');
      fs.mkdirSync(checkoutPath);
      await runStage(
        interactive,
        `Fetching GitHub branch ${branch} with Playground`,
        'GitHub branch fetched',
        () => fetchGithubBranch(branch, checkoutPath),
      );
      await runStage(
        interactive,
        'Installing branch dependencies',
        'Branch dependencies installed',
        async () => {
          await runCommand('npm', ['ci'], { cwd: checkoutPath });
          await runCommand('composer', ['install', '--no-interaction'], {
            cwd: checkoutPath,
          });
        },
      );
      await runStage(interactive, 'Linting branch files', 'Lint passed', () =>
        runNpmScript('lint', checkoutPath),
      );
      await runStage(
        interactive,
        'Building branch plugin ZIP',
        'Plugin ZIP built',
        () => runNpmScript('zip', checkoutPath),
      );
      fs.copyFileSync(
        path.join(checkoutPath, 'alpaca-issue-tracker.zip'),
        pluginZipPath,
      );
    } else {
      const releaseVersion = await runStage(
        interactive,
        'Downloading latest WordPress.org release',
        (version) => `Release ${version} downloaded`,
        () => downloadPublicRelease(pluginZipPath),
      );
      if (!interactive) {
        stdout.write(`Downloaded Alpaca ${releaseVersion}.\n`);
      }
    }

    const pluginPath = await runStage(
      interactive,
      'Validating and extracting plugin ZIP',
      'Packaged plugin ready',
      () =>
        extractPluginArchive(
          pluginZipPath,
          path.join(runDirectory, 'extracted-plugin'),
        ),
    );
    const pluginVersion = getPluginVersion(pluginPath);
    const fixturePath = path.join(runDirectory, 'fixtures');
    fs.mkdirSync(fixturePath, { recursive: true });
    fs.copyFileSync(
      seedSourcePath,
      path.join(fixturePath, 'seed-demo-content.php'),
    );
    fs.copyFileSync(
      e2eRecipientSourcePath,
      path.join(fixturePath, 'seed-e2e-recipient.php'),
    );

    if (interactive) {
      promptApi.note(
        'Playwright will launch disposable Playground instances and report each test as it finishes.',
        'Browser checks',
      );
    }
    await runPlaywright(
      pluginPath,
      fixturePath,
      wordpressTargets,
      extensionModules,
      browserMode,
      [
        `Alpaca: ${sourceLabel} (version ${pluginVersion})`,
        `WordPress: ${wordpressLabel}`,
        `Browser: ${browserMode === 'headed' ? 'visible' : 'headless'}`,
        `Tests: ${checkPlan}`,
        ...targetNotes,
        ...extensionModules.map(
          (modulePath) => `Extension checks: ${path.basename(modulePath)}`,
        ),
      ],
      checkIds,
    );

    if (interactive) {
      promptApi.outro('All selected Playground checks passed.');
    } else {
      stdout.write('All selected Playground checks passed.\n');
    }
  } finally {
    if (githubCheckoutDirectory) {
      fs.rmSync(githubCheckoutDirectory, { recursive: true, force: true });
    }
    if (runDirectory) {
      fs.rmSync(runDirectory, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  main().catch((error) => {
    if (promptApi && stdin.isTTY && stderr.isTTY) {
      promptApi.log.error(
        styleText(['red', 'bold'], `Playground tests failed: ${error.message}`),
        { output: stderr },
      );
    } else {
      stderr.write(`Playground tests failed: ${error.message}\n`);
    }
    process.exitCode = 1;
  });
}

module.exports = { chooseFailedChecks };
