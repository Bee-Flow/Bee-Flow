'use strict';

/**
 * The inbox's dependencies (inbox.mts InboxDeps) for tests: the address rows in memory, and what the
 * caller hands in for the app, its model and its inbox table.
 *
 *   const deps = inboxDeps({ getApp, getModel, transaction });   // plus any member to replace
 */

function inboxDeps(own) {
    const endpoints = new Map();
    const queued = [];
    return {
        endpoints, queued,
        endpointById: async (inboxId) => [...endpoints.values()].find((e) => e.inboxId === inboxId) ?? null,
        saveEndpoint: async (appId, sourceId, newId, secretHash) => {
            const at = `${appId}:${sourceId}`;
            const had = endpoints.get(at);
            endpoints.set(at, { inboxId: had ? had.inboxId : newId, appId, sourceId, secretHash });
            return { inboxId: endpoints.get(at).inboxId, rotated: !!had };
        },
        sourceBlock: async () => null,
        refusal: async () => null,
        enqueue: async (job) => { queued.push(job); },
        take: async () => ({ ok: true }),
        audit: async () => {},
        ...own,
    };
}

module.exports = { inboxDeps };
