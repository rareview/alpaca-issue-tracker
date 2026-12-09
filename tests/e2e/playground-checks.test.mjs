import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findNewInboxNotification,
  runPlaygroundChecks,
} from './playground-checks.mjs';

const eventFamilyKey = 'event_family';
const eventLabelKey = 'event_label';
const commentRawKey = 'comment_raw';

test('blocks failed and transitively blocked prerequisites without stopping independent checks', async () => {
  const create = { label: 'Create checklist item' };
  const rename = { label: 'Rename checklist item', requires: [create] };
  const promote = { label: 'Promote checklist item', requires: [rename] };
  const createForDelete = { label: 'Create a separate item for deletion' };
  const remove = {
    label: 'Delete checklist item',
    requires: [createForDelete],
  };
  const error = new Error('Expected one checklist item, found two');
  const ran = [];
  const skipped = [];
  const recovered = [];

  const result = await runPlaygroundChecks(
    [create, rename, promote, createForDelete, remove],
    {
      runCheck: async ({ label }) => {
        ran.push(label);
        if (label === create.label) {
          throw error;
        }
      },
      skipCheck: async (label, blockedBy) => skipped.push({ label, blockedBy }),
      recover: async () => recovered.push(true),
    },
  );

  assert.deepEqual(ran, [create.label, createForDelete.label, remove.label]);
  assert.deepEqual(skipped, [
    { label: rename.label, blockedBy: [create.label] },
    { label: promote.label, blockedBy: [rename.label] },
  ]);
  assert.deepEqual(result.blocked, skipped);
  assert.deepEqual(result.failures, [
    { label: create.label, error, recoveryError: null },
  ]);
  assert.deepEqual(recovered, [true]);
});

test('preserves a check failure and its recovery failure', async () => {
  const check = { label: 'Check' };
  const error = new Error('Check failed');
  const recoveryError = new Error('Navigation failed');
  const result = await runPlaygroundChecks([check], {
    runCheck: async () => {
      throw error;
    },
    recover: async () => {
      throw recoveryError;
    },
  });

  assert.deepEqual(result.failures, [
    { label: check.label, error, recoveryError },
  ]);
});

const checklistNotification = {
  id: 8,
  issue_id: 4,
  issue: { title: 'Fixture issue' },
  [eventFamilyKey]: 'checklist_created_deleted',
  [eventLabelKey]: 'Checklist item created',
  [commentRawKey]: 'Checklist item **E2E checklist item** created by admin',
};

const expectedChecklistNotification = {
  issueId: 4,
  issueTitle: 'Fixture issue',
  eventFamily: 'checklist_created_deleted',
  eventLabels: ['Checklist item created'],
  checklistTitle: 'E2E checklist item',
};

test('rejects old IDs, other issues, another checklist title, and the wrong event action', () => {
  const items = [
    { ...checklistNotification, id: 0 },
    { ...checklistNotification, id: 6 },
    { ...checklistNotification, id: 7 },
    { ...checklistNotification, issue_id: 5 },
    { ...checklistNotification, issue: { title: 'Unrelated issue' } },
    { ...checklistNotification, [eventFamilyKey]: 'human_comments' },
    { ...checklistNotification, [eventLabelKey]: 'Checklist item deleted' },
    {
      ...checklistNotification,
      [commentRawKey]:
        'Checklist item **E2E checklist item to delete** created',
    },
  ];

  assert.equal(
    findNewInboxNotification(items, 7, expectedChecklistNotification),
    undefined,
  );
  assert.equal(
    findNewInboxNotification(
      [...items, checklistNotification],
      7,
      expectedChecklistNotification,
    ),
    checklistNotification,
  );
});

test('requires the unique comment text or mutation detail when supplied', () => {
  const item = {
    ...checklistNotification,
    [eventFamilyKey]: 'human_comments',
    [eventLabelKey]: 'Comment added',
    [commentRawKey]: '@recipient E2E human comment 20',
  };
  const expected = {
    issueId: 4,
    issueTitle: 'Fixture issue',
    eventFamily: 'human_comments',
    eventLabels: ['Comment added'],
    detail: 'E2E human comment 10',
  };

  assert.equal(findNewInboxNotification([item], 7, expected), undefined);
  assert.equal(
    findNewInboxNotification([item], 7, {
      ...expected,
      detail: 'E2E human comment 20',
    }),
    item,
  );
});
