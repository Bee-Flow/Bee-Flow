// @typecheck strict
'use strict';

const { matchableFilter } = require('./matchableFilter.mts');
const { applyDslFilter } = require('../triggers/dslFilters');
const { pickMatcher } = require('./filters');
const { normaliseNextcloudPayload } = require('./ncPayload.mts');

/**
 * The same source-specific predicate and rich DSL apply to direct pushes,
 * subscription-targeted mail and events committed in a polling batch.
 * @typedef {import('../../core/automationModel/dslFilters').TriggerPayload} Payload
 * @typedef {Parameters<typeof matchableFilter>[1]} Rule
 * @param {string} provider
 * @param {string} event
 */
function matcherFor(provider, event) {
    const match = pickMatcher(provider, event);
    /** @param {Payload} payload @param {unknown} filter */
    const test = (payload, filter) => {
        if (filter === null) return match(payload, null);
        if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return false;
        return match(payload, { ...filter });
    };
    /** @param {Rule} sub @param {Payload} payload */
    return (sub, payload) => applyDslFilter(payload, matchableFilter(provider, sub) ?? null, test);
}

/** @param {string} provider @param {string} event @param {Payload} payload */
function canonicalPayload(provider, event, payload) {
    return provider === 'nextcloud' ? normaliseNextcloudPayload(event, payload) : payload;
}

/**
 * @param {Rule & { provider: string, eventType: string }} sub
 * @param {Payload[]} events
 */
function matchingEvents(sub, events) {
    if (!events.length) return [];
    const matches = matcherFor(sub.provider, sub.eventType);
    return events.map(event => canonicalPayload(sub.provider, sub.eventType, event)).filter(payload => matches(sub, payload));
}

module.exports = { matcherFor, canonicalPayload, matchingEvents };
