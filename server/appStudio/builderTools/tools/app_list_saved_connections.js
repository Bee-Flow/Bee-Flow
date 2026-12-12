// @typecheck strict
'use strict';
// The owner's saved connections, by name only (warehouse/sourceReadTools.mts).
module.exports = {
    name: 'app_list_saved_connections',
    since: 4,
    description: 'The owner\'s saved connections a source can use: [{ provider, status }], names only, never a credential. A REST source names one in connection.credentialProvider; an integration source uses the connection of its integration. With none, tell the user to connect one in Settings → Connections.',
    schema: { type: 'object', properties: {} },
    apply: (/** @type {Parameters<typeof import('../../warehouse/sourceReadTools.mts').listSavedConnections>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../../warehouse/sourceReadTools.mts').listSavedConnections(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_warehouse.act_list_saved_connections', en: 'Listed saved connections' },
};
