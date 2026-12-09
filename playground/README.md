# Playground

This directory supports local and CI WordPress Playground runs for the current branch.

- The public demo blueprint lives at `.github/blueprint.json`.
- The WordPress.org Playground blueprint lives at `.wordpress-org/blueprints/blueprint.json`.
- The demo content lives in `playground/seed-demo-content.php`.
- `npm run playground:prepare` builds `alpaca-issue-tracker.zip` and generates a local bundle in `playground/.generated/bundle/`.
- `npm run playground:start` starts WordPress Playground with that generated bundle.
- `npm run playground:test` runs Playwright browser checks against the current local codebase, the latest public WordPress.org release, or a GitHub branch. By default, it compares WordPress beta with the latest stable release.

The test command uses keyboard-navigable, colored selections and progress spinners to choose the plugin source, WordPress versions, and browser visibility. Browser checks run headless by default; select **Visible browser** to watch them in Chromium. During browser checks, the live progress bar shows the total elapsed time in a fixed position before the current label; non-interactive output includes the same timer and periodically reports progress during long-running tests. Checks are registered with a `check('description', callback)` call in `tests/e2e/playground.spec.mjs`, and the progress total is derived from those registrations. Add a check by adding a named registration rather than updating a separate labels list or count. The suite creates fresh Playground instances with the same seeded demo content, then checks board rendering, REST permissions, issue details, drag-and-drop, and that issue, checklist item, and comment creation persist exactly one matching entry. Choose `current` to lint and build a ZIP from this checkout; choose `release` to download the current public plugin ZIP; or choose `github` to fetch and build a GitHub branch. All sources run from the exact packaged ZIP contents.

When WordPress does not offer a beta or release candidate, **Beta and latest stable** reports that the beta was skipped and runs stable. **Beta only** stops with instructions for choosing another target. A failed version lookup is reported as an error, not as a skipped beta.

If a check requires an earlier check that failed, it is reported as blocked instead of as another failure. Independent checks still run.

The GitHub option defaults to `main` and accepts any branch name, including names with slashes. It uses Playground's `git:directory` resource to fetch the source and requires Composer, PHP, npm, and network access. Because the repository does not track the compiled assets, the command installs the selected branch's dependencies, lints it, and builds its ZIP in a temporary directory, which is removed after the run. The browser checks and fixtures still come from the local checkout.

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

For non-interactive use, pass `--source=release|current|github` and `--wp=both|beta|stable`, for example `npm run playground:test -- --source=github --branch=feature/example --wp=both`. Omit `--branch` to use `main`. Add `--browser=headed` to show Chromium, or `--browser=headless` to select the default explicitly. A visible browser requires a graphical display. Install Chromium once with `npx playwright install chromium`. When checks fail, the terminal shows a table of failed check names and concise reasons; a detailed report is saved under the ignored `playground/log/` directory. Failure screenshots and traces are saved under `playground/.generated/playwright-results/`.
