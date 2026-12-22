// @typecheck strict
// Reminders use the same eligibility, recipients and statutory wording as
// the dashboard. The daily job handles scheduling and per-subject dedupe.
const { REGIME_ARTICLE } = require('./deadlines');
const { makeAdminNotices } = require('./adminNotices');

/** @param {string[]} regimes */
function authorityArticle(regimes) {
    const articles = /** @type {Record<string, string>} */ (REGIME_ARTICLE);
    const cited = regimes.filter(r => r !== 'CRA').map(r => articles[r]).filter(Boolean);
    return cited.length ? cited.join(' · ') : articles.GDPR;
}

/**
 * @param {Parameters<typeof makeAdminNotices>[0]} deps
 * @param {(orgId: string) => Promise<boolean>} [isHubActive]
 */
function deadlineDelivery(deps, isHubActive = require('./frameworkPolicy').isHubActive) {
    const { notify } = makeAdminNotices(deps);
    return { isHubActive, notify };
}

module.exports = { authorityArticle, deadlineDelivery };
