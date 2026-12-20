// @typecheck strict
'use strict';

const { KIND_OF_SECTION } = require('./stagePayload');

/** @param {{notes?:{changes?:Array<{entityId?:string,text?:string}>}}} release @param {string} ref */
function noteFor(release, ref) {
    const changes = Array.isArray(release?.notes?.changes) ? release.notes.changes : [];
    const hit = changes.find(c => c && c.entityId === ref);
    return hit ? (hit.text || null) : null;
}

/** The release's entities with their section, kind and install kind, by ref.
 * @param {{solution?:{entities?:Record<string, Array<{ref:string, kind?:string}>>}}} manifest
 */
function releaseEntities(manifest) {
    const out = new Map();
    const entities = (manifest && manifest.solution && manifest.solution.entities) || {};
    for (const [section, kind] of Object.entries(KIND_OF_SECTION)) {
        for (const entity of Array.isArray(entities[section]) ? entities[section] : []) {
            if (!entity || typeof entity.ref !== 'string') continue;
            const installKind = kind === 'automation' && ['block', 'layer'].includes(entity.kind || '') ? entity.kind : kind;
            out.set(entity.ref, { ref: entity.ref, section, kind, installKind, entity });
        }
    }
    return out;
}

module.exports = { noteFor, releaseEntities };
