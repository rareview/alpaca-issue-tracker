import { expect, test } from '@playwright/test';
import { runCLI } from '@wp-playground/cli';
import { pathToFileURL } from 'node:url';
import {
  findNewInboxNotification,
  getPlaygroundCheckId,
  runPlaygroundChecks,
  selectPlaygroundChecks,
} from './playground-checks.mjs';

const pluginPath = process.env.ALPACA_E2E_PLUGIN_PATH;
const fixturePath = process.env.ALPACA_E2E_FIXTURE_PATH;
const extensionModulePaths = JSON.parse(
  process.env.ALPACA_E2E_EXTENSION_MODULES || '[]',
);
const selectedCheckIds = JSON.parse(process.env.ALPACA_E2E_CHECK_IDS || '[]');
const selectedTargets = (process.env.ALPACA_E2E_WORDPRESS_TARGETS || '')
  .split(',')
  .filter(Boolean);
const fixtureTitle = 'Triage homepage form validation';
const recipientLogin = 'alpaca-e2e-recipient';
const recipientDisplayName = 'Alpaca E2E Recipient';
const recipientPassword = 'alpaca-e2e-password';
const boardPath = '/wp-admin/admin.php?page=project-board';
const settingsPath = '/wp-admin/admin.php?page=alpaca-settings';

if (
  !Array.isArray(extensionModulePaths) ||
  extensionModulePaths.some((modulePath) => typeof modulePath !== 'string')
) {
  throw new Error('Playground extension modules must be a JSON string array.');
}
if (
  !Array.isArray(selectedCheckIds) ||
  selectedCheckIds.some((id) => typeof id !== 'string')
) {
  throw new Error('Playground check IDs must be a JSON string array.');
}

async function openFixtureIssue(page) {
  const card = page
    .locator('#project-board .alpaca-item[draggable="true"]')
    .filter({ hasText: fixtureTitle })
    .first();
  await expect(card).toBeVisible();
  await card.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeIssue(page) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /Close/ }).click();
  await expect(dialog).toHaveCount(0);
}

async function createChecklistItem(page, title) {
  const dialog = await openFixtureIssue(page);
  const isCreateRequest = (request) =>
    request.method() === 'POST' &&
    /\/alpaca\/v1\/subissues(?:\?|$)/.test(request.url());
  const requests = [];
  const trackCreate = (request) => {
    if (isCreateRequest(request)) {
      requests.push(request);
    }
  };
  page.on('request', trackCreate);

  try {
    const checklist = dialog.locator('#subissues');
    const addChecklist = checklist.getByRole('button', {
      name: 'Add a checklist',
      exact: true,
    });
    const addRow = checklist.locator('.alpaca-subissues-add-row textarea');
    // Older plugin ZIPs still use a single Add button.
    const legacyAdd = checklist.locator('.alpaca-subissues-add-button');
    const addControl = addChecklist.or(addRow).or(legacyAdd);
    await expect(addControl).toBeVisible();
    const usesLegacyAdd = await legacyAdd.isVisible();
    await addControl.click();

    const titleInput = usesLegacyAdd
      ? checklist.locator('.alpaca-subissues-text-control textarea').last()
      : checklist.locator('.alpaca-subissues-item.is-draft textarea');
    await titleInput.fill(title);
    const [response] = await Promise.all([
      page.waitForResponse((result) => isCreateRequest(result.request())),
      titleInput.press('Enter'),
    ]);
    expect(response.ok()).toBe(true);
    await expect(
      dialog.locator('.alpaca-subissues-item').filter({ hasText: title }),
    ).toHaveCount(1);
    await closeIssue(page);

    const reopenedDialog = await openFixtureIssue(page);
    await expect(
      reopenedDialog
        .locator('.alpaca-subissues-item')
        .filter({ hasText: title }),
    ).toHaveCount(1);
    await closeIssue(page);
  } finally {
    page.off('request', trackCreate);
    expect(
      requests.length,
      `Checklist create POST count for "${title}"`,
    ).toBeLessThanOrEqual(1);
  }
}

async function openRecipientInbox(page) {
  await page.getByRole('button', { name: /Inbox/ }).click();
  const allFilter = page.getByRole('radio', { name: 'All', exact: true });
  await expect(allFilter).toBeEnabled();
  await allFilter.click();
  return page.locator('article.alpaca-inbox-entry');
}

async function readRecipientInbox(page) {
  const { items } = await page.evaluate(() =>
    window.wp.apiFetch({
      path: '/alpaca/v1/notification-inbox?filter=all&per_page=50',
      cache: 'no-store',
    }),
  );
  return items;
}

async function expectNewIssueNotification(state, baselineId, event) {
  const { fixtureIssueId, recipientPage } = state;
  const expected = {
    ...event,
    issueId: fixtureIssueId,
    issueTitle: fixtureTitle,
  };
  await expect
    .poll(
      async () =>
        findNewInboxNotification(
          await readRecipientInbox(recipientPage),
          baselineId,
          expected,
        )?.id ?? 0,
      {
        message: `Expected ${event.eventLabels.join(' or ')} on "${fixtureTitle}" after inbox ID ${baselineId}${event.checklistTitle ? ` for "${event.checklistTitle}"` : ''}`,
      },
    )
    .toBeGreaterThan(baselineId);

  await recipientPage.reload();
  const entries = await openRecipientInbox(recipientPage);
  const issueTitle = recipientPage
    .locator('.alpaca-comment-issue-title, .alpaca-comment-on-title-text')
    .and(recipientPage.getByText(fixtureTitle, { exact: true }));
  let matchingEntries = entries.filter({
    has: issueTitle,
    hasText: event.inboxText || event.detail,
  });
  if (event.checklistTitle) {
    matchingEntries = matchingEntries.filter({
      has: recipientPage.getByText(event.checklistTitle, { exact: true }),
    });
  }
  if (event.inboxText && event.detail) {
    matchingEntries = matchingEntries.filter({ hasText: event.detail });
  }
  await expect(matchingEntries).toBeVisible();
  await recipientPage.getByRole('button', { name: 'Close inbox' }).click();
}

