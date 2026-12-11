const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const historyPath = path.join(
  os.homedir(),
  '.alpaca-issue-tracker',
  'playground-failures.json',
);

/**
 * Read the current user's previously failed checks.
 *
 * @param {string} [filePath] Failure history path.
 * @return {Array<{id: string, label: string}>} Recorded failures.
 */
function readFailures(filePath = historyPath) {
  let contents;
  try {
    contents = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  const failures = JSON.parse(contents);
  if (
    !Array.isArray(failures) ||
    failures.some(
      (failure) =>
        !failure ||
        typeof failure.id !== 'string' ||
        !/^[a-f0-9]{6}$/.test(failure.id) ||
        typeof failure.label !== 'string' ||
        !failure.label.trim(),
    ) ||
    new Set(failures.map(({ id }) => id)).size !== failures.length
  ) {
    throw new Error(`Invalid Playground failure history: ${filePath}`);
  }
  return failures;
}

/**
 * Add failed checks to the current user's history.
 *
 * @param {Array<{id: string, label: string}>} failures   New failures.
 * @param {string}                             [filePath] Failure history path.
 * @return {void}
 */
function recordFailures(failures, filePath = historyPath) {
  const byId = new Map(
    readFailures(filePath).map((failure) => [failure.id, failure]),
  );
  for (const failure of failures) {
    const previous = byId.get(failure.id);
    if (previous && previous.label !== failure.label) {
      throw new Error(`Conflicting Playground failure ID ${failure.id}.`);
    }
    byId.set(failure.id, failure);
  }

  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporaryDirectory = fs.mkdtempSync(path.join(directory, '.failures-'));
  try {
    const temporaryFile = path.join(temporaryDirectory, 'history.json');
    fs.writeFileSync(
      temporaryFile,
      `${JSON.stringify([...byId.values()], null, 2)}\n`,
      { mode: 0o600 },
    );
    fs.renameSync(temporaryFile, filePath);
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

/**
 * Clear the current user's history after a complete successful run.
 *
 * @param {string} [filePath] Failure history path.
 * @return {void}
 */
function clearFailures(filePath = historyPath) {
  try {
    fs.unlinkSync(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
}

module.exports = { historyPath, readFailures, recordFailures, clearFailures };
