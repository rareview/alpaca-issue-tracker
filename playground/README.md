# Playground

This directory supports local and CI WordPress Playground runs for the current branch.

- The public demo blueprint lives at `.github/blueprint.json`.
- The WordPress.org Playground blueprint lives at `.wordpress-org/blueprints/blueprint.json`.
- The demo content lives in `playground/seed-demo-content.php`.
- `npm run playground:prepare` builds `alpaca-issue-tracker.zip` and generates a local bundle in `playground/.generated/bundle/`.
- `npm run playground:start` starts WordPress Playground with that generated bundle.
- `npm run playground:test` runs Playwright browser checks against the current local codebase or the latest public WordPress.org release. By default, it compares WordPress beta with the latest stable release.

The test command uses keyboard-navigable, colored selections and progress spinners to choose the plugin source and WordPress versions. During browser checks, a live progress bar updates with the current labelled expectation; non-interactive output prints each check as it runs. Checks are registered with a `check('description', callback)` call in `tests/e2e/playground.spec.mjs`, and the progress total is derived from those registrations. Add a check by adding a named registration rather than updating a separate labels list or count. The suite creates fresh Playground instances with the same seeded demo content, then checks board rendering, REST permissions, issue details, drag-and-drop, and that issue, checklist item, and comment creation persist exactly one matching entry. Choose `current` to lint and build a ZIP from this checkout; choose `release` to download the current public plugin ZIP. Both sources run from the exact packaged ZIP contents.

Downstream plugins can add checks with one or more local ESM modules:

```sh
npm run playground:test -- --source=current --wp=both --extension=../my-addon/tests/alpaca-playground.mjs
```

An extension module may add mounts and Blueprint steps before WordPress starts, then register named checks that share the same page and fixture:

```js
export function configurePlayground({ mounts, blueprintSteps }) {
  mounts.push({
    hostPath: '/absolute/path/to/my-addon',
    vfsPath: '/wordpress/wp-content/plugins/my-addon',
  });
  blueprintSteps.push({
    step: 'activatePlugin',
    pluginPath: 'my-addon/my-addon.php',
  });
}

export function registerChecks({ check, expect }) {
  check('My addon renders its board control', async ({ page }) => {
    await expect(
      page.getByRole('button', { name: 'My addon control' }),
    ).toBeVisible();
  });
}
```

Pass `--extension` more than once to load multiple modules. Each module must export synchronous `registerChecks({ check, expect })`; `configurePlayground` is optional and may be asynchronous. A check callback receives `{ page, state, target, playground }`.

The minimal example at `tests/e2e/extension-hook-example.mjs` can be loaded with `--extension=tests/e2e/extension-hook-example.mjs` to verify the hook and see the extra progress step.

For non-interactive use, pass `--source=release|current` and `--wp=both|beta|stable`, for example `npm run playground:test -- --source=current --wp=both`. Install Chromium once with `npx playwright install chromium`. Failure screenshots and traces are saved under `playground/.generated/playwright-results/`.
