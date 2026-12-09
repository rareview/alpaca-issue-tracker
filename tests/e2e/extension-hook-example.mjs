export function configurePlayground({ blueprintSteps }) {
  blueprintSteps.push({
    step: 'runPHP',
    code: [
      '<?php',
      "require '/wordpress/wp-load.php';",
      "update_option( 'blogname', 'Alpaca E2E Extension Hook' );",
    ].join('\n'),
  });
}

export function registerChecks({ check, expect }) {
  check(
    'Example extension can inspect the shared Playground',
    async ({ page }) => {
      const settings = await page.evaluate(() =>
        window.wp.apiFetch({ path: '/wp/v2/settings' }),
      );
      await expect(page.locator('#project-board')).toBeVisible();
      expect(settings.title).toBe('Alpaca E2E Extension Hook');
    },
  );
}
