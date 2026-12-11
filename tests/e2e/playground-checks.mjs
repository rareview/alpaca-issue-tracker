import { createHash } from 'node:crypto';

export function getPlaygroundCheckId(label) {
  return createHash('sha256').update(label).digest('hex').slice(0, 6);
}

export function selectPlaygroundChecks(checks, selectedIds, setupCheck) {
  const checksById = new Map();
  for (const check of checks) {
    const id = getPlaygroundCheckId(check.label);
    if (checksById.has(id)) {
      throw new Error(
        `Duplicate Playground check ID ${id}: "${checksById.get(id).label}" and "${check.label}".`,
      );
    }
    checksById.set(id, check);
  }

  if (selectedIds.length === 0) {
    return checks;
  }

  const included = new Set();
  const visiting = new Set();
  const registered = new Set(checks);
  function include(check) {
    if (!registered.has(check)) {
      throw new Error('A Playground check has an unregistered prerequisite.');
    }
    if (visiting.has(check)) {
      throw new Error(
        `Circular Playground check prerequisites: ${check.label}.`,
      );
    }
    if (included.has(check)) {
      return;
    }
    visiting.add(check);
    for (const prerequisite of check.requires || []) {
      include(prerequisite);
    }
    visiting.delete(check);
    included.add(check);
  }

  include(setupCheck);
  for (const id of selectedIds) {
    const selected = checksById.get(id);
    if (!selected) {
      throw new Error(
        `No Playground check has ID "${id}". Include the same extension modules used in the original run.`,
      );
    }
    include(selected);
  }
  return checks.filter((check) => included.has(check));
}

export async function runPlaygroundChecks(
  checks,
  { runCheck, skipCheck, recover },
) {
  const passed = new Set();
  const failures = [];
  const blocked = [];

  for (const check of checks) {
    const blockedBy = (check.requires || [])
      .filter((prerequisite) => !passed.has(prerequisite))
      .map(({ label }) => label);
    if (blockedBy.length > 0) {
      blocked.push({ label: check.label, blockedBy });
      await skipCheck(check.label, blockedBy);
      continue;
    }

    try {
      await runCheck(check);
      passed.add(check);
    } catch (error) {
      const failure = { label: check.label, error, recoveryError: null };
      try {
        await recover();
      } catch (recoveryError) {
        failure.recoveryError = recoveryError;
      }
      failures.push(failure);
    }
  }
  return { failures, blocked };
}

export function findNewInboxNotification(items, baselineId, expected) {
  return items.find((item) => {
    const details = item.comment_raw || item.preview || '';
    return (
      Number.isInteger(item.id) &&
      item.id > baselineId &&
      item.issue_id === expected.issueId &&
      item.issue?.title === expected.issueTitle &&
      item.event_family === expected.eventFamily &&
      expected.eventLabels.includes(item.event_label) &&
      (!expected.checklistTitle ||
        details.includes(`**${expected.checklistTitle}**`)) &&
      (!expected.detail || details.includes(expected.detail))
    );
  });
}
