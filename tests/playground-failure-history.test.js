const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  readFailures,
  recordFailures,
} = require('../scripts/playground-failure-history');

test('deduplicates recorded failures and rejects collisions or corrupt history', () => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'playground-history-test-'),
  );
  const filePath = path.join(directory, 'history.json');
  const first = { id: '012345', label: 'First check' };

  try {
    assert.deepEqual(readFailures(filePath), []);
    recordFailures([first, first], filePath);
    assert.deepEqual(readFailures(filePath), [first]);
    assert.throws(
      () => recordFailures([{ ...first, label: 'Another check' }], filePath),
      /Conflicting Playground failure ID/,
    );
    assert.deepEqual(readFailures(filePath), [first]);

    fs.writeFileSync(filePath, JSON.stringify([{ id: 'invalid' }]));
    assert.throws(
      () => readFailures(filePath),
      /Invalid Playground failure history/,
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
