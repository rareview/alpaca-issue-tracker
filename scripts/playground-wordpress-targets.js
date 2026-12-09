const wordpressVersionApi =
  'https://api.wordpress.org/core/version-check/1.7/?channel=beta';

/**
 * Resolve the requested channels before starting Playground.
 *
 * @param {'stable'|'beta'|'both'} selection         Requested WordPress channels.
 * @param {typeof fetch}           [fetchVersionApi] Optional fetch implementation.
 * @return {Promise<{targets: string[], skippedBeta: boolean}>} Channels to run.
 */
async function resolveWordPressTargets(selection, fetchVersionApi = fetch) {
  if (selection === 'stable') {
    return { targets: ['stable'], skippedBeta: false };
  }

  const response = await fetchVersionApi(wordpressVersionApi, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`WordPress version API returned HTTP ${response.status}.`);
  }

  const result = await response.json();
  if (!Array.isArray(result?.offers)) {
    throw new Error('WordPress version API did not return release offers.');
  }

  const hasPrerelease = result.offers.some(
    (offer) =>
      offer?.response === 'autoupdate' &&
      typeof offer.version === 'string' &&
      /(?:beta|RC)/.test(offer.version),
  );
  if (hasPrerelease) {
    return {
      targets: selection === 'both' ? ['beta', 'stable'] : ['beta'],
      skippedBeta: false,
    };
  }

  if (selection === 'beta') {
    throw new Error(
      'No WordPress beta or release candidate is currently offered. Use --wp=stable or --wp=both.',
    );
  }

  return { targets: ['stable'], skippedBeta: true };
}

module.exports = { resolveWordPressTargets };
