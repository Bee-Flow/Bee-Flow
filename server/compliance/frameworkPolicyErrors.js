// @typecheck strict
/** @typedef {{feature: string, required: string | null, upgrade_url: string, current?: string | null}} FrameworkLock */
const RELEVANCE_VALUES = Object.freeze(['relevant', 'not_relevant', 'unknown']);

const { byRegulation, CUSTOM_REGULATION } = require('./frameworks');

class FrameworkAccessError extends Error {
    /** @param {string} regulation */
    constructor(regulation) {
        super(`A licence for ${regulation} is required.`);
        this.status = 403;
        const feature = regulation === CUSTOM_REGULATION ? 'compliance_hub_custom' : byRegulation(regulation)?.capability;
        this.body = { error: 'feature_locked', feature, regulation };
    }
}

class UnknownFrameworkError extends Error {
    /**
     * @param {string} id
     */
    constructor(id) {
        super(`Unknown framework: ${id}`);
        this.name = 'UnknownFrameworkError';
        this.code = 'unknown_framework';
        this.status = 400;
        this.body = { error: 'unknown_framework', framework: id };
    }
}

class FrameworkCoreError extends Error {
    /** @param {string} id */
    constructor(id) {
        super(`Framework ${id} is a core framework and cannot be disabled`);
        this.name = 'FrameworkCoreError';
        this.code = 'framework_core';
        this.status = 400;
        this.body = { error: 'framework_core', framework: id };
    }
}

class FrameworkLockedError extends Error {
    /**
     * @param {string} id
     * @param {'ceiling'|'not_granted'} reason
     * @param {FrameworkLock} lock
     */
    constructor(id, reason, lock) {
        super(`Framework ${id} is locked (${reason})`);
        this.name = 'FrameworkLockedError';
        this.status = 403;
        this.expose = true;
        this.reason = reason;
        this.lock = lock;
        this.framework = id;
        // Same shape requireCapability emits, so SPA call sites that already
        // read `error`/`feature`/`required`/`upgrade_url` keep working.
        this.code = reason === 'ceiling' ? 'feature_locked' : 'feature_disabled';
        this.body = reason === 'ceiling'
            ? { error: 'feature_locked', feature: lock.feature, required: lock.required || 'enterprise', current: lock.current || null, upgrade_url: lock.upgrade_url }
            : { error: 'feature_disabled', feature: lock.feature };
    }
}

class EntitlementsUnavailableError extends Error {
    /** @param {string | null} orgId */
    constructor(orgId) {
        super(`Entitlements could not be resolved for org ${orgId}`);
        this.name = 'EntitlementsUnavailableError';
        this.code = 'entitlement_unavailable';
        this.status = 503;
        this.expose = true;
        this.body = { error: 'entitlement_unavailable', retry_after: 1 };
    }
}

class InvalidRelevanceError extends Error {
    /** @param {unknown} value */
    constructor(value) {
        super(`Invalid relevance "${value}" — expected ${RELEVANCE_VALUES.join(' | ')}`);
        this.name = 'InvalidRelevanceError';
        this.code = 'invalid_relevance';
        this.status = 400;
        this.body = { error: 'invalid_relevance', allowed: RELEVANCE_VALUES };
    }
}

module.exports = { RELEVANCE_VALUES, FrameworkAccessError, UnknownFrameworkError, FrameworkCoreError, FrameworkLockedError, EntitlementsUnavailableError, InvalidRelevanceError };