function localDateOffset(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${date.getFullYear()}-${month}-${day}`;
}

function summarizeFailure(error) {
  const message = error instanceof Error ? error.message : String(error);
  const lines = message.split(/\r?\n/);
  const conciseLine = lines.find((line) =>
    /\b(?:timed out|timeout|not found|strict mode violation|net::ERR_[A-Z_]+|target closed|page closed)\b/i.test(
      line,
    ),
  );

  return (conciseLine || lines[0] || 'Unknown error')
    .trim()
    .replace(/^Error:\s*/, '');
}

function formatVerboseError(error) {
  const details =
    error instanceof Error ? error.stack || error.message : String(error);

  return details
    .split(/\r?\n/)
    .map((line) => `    ${line}`)
    .join('\n');
}

const extensionModules = await Promise.all(
  extensionModulePaths.map(
    (modulePath) => import(pathToFileURL(modulePath).href),
  ),
);

for (const [index, extensionModule] of extensionModules.entries()) {
  if (typeof extensionModule.registerChecks !== 'function') {
    throw new Error(
      `Playground extension module ${extensionModulePaths[index]} must export registerChecks({ check, expect }).`,
    );
  }
  if (
    extensionModule.configurePlayground !== undefined &&
    typeof extensionModule.configurePlayground !== 'function'
  ) {
    throw new Error(
      `Playground extension module ${extensionModulePaths[index]} must export configurePlayground as a function when provided.`,
    );
  }
}

if (!pluginPath || !fixturePath || selectedTargets.length === 0) {
  throw new Error(
    'Run this suite through npm run playground:test to prepare its plugin archive and fixture.',
  );
}

for (const target of selectedTargets) {
  const wpVersion = target === 'stable' ? 'latest' : target;

  test.describe(`Alpaca on WordPress ${target}`, () => {
    let playground;
    let recipientContext;
    const checks = [];

    function check(label, run, requires = []) {
      if (
        typeof label !== 'string' ||
        !label.trim() ||
        typeof run !== 'function'
      ) {
        throw new Error('Each Playground check needs a label and callback.');
      }

      const definition = { label, run, requires };
      checks.push(definition);
      return definition;
    }

    function checkWithNotification(
      label,
      run,
      expectedEvent,
      requires = [],
      notificationRequires = [],
    ) {
      const action = check(
        label,
        async (context) => {
          const { recipientPage, notificationBaselines } = context.state;
          if (recipientPage) {
            try {
              const items = await readRecipientInbox(recipientPage);
              const id = Math.max(0, ...items.map((item) => item.id));
              notificationBaselines.set(label, { id });
            } catch (error) {
              // Keep an inbox failure from blocking the mutation or its dependents.
              notificationBaselines.set(label, { error });
            }
          }
          await run(context);
        },
        requires,
      );
      check(
        `Inbox receives notification after ${label}`,
        async ({ state }) => {
          const baseline = state.notificationBaselines.get(label);
          if (baseline.error) {
            throw baseline.error;
          }
          await expectNewIssueNotification(
            state,
            baseline.id,
            expectedEvent(state),
          );
        },
        [recipientReady, action, ...notificationRequires],
      );
      return action;
    }

    test.beforeAll(async () => {
      const mounts = [
        {
          hostPath: pluginPath,
          vfsPath: '/wordpress/wp-content/plugins/alpaca-issue-tracker',
        },
        {
          hostPath: fixturePath,
          vfsPath: '/tmp/alpaca-playground-e2e',
        },
      ];
      const blueprintSteps = [
        {
          step: 'activatePlugin',
          pluginPath: 'alpaca-issue-tracker/alpacaissuetracker.php',
        },
        {
          step: 'runPHP',
          code: [
            '<?php',
            "require '/wordpress/wp-load.php';",
            "require '/tmp/alpaca-playground-e2e/seed-demo-content.php';",
            "require '/tmp/alpaca-playground-e2e/seed-e2e-recipient.php';",
          ].join('\n'),
        },
      ];

      for (const extensionModule of extensionModules) {
        if (extensionModule.configurePlayground) {
          await extensionModule.configurePlayground({
            target,
            wpVersion,
            mounts,
            blueprintSteps,
          });
        }
      }

      playground = await runCLI({
        command: 'server',
        php: '8.2',
        wp: wpVersion,
        mount: mounts,
        blueprint: {
          preferredVersions: {
            php: '8.2',
            wp: wpVersion,
          },
          login: true,
          steps: blueprintSteps,
        },
      });
    });

    test.afterAll(async () => {
      if (recipientContext) {
        await recipientContext.close();
      }
      if (playground) {
        await playground[Symbol.asyncDispose]();
      }
    });

    const boardReady = check(
      'Project board loads and shows the seeded issue',
      async ({ page, state }) => {
        state.fixtureCard = page
          .locator('#project-board .alpaca-item[draggable="true"]')
          .filter({ hasText: fixtureTitle })
          .first();

        await page.goto(
          `${playground.serverUrl}/wp-admin/admin.php?page=project-board`,
        );
        await expect(state.fixtureCard).toBeVisible();
        state.fixtureIssueId = Number(
          await state.fixtureCard.getAttribute('data-id'),
        );
        expect(state.fixtureIssueId).toBeGreaterThan(0);
      },
    );

    check(
      'Board filter menus open and vertical menus align with their triggers',
      async ({ page }) => {
        const viewport = page.viewportSize();
        const originalDirection = await page.evaluate(() =>
          document.documentElement.getAttribute('dir'),
        );
        await page.setViewportSize({ width: 1600, height: 900 });

        try {
          for (const direction of ['ltr', 'rtl']) {
            await page.evaluate((value) => {
              document.documentElement.setAttribute('dir', value);
            }, direction);
            for (const name of ['Label', 'Assignee', 'Due Date']) {
              const trigger = page.getByRole('button', { name, exact: true });
              await trigger.click();
              const popover = page.locator(
                '.alpaca-filter-control-popover .components-popover__content',
              );
              await expect(popover).toBeVisible();
              if ((await trigger.getAttribute('aria-haspopup')) === 'dialog') {
                await trigger.click();
                await expect(popover).toBeHidden();
                continue;
              }
              const option = popover
                .locator('.alpaca-filter-control-option-content')
                .first();
              await expect(option).toBeVisible();
              const triggerBox = await trigger.boundingBox();
              const triggerContentBox = await trigger
                .locator('.alpaca-filter-control-trigger-value')
                .boundingBox();
              const popoverBox = await popover.boundingBox();
              const optionBox = await option.boundingBox();
              expect(triggerBox).not.toBeNull();
              expect(triggerContentBox).not.toBeNull();
              expect(popoverBox).not.toBeNull();
              expect(optionBox).not.toBeNull();
              const start = (box) =>
                direction === 'rtl' ? box.x + box.width : box.x;
              expect(
                Math.abs(start(triggerBox) - start(popoverBox)),
              ).toBeLessThanOrEqual(2);
              expect(
                Math.abs(start(triggerContentBox) - start(optionBox)),
              ).toBeLessThanOrEqual(2);
              await page.keyboard.press('Escape');
            }
          }
        } finally {
          await page.evaluate((value) => {
            if (value === null) {
              document.documentElement.removeAttribute('dir');
            } else {
              document.documentElement.setAttribute('dir', value);
            }
          }, originalDirection);
          if (viewport) {
            await page.setViewportSize(viewport);
          }
        }
      },
      [boardReady],
    );

    check(
      'Deadline menu shows the selection and matches its icon when available',
      async ({ page }) => {
        await page.getByRole('button', { name: 'Due Date', exact: true }).click();
        const option = page.getByRole('option', { name: 'Soon', exact: true });
        const legacyOption = page.getByRole('radio', {
          name: 'Soon',
          exact: true,
        });
        await expect(option.or(legacyOption)).toBeVisible();
        if (await legacyOption.isVisible()) {
          await legacyOption.click();
          await expect(
            page.getByRole('button', { name: 'Soon', exact: true }),
          ).toBeVisible();
          await page
            .getByRole('button', { name: 'Reset deadline filter' })
            .click();
          return;
        }
        const menuIcon = option.locator('.alpaca-filter-control-deadline-icon');
        const menuColor = await menuIcon.evaluate(
          (icon) => getComputedStyle(icon).color,
        );
        await option.click();
        const trigger = page.getByRole('button', { name: 'Soon', exact: true });
        await page.mouse.move(0, 0);
        await trigger.evaluate((element) => element.blur());
        const selectedIcon = trigger.locator(
          '.alpaca-filter-control-deadline-icon',
        );
        await expect(selectedIcon).toHaveCSS('color', menuColor);
        await page.getByRole('button', { name: 'Clear filter' }).click();
      },
      [boardReady],
    );

    check(
      'Deadline menu closes and preserves keyboard focus order',
      async ({ page }) => {
        const trigger = page.getByRole('button', {
          name: 'Due Date',
          exact: true,
        });
        await trigger.focus();
        await page.keyboard.press('Enter');
        await expect(trigger).toHaveAttribute('aria-expanded', 'true');

        if ((await trigger.getAttribute('aria-haspopup')) === 'dialog') {
          await expect(
            page.getByRole('radio', { name: 'Soon', exact: true }),
          ).toBeVisible();
          await page.keyboard.press('Enter');
          await expect(trigger).toHaveAttribute('aria-expanded', 'false');
          return;
        }

        const soon = page.getByRole('option', { name: 'Soon', exact: true });
        await expect(soon).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await expect(trigger).toBeFocused();

        await page.keyboard.press('ArrowDown');
        await expect(soon).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await expect(
          page.getByRole('searchbox', { name: 'Search' }),
        ).toBeFocused();

        await trigger.focus();
        await page.keyboard.press('Enter');
        await expect(soon).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await expect(
          page.getByRole('button', { name: 'Assignee', exact: true }),
        ).toBeFocused();

        await trigger.focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowDown');
        const today = page.getByRole('option', { name: 'Today', exact: true });
        await expect(today).toBeFocused();
        await page.keyboard.press('Enter');
        const selected = page.getByRole('button', {
          name: 'Today',
          exact: true,
        });
        await expect(selected).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(today).toHaveAttribute('aria-selected', 'true');
        await expect(today).toBeFocused();
        await page.keyboard.press('Tab');
        const clear = page.getByRole('button', { name: 'Clear filter' });
        await expect(clear).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(trigger).toBeFocused();
      },
      [boardReady],
    );

    const boardRest = check(
      'Board REST endpoint returns an array of columns',
      async ({ page, state }) => {
        state.board = await page.evaluate(() =>
          window.wp.apiFetch({ path: '/alpaca/v1/board' }),
        );
        expect(Array.isArray(state.board)).toBe(true);
      },
    );

    check(
      'Backlog contains the seeded issue',
      async ({ state }) => {
        const backlog = state.board.find(
          (column) => column.title === 'Backlog',
        );
        expect(
          backlog?.issues.some((issue) => issue.title === fixtureTitle),
        ).toBe(true);
      },
      [boardRest],
    );

    check(
      'Next column is available',
      async ({ state }) => {
        const next = state.board.find((column) => column.title === 'Next');
        expect(next).toBeDefined();
      },
      [boardRest],
    );

    check('REST rejects an invalid nonce', async ({ page }) => {
      const invalidNonceStatus = await page.evaluate(async () => {
        const response = await fetch('/wp-json/alpaca/v1/board', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-WP-Nonce': 'invalid',
          },
          body: '[]',
        });
        return response.status;
      });
      expect([401, 403]).toContain(invalidNonceStatus);
    });

    const issueOpened = check(
      'Clicking the issue opens its details dialog',
      async ({ page, state }) => {
        state.issueDialog = page.getByRole('dialog');
        await state.fixtureCard.click();
        await expect(state.issueDialog).toBeVisible();
      },
      [boardReady],
    );

    check(
      'Escape closes the issue dialog',
      async ({ page, state }) => {
        await page.keyboard.press('Escape');
        await expect(state.issueDialog).toHaveCount(0);
      },
      [issueOpened],
    );

    const issueDragged = check(
      'Dragging the issue returns a successful update response',
      async ({ page, state }) => {
        state.nextColumn = page
          .locator('.alpaca-container')
          .filter({
            has: page.locator('.alpaca-container-title', {
              hasText: 'Next',
            }),
          })
          .locator('.alpaca-items');
        const updateResponsePromise = page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            response.url().includes('/alpaca/v1/update/'),
        );
        await state.fixtureCard.dragTo(state.nextColumn);
        const updateResponse = await updateResponsePromise;
        expect(updateResponse.ok()).toBe(true);
      },
      [boardReady],
    );

    check(
      'REST board records the issue in Next',
      async ({ page }) => {
        await expect
          .poll(async () => {
            const columns = await page.evaluate(() =>
              window.wp.apiFetch({ path: '/alpaca/v1/board' }),
            );
            return columns.some(
              (column) =>
                column.title === 'Next' &&
                column.issues.some((issue) => issue.title === fixtureTitle),
            );
          })
          .toBe(true);
      },
      [issueDragged],
    );

    check(
      'Moved issue appears in the Next column',
      async ({ state }) => {
        await expect(
          state.nextColumn.locator('.alpaca-item').filter({
            hasText: fixtureTitle,
          }),
        ).toBeVisible();
      },
      [issueDragged],
    );

    check(
      'Browser reports no uncaught JavaScript errors',
      async ({ state }) => {
        expect(state.pageErrors).toEqual([]);
      },
      [...checks],
    );

    check(
      'High Priority toggle updates the issue card class',
      async ({ page }) => {
        const dialog = await openFixtureIssue(page);
        const priorityToggle = dialog.getByRole('checkbox', {
          name: 'High Priority',
        });
        const card = page
          .locator('#project-board .alpaca-item[draggable="true"]')
          .filter({ hasText: fixtureTitle })
          .first();

        await expect(priorityToggle).not.toBeChecked();
        await priorityToggle.click();
        await expect(priorityToggle).toBeChecked();
        await expect(card).toHaveClass(/is-high-priority/);

        await priorityToggle.click();
        await expect(priorityToggle).not.toBeChecked();
        await expect(card).not.toHaveClass(/is-high-priority/);
        await closeIssue(page);
      },
      [boardReady],
    );

    const recipientReady = check(
      'Notification recipient can log in and open the inbox',
      async ({ page, state }) => {
        const browser = page.context().browser();
        if (!browser) {
          throw new Error('Playwright did not provide a browser instance.');
        }

        recipientContext = await browser.newContext();
        const recipientPage = await recipientContext.newPage();
        await recipientPage.goto(`${playground.serverUrl}/wp-login.php`);
        await recipientPage.locator('#user_login').fill(recipientLogin);
        await recipientPage.locator('#user_pass').fill(recipientPassword);
        await recipientPage.locator('#wp-submit').click();
        await expect(recipientPage).toHaveURL(/wp-admin/);

        await recipientPage.goto(`${playground.serverUrl}${boardPath}`);
        await openRecipientInbox(recipientPage);
        await recipientPage
          .getByRole('button', { name: 'Close inbox' })
          .click();
        state.recipientPage = recipientPage;
      },
    );

    checkWithNotification(
      'A human comment can mention a user',
      async ({ page, state }) => {
        const dialog = await openFixtureIssue(page);
        const commentText = `E2E human comment ${Date.now()}`;
        state.commentText = commentText;
        const commentInput = dialog.locator(
          '.alpaca-mentions-textarea textarea',
        );

        await commentInput.fill(`@${recipientLogin}`);
        const mentionOption = page
          .locator('.alpaca-mentions-option')
          .filter({ hasText: recipientDisplayName });
        await expect(mentionOption).toBeVisible();
        await mentionOption.click();
        await commentInput.press('End');
        await commentInput.type(` ${commentText}`);
        await dialog.getByRole('button', { name: 'Submit Comment' }).click();
        const matchingComments = dialog
          .locator('.alpaca-timeline-item')
          .filter({ hasText: commentText });
        await expect(matchingComments).toHaveCount(1);
        await expect(commentInput).toHaveValue('');
        await closeIssue(page);

        const reopenedDialog = await openFixtureIssue(page);
        await expect(
          reopenedDialog
            .locator('.alpaca-timeline-item')
            .filter({ hasText: commentText }),
        ).toHaveCount(1);
        await closeIssue(page);
      },
      (state) => ({
        eventFamily: 'human_comments',
        eventLabels: ['Comment added'],
        detail: state.commentText,
      }),
      [boardReady],
    );

    const issueAssigned = checkWithNotification(
      'Assigning an issue updates its card',
      async ({ page, state }) => {
        const dialog = await openFixtureIssue(page);
        const assigneeInput = dialog.locator(
          '.alpaca-assignees-selector input',
        );
        await assigneeInput.fill(recipientDisplayName);
        const suggestion = page.getByRole('option', {
          name: recipientDisplayName,
        });
        await expect(suggestion).toBeVisible();
        await suggestion.click();
        await expect(dialog).toContainText(recipientDisplayName);
        await closeIssue(page);

        state.fixtureCard = page
          .locator('#project-board .alpaca-item[draggable="true"]')
          .filter({ hasText: fixtureTitle })
          .first();
        await expect(state.fixtureCard).toContainText(recipientDisplayName);
      },
      () => ({
        eventFamily: 'issue_assignment_changes',
        eventLabels: ['Issue assigned'],
        detail: recipientDisplayName,
        inboxText: 'was assigned to this issue by',
      }),
      [boardReady],
    );

    const deadlineSet = checkWithNotification(
      'Setting an issue deadline updates the card',
      async ({ page, state }) => {
        const dialog = await openFixtureIssue(page);
        state.dueDate = localDateOffset(1);
        await dialog.locator('.alpaca-deadline-display').click();
        const datePopover = page.locator('.alpaca-deadline-popover');
        await expect(datePopover).toBeVisible();
        const dateParts = state.dueDate.split('-').map(Number);
        const dateLabel = new Intl.DateTimeFormat('en-US', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }).format(new Date(dateParts[0], dateParts[1] - 1, dateParts[2]));
        state.deadlineLabel = dateLabel;
        const dateButton = page.locator(
          `.components-datetime__date__day[aria-label^="${dateLabel}"]`,
        );

        if ((await dateButton.count()) === 0) {
          const nextMonthButton = page.locator(
            'button[aria-label="View next month"]',
          );
          await expect(nextMonthButton).toBeVisible({ timeout: 5000 });
          await nextMonthButton.click({ timeout: 5000 });
        }

        await expect(dateButton).toBeVisible();
        await dateButton.click();
        await expect(dialog.locator('.alpaca-deadline-display')).toHaveText(
          dateLabel,
        );
        await closeIssue(page);

        const datapoints = page
          .locator('#project-board .alpaca-item')
          .filter({ hasText: fixtureTitle })
          .locator('.alpaca-item-datapoints');
        await expect(datapoints).toBeVisible();
      },
      (state) => ({
        eventFamily: 'due_date_changes',
        eventLabels: ['Due date changed'],
        detail: state.deadlineLabel,
        inboxText: 'Deadline changed to',
      }),
      [boardReady],
      [issueAssigned],
    );

    const labelCreated = check(
      'Configure > Labels creates a new label',
      async ({ page, state }) => {
        state.labelDraft = 'E2E UI Label';
        await page.goto(`${playground.serverUrl}${settingsPath}`);
        await page.getByText('Labels', { exact: true }).click();
        await page.getByRole('button', { name: 'New Label' }).click();
        const labelInput = page
          .locator('.alpaca-labels-list .alpaca-label-name-input input')
          .last();
        await labelInput.fill(state.labelDraft);
        await labelInput.press('Tab');
        await expect(
          page
            .locator('.alpaca-labels-list .alpaca-settings-list-row')
            .filter({ hasText: state.labelDraft }),
        ).toBeVisible();
      },
    );

    const labelRenamed = check(
      'Configure > Labels renames the new label',
      async ({ page, state }) => {
        await page.goto(`${playground.serverUrl}${settingsPath}`);
        await page.getByText('Labels', { exact: true }).click();
        const labelRow = page
          .locator('.alpaca-labels-list .alpaca-settings-list-row')
          .filter({ hasText: state.labelDraft });
        await labelRow
          .locator('button.alpaca-settings-list-name-editor')
          .click();
        const labelInput = page.locator(
          '.alpaca-labels-list .alpaca-settings-list-name-editor input',
        );
        state.labelName = 'E2E UI Label Renamed';
        await labelInput.fill(state.labelName);
        await labelInput.press('Tab');
        await expect(
          page
            .locator('.alpaca-labels-list .alpaca-settings-list-row')
            .filter({ hasText: state.labelName }),
        ).toBeVisible();
      },
      [labelCreated],
    );

    const labelAdded = check(
      'Adding a label displays it as a card datapoint',
      async ({ page, state }) => {
        await page.goto(`${playground.serverUrl}${boardPath}`);
        const dialog = await openFixtureIssue(page);
        const labelInput = dialog.locator('.alpaca-labels-selector input');
        await labelInput.fill(state.labelName);
        const suggestion = page.getByRole('option', {
          name: state.labelName,
        });
        await expect(suggestion).toBeVisible();
        await suggestion.click();
        await expect(dialog).toContainText(state.labelName);
        await closeIssue(page);

        state.fixtureCard = page
          .locator('#project-board .alpaca-item[draggable="true"]')
          .filter({ hasText: fixtureTitle })
          .first();
        await expect(state.fixtureCard).toContainText(state.labelName);
      },
      [boardReady, labelRenamed],
    );

    check('Board search filters by issue text', async ({ page }) => {
      await page.goto(`${playground.serverUrl}${boardPath}`);
      await page.locator('.alpaca-board-search input').fill(fixtureTitle);
      await expect(
        page.locator('#project-board .alpaca-item[draggable="true"]:visible'),
      ).toHaveCount(1);
      await expect(
        page
          .locator('#project-board .alpaca-item[draggable="true"]')
          .filter({ hasText: fixtureTitle }),
      ).toBeVisible();
    });

    check(
      'Board label filter returns matching issues',
      async ({ page, state }) => {
        await page.goto(`${playground.serverUrl}${boardPath}`);
        await page.getByRole('button', { name: 'Label', exact: true }).click();
        await page
          .locator('button.alpaca-filter-control-option')
          .filter({ hasText: state.labelName })
          .click();
        await expect(
          page.locator('#project-board .alpaca-item[draggable="true"]:visible'),
        ).toHaveCount(1);
        await expect(
          page
            .locator('#project-board .alpaca-item[draggable="true"]')
            .filter({ hasText: fixtureTitle }),
        ).toBeVisible();
      },
      [labelAdded],
    );

    check(
      'Board assignee filter returns matching issues',
      async ({ page }) => {
        await page.goto(`${playground.serverUrl}${boardPath}`);
        await page
          .getByRole('button', { name: 'Assignee', exact: true })
          .click();
        await page
          .locator('button.alpaca-filter-control-option')
          .filter({ hasText: recipientDisplayName })
          .click();
        await expect(
          page.locator('#project-board .alpaca-item[draggable="true"]:visible'),
        ).toHaveCount(1);
        await expect(
          page
            .locator('#project-board .alpaca-item[draggable="true"]')
            .filter({ hasText: fixtureTitle }),
        ).toBeVisible();
      },
      [issueAssigned],
    );

    check(
      'Board due-date filter returns matching issues',
      async ({ page }) => {
        await page.goto(`${playground.serverUrl}${boardPath}`);
        await page
          .getByRole('button', { name: 'Due Date', exact: true })
          .click();
        const soonOption = page.getByRole('option', {
          name: 'Soon',
          exact: true,
        });
        const soonRadio = page.getByRole('radio', { name: 'Soon', exact: true });
        await soonOption.or(soonRadio).click();
        const visibleCards = page.locator(
          '#project-board .alpaca-item[draggable="true"]:visible',
        );
        await expect(visibleCards).toHaveCount(3);
        for (const title of [
          fixtureTitle,
          'Review onboarding flow copy',
          'Ship daily summary settings',
        ]) {
          await expect(visibleCards.filter({ hasText: title })).toBeVisible();
        }
        for (const title of ['Fix checkout error on Safari']) {
          await expect(visibleCards.filter({ hasText: title })).toHaveCount(0);
        }
      },
      [deadlineSet],
    );

    const checklistCreated = checkWithNotification(
      'Checklist Add creates a new item',
      async ({ page, state }) => {
        state.checklistTitle = 'E2E checklist item';
        await createChecklistItem(page, state.checklistTitle);
      },
      (state) => ({
        eventFamily: 'checklist_created_deleted',
        eventLabels: ['Checklist item created'],
        checklistTitle: state.checklistTitle,
        inboxText: 'created by',
      }),
      [boardReady],
      [issueAssigned],
    );

    const checklistRenamed = check(
      'Checklist item title can be edited',
      async ({ page, state }) => {
        const dialog = await openFixtureIssue(page);
        const item = dialog
          .locator('.alpaca-subissues-item')
          .filter({ hasText: state.checklistTitle });
        const titleInput = item.getByRole('textbox').first();
        state.editedChecklistTitle = 'E2E checklist item renamed';
        await titleInput.fill(state.editedChecklistTitle);
        await titleInput.press('Enter');
        await expect(
          dialog
            .locator('.alpaca-subissues-item')
            .filter({ hasText: state.editedChecklistTitle }),
        ).toBeVisible();
        await closeIssue(page);
      },
      [checklistCreated],
    );

    const checklistAssigned = checkWithNotification(
      'Checklist item can be assigned',
      async ({ page, state }) => {
        const dialog = await openFixtureIssue(page);
        const item = dialog
          .locator('.alpaca-subissues-item')
          .filter({ hasText: state.editedChecklistTitle });
        await item.locator('.alpaca-subissues-assignee > button').click();
        const assigneeInput = page.locator(
          '.alpaca-subissues-assignee-popover .alpaca-assignees-selector input',
        );
        await assigneeInput.fill(recipientDisplayName);
        const suggestion = page
          .locator(
            '.alpaca-subissues-assignee-popover .components-form-token-field__suggestion',
          )
          .filter({ hasText: recipientDisplayName });
        await expect(suggestion).toBeVisible();
        await suggestion.click();
        await expect(
          item.locator('.alpaca-subissues-assignee-preview'),
        ).toHaveAttribute('title', recipientDisplayName);
        await closeIssue(page);
      },
      (state) => ({
        eventFamily: 'checklist_assignment_changes',
        eventLabels: ['Checklist item assigned'],
        checklistTitle: state.editedChecklistTitle,
        detail: recipientDisplayName,
        inboxText: 'was assigned to checklist item',
      }),
      [checklistRenamed],
    );

    checkWithNotification(
      'Checklist completion can be toggled',
      async ({ page, state }) => {
        const dialog = await openFixtureIssue(page);
        const item = dialog
          .locator('.alpaca-subissues-item')
          .filter({ hasText: state.editedChecklistTitle });
        const completed = item.locator('input[type="checkbox"]');
        await completed.check({ force: true });
        await expect(completed).toBeChecked();
        await closeIssue(page);
      },
      (state) => ({
        eventFamily: 'checklist_completion_changes',
        eventLabels: ['Checklist item completed'],
        checklistTitle: state.editedChecklistTitle,
        inboxText: 'marked as completed',
      }),
      [checklistRenamed],
      [issueAssigned, checklistAssigned],
    );

    checkWithNotification(
      'Checklist item can be promoted to a board issue',
      async ({ page, state }) => {
        const dialog = await openFixtureIssue(page);
        const item = dialog
          .locator('.alpaca-subissues-item')
          .filter({ hasText: state.editedChecklistTitle });
        await item.getByRole('button', { name: 'Promote' }).click();
        await expect(item).toHaveCount(0);
        await closeIssue(page);

        await page.goto(`${playground.serverUrl}${boardPath}`);
        await expect(
          page
            .locator('#project-board .alpaca-item')
            .filter({ hasText: state.editedChecklistTitle }),
        ).toHaveCount(1);
      },
      (state) => ({
        eventFamily: 'checklist_promotions',
        eventLabels: ['Checklist item promoted'],
        checklistTitle: state.editedChecklistTitle,
        inboxText: 'was promoted to issue',
      }),
      [checklistRenamed],
      [issueAssigned, checklistAssigned],
    );

    const checklistCreatedForDeletion = checkWithNotification(
      'Checklist Add creates an item that can be deleted',
      async ({ page, state }) => {
        state.checklistDeleteTitle = 'E2E checklist item to delete';
        await createChecklistItem(page, state.checklistDeleteTitle);
      },
      (state) => ({
        eventFamily: 'checklist_created_deleted',
        eventLabels: ['Checklist item created'],
        checklistTitle: state.checklistDeleteTitle,
        inboxText: 'created by',
      }),
      [boardReady],
      [issueAssigned],
    );

    checkWithNotification(
      'Checklist item can be deleted',
      async ({ page, state }) => {
        const dialog = await openFixtureIssue(page);
        const item = dialog
          .locator('.alpaca-subissues-item')
          .filter({ hasText: state.checklistDeleteTitle });
        await item.getByRole('button', { name: 'Delete' }).click();
        await expect(item).toHaveCount(0);
        await closeIssue(page);
      },
      (state) => ({
        eventFamily: 'checklist_created_deleted',
        eventLabels: ['Checklist item deleted'],
        checklistTitle: state.checklistDeleteTitle,
        inboxText: 'deleted by',
      }),
      [checklistCreatedForDeletion],
      [issueAssigned],
    );

    const statusCreated = check(
      'Configure > Statuses creates a new status',
      async ({ page, state }) => {
        state.statusName = 'E2E Test Status';
        await page.goto(`${playground.serverUrl}${settingsPath}`);
        await page.getByText('Statuses', { exact: true }).click();
        await page.getByRole('button', { name: 'New Status' }).click();
        const statusInput = page
          .locator('.status-grid-row .alpaca-settings-list-name-editor input')
          .last();
        await statusInput.fill(state.statusName);
        await statusInput.press('Enter');
        await expect(
          page
            .locator('.status-grid-row')
            .filter({ hasText: state.statusName }),
        ).toBeVisible();
      },
    );

    const statusRenamed = check(
      'Configure > Statuses renames the new status',
      async ({ page, state }) => {
        const statusRow = page
          .locator('.status-grid-row')
          .filter({ hasText: state.statusName });
        await statusRow
          .locator('button.alpaca-settings-list-name-editor')
          .click();
        state.renamedStatus = 'E2E Test Status Renamed';
        const statusInput = page.locator(
          '.status-grid-row .alpaca-settings-list-name-editor input',
        );
        await statusInput.fill(state.renamedStatus);
        await statusInput.press('Enter');
        await expect(
          page
            .locator('.status-grid-row')
            .filter({ hasText: state.renamedStatus }),
        ).toBeVisible();
      },
      [statusCreated],
    );

    check(
      'Configure > Statuses persists drag reordering after reload',
      async ({ page, state }) => {
        await page.goto(`${playground.serverUrl}${settingsPath}`);
        await page.getByText('Statuses', { exact: true }).click();
        const statusNames = page.locator(
          '.status-grid-row:not(.placeholder) button.alpaca-settings-list-name-editor',
        );
        await expect(statusNames).toContainText([state.renamedStatus]);
        const initialOrder = await statusNames.allTextContents();
        const backlogIndex = initialOrder.indexOf('Backlog');
        expect(backlogIndex).toBeGreaterThanOrEqual(0);
        expect(initialOrder.indexOf(state.renamedStatus)).toBeGreaterThan(
          backlogIndex,
        );
        const otherStatuses = initialOrder.filter(
          (name) => name !== state.renamedStatus,
        );
        const expectedOrder = [...otherStatuses];
        expectedOrder.splice(backlogIndex, 0, state.renamedStatus);

        const statusRow = page
          .locator('.status-grid-row')
          .filter({ hasText: state.renamedStatus });
        const backlogRow = page
          .locator('.status-grid-row')
          .filter({ hasText: 'Backlog' });
        await statusRow
          .locator('.drag-handle')
          .dragTo(backlogRow, { targetPosition: { x: 10, y: 1 } });

        const expectSavedOrder = async (order) => {
          await expect
            .poll(
              () =>
                page.evaluate(async () => {
                  const statuses = await window.wp.apiFetch({
                    path: '/alpaca/v1/statuses',
                    cache: 'no-store',
                  });
                  return statuses.map(({ name }) => name);
                }),
              { message: 'The server saves the reordered status list' },
            )
            .toEqual(order);

          await page.reload();
          await page.getByText('Statuses', { exact: true }).click();
          await expect(statusNames).toHaveText(order);
        };
        await expectSavedOrder(expectedOrder);

        const lastRow = page.locator('.status-grid-row').last();
        const bounds = await lastRow.boundingBox();
        expect(bounds).not.toBeNull();
        await statusRow.locator('.drag-handle').dragTo(lastRow, {
          targetPosition: { x: 10, y: bounds.height - 4 },
        });
        await expectSavedOrder([...otherStatuses, state.renamedStatus]);
      },
      [statusRenamed],
    );

    check(
      'New status is visible on the Project Board',
      async ({ page, state }) => {
        await page.goto(`${playground.serverUrl}${boardPath}`);
        await expect(
          page.getByText(state.renamedStatus, { exact: true }),
        ).toBeVisible();
      },
      [statusRenamed],
    );

    check(
      'Configure > Statuses deletes the new status',
      async ({ page, state }) => {
        await page.goto(`${playground.serverUrl}${settingsPath}`);
        await page.getByText('Statuses', { exact: true }).click();
        const statusRow = page
          .locator('.status-grid-row')
          .filter({ hasText: state.renamedStatus });
        await statusRow.locator('.alpaca-settings-table-delete').click();
        const confirmation = page.getByRole('dialog');
        await expect(confirmation).toContainText('Delete Status?');
        await confirmation
          .getByRole('button', { name: 'Delete', exact: true })
          .click();
        await expect(
          page
            .locator('.status-grid-row')
            .filter({ hasText: state.renamedStatus }),
        ).toHaveCount(0);
      },
      [statusRenamed],
    );

    check(
      'Configure > Labels deletes the renamed label',
      async ({ page, state }) => {
        await page.goto(`${playground.serverUrl}${settingsPath}`);
        await page.getByText('Labels', { exact: true }).click();
        const labelRow = page
          .locator('.alpaca-labels-list .alpaca-settings-list-row')
          .filter({ hasText: state.labelName });
        await labelRow.getByRole('button', { name: 'Delete label' }).click();
        const confirmation = page.getByRole('dialog');
        await expect(confirmation).toContainText('Delete Label?');
        await confirmation
          .getByRole('button', { name: 'Delete', exact: true })
          .click();
        await expect(
          page
            .locator('.alpaca-labels-list .alpaca-settings-list-row')
            .filter({ hasText: state.labelName }),
        ).toHaveCount(0);
      },
      [labelRenamed],
    );

    const datapointsRecorded = check(
      'Configure > Cards shows its current datapoint settings',
      async ({ page, state }) => {
        await page.goto(`${playground.serverUrl}${settingsPath}`);
        await page.getByText('Cards', { exact: true }).click();
        const rows = page.locator(
          '.alpaca-item-datapoints-list .alpaca-settings-list-row',
        );
        await expect(rows.first()).toBeVisible();
        const rowCount = await rows.count();
        state.cardDatapoints = [];

        for (let index = 0; index < rowCount; index += 1) {
          const toggle = rows.nth(index).getByRole('checkbox');
          const wasEnabled = await toggle.isChecked();
          state.cardDatapoints.push({ rowIndex: index, wasEnabled });
        }
      },
    );

    const datapointsDisabled = check(
      'Configure > Cards can disable all datapoints',
      async ({ page, state }) => {
        const rows = page.locator(
          '.alpaca-item-datapoints-list .alpaca-settings-list-row',
        );
        for (const { rowIndex, wasEnabled } of state.cardDatapoints) {
          const toggle = rows.nth(rowIndex).getByRole('checkbox');
          if (wasEnabled) {
            const saveResponse = page.waitForResponse(
              (response) =>
                response.request().method() === 'POST' &&
                response.url().includes('/wp-json/wp/v2/settings'),
            );
            await toggle.click();
            expect((await saveResponse).ok()).toBe(true);
          }
          await expect(toggle).not.toBeChecked();
        }
      },
      [datapointsRecorded],
    );

    check(
      'Disabled datapoints are hidden from Board cards',
      async ({ page }) => {
        await page.goto(`${playground.serverUrl}${boardPath}`);
        const card = page
          .locator('#project-board .alpaca-item')
          .filter({ hasText: fixtureTitle });
        await expect(card).toBeVisible();
        await expect(card.locator('.alpaca-item-datapoints > *')).toHaveCount(
          0,
        );
      },
      [boardReady, datapointsDisabled],
    );

    const datapointsRestored = check(
      'Configure > Cards restores the prior datapoint settings',
      async ({ page, state }) => {
        await page.goto(`${playground.serverUrl}${settingsPath}`);
        await page.getByText('Cards', { exact: true }).click();
        const rows = page.locator(
          '.alpaca-item-datapoints-list .alpaca-settings-list-row',
        );
        await expect(rows.first()).toBeVisible();

        for (const datapoint of state.cardDatapoints) {
          const toggle = rows.nth(datapoint.rowIndex).getByRole('checkbox');
          const isEnabled = await toggle.isChecked();
          if (isEnabled !== datapoint.wasEnabled) {
            const saveResponse = page.waitForResponse(
              (response) =>
                response.request().method() === 'POST' &&
                response.url().includes('/wp-json/wp/v2/settings'),
            );
            await toggle.click();
            expect((await saveResponse).ok()).toBe(true);
            if (datapoint.wasEnabled) {
              await expect(toggle).toBeChecked();
            } else {
              await expect(toggle).not.toBeChecked();
            }
          }
        }
      },
      [datapointsDisabled],
    );

    check(
      'Restored datapoints are visible on Board cards',
      async ({ page }) => {
        await page.goto(`${playground.serverUrl}${boardPath}`);
        const card = page
          .locator('#project-board .alpaca-item')
          .filter({ hasText: fixtureTitle });
        const datapoints = card.locator('.alpaca-item-datapoints');
        await expect(datapoints).toBeVisible();
        await expect(datapoints).toContainText(recipientDisplayName);
      },
      [issueAssigned, datapointsRestored],
    );

    check(
      'Creating an issue saves exactly one issue and comment',
      async ({ page }) => {
        const title = 'E2E new board issue';
        const comment = 'E2E initial issue comment';
        await page.goto(`${playground.serverUrl}${boardPath}`);
        await page
          .getByRole('button', { name: 'Add Issue', exact: true })
          .click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('textbox', { name: 'Issue title' }).fill(title);
        await dialog
          .getByPlaceholder('Add a comment to the issue…')
          .fill(comment);
        await dialog.getByRole('button', { name: 'Create Issue' }).click();
        await expect(dialog).toHaveCount(0);

        const cards = page
          .locator('#project-board .alpaca-item[draggable="true"]')
          .filter({ hasText: title });
        await expect(cards).toHaveCount(1);
        await page.reload();
        await expect(cards).toHaveCount(1);
        await cards.click();
        const createdDialog = page.getByRole('dialog');
        await expect(
          createdDialog
            .locator('.alpaca-timeline-item')
            .filter({ hasText: comment }),
        ).toHaveCount(1);
        await closeIssue(page);
      },
    );

    check('Temporary test: intentional failure', async () => {
      throw new Error('This temporary check fails intentionally.');
    });

    for (const extensionModule of extensionModules) {
      const result = extensionModule.registerChecks({
        check,
        expect,
        target,
      });
      if (result && typeof result.then === 'function') {
        throw new Error(
          'Playground extension registerChecks({ check }) must register checks synchronously.',
        );
      }
    }

    const selectedChecks = selectPlaygroundChecks(
      checks,
      selectedCheckIds,
      boardReady,
    );

    test(
      'board, REST permissions, issue details, and drag-and-drop work',
      {
        annotation: {
          type: 'playground-progress-total',
          description: String(selectedChecks.length),
        },
      },
      async ({ page }) => {
        const state = { notificationBaselines: new Map(), pageErrors: [] };
        page.on('pageerror', (error) => state.pageErrors.push(error.message));

        const { failures, blocked } = await runPlaygroundChecks(selectedChecks, {
          runCheck: ({ label, run }) =>
            test.step(label, () => run({ page, state, target, playground })),
          skipCheck: (label, blockedBy) =>
            test.step.skip(
              `${label} [blocked by: ${blockedBy.join('; ')}]`,
              () => {},
            ),
          recover: () =>
            page.goto(`${playground.serverUrl}${boardPath}`, {
              waitUntil: 'domcontentloaded',
              timeout: 10_000,
            }),
        });

        if (failures.length > 0) {
          const failureDetails = failures
            .map(({ label, error, recoveryError }) => {
              const summary = summarizeFailure(error);
              const recoverySummary = recoveryError
                ? `; board recovery failed: ${summarizeFailure(recoveryError)}`
                : '';
              const verboseError = formatVerboseError(error);
              const verboseRecoveryError = recoveryError
                ? `\n  Board recovery error:\n${formatVerboseError(
                    recoveryError,
                  )}`
                : '';

              return `- [${getPlaygroundCheckId(label)}] ${JSON.stringify(label)}: ${summary}${recoverySummary}\n  Check error:\n${verboseError}${verboseRecoveryError}`;
            })
            .join('\n');
          const blockedDetails = blocked
            .map(
              ({ label, blockedBy }) =>
                `  ${label} (blocked by ${blockedBy.join('; ')})`,
            )
            .join('\n');
          const blockedSummary =
            blocked.length > 0
              ? `\n\n${blocked.length} checks blocked by prerequisites:\n${blockedDetails}`
              : '';

          throw new AggregateError(
            failures.flatMap(({ error, recoveryError }) =>
              recoveryError ? [error, recoveryError] : [error],
            ),
            `${failures.length} of ${selectedChecks.length} Playground checks failed:\n${failureDetails}${blockedSummary}`,
          );
        }
      },
    );
  });
}
