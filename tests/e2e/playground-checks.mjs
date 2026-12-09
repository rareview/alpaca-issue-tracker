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
