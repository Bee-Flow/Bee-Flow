// @typecheck strict
'use strict';

const { readTriggers } = require('../../triggers/triggerSpec.mts');
const { triggerKind } = require('../../triggers/triggerKinds.mts');

module.exports = {
    name: 'app_list_triggers',
    since: 3,
    description: 'Read trigger definitions in the current app draft, including record triggers. Pass id to read one trigger.',
    schema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'Optional trigger id.' } },
    },
    apply: (/** @type {{ def: unknown }} */ draftWrap, /** @type {{ id?: string }} */ args) => {
        const triggers = readTriggers(draftWrap.def).map((trigger) => {
            const config = triggerKind(trigger.kind)?.config(trigger);
            return { ...config, id: trigger.id, kind: trigger.kind, actionId: trigger.actionId, enabled: trigger.enabled !== false };
        });
        if (args?.id === undefined) return { triggers };
        const trigger = triggers.find((entry) => entry.id === args.id);
        return trigger ? { trigger } : { error: `Unknown trigger "${args.id}".` };
    },
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_apps_schedule.act_list_triggers', en: 'Read triggers' },
};
