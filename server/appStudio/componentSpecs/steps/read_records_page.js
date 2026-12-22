// @typecheck strict
'use strict';

module.exports = {
    kind: 'read_records_page',
    since: 10,
    side: 'server',
    budget: 'light',
    handler: 'file',
    retrySafe: true,
    childSlots: [],
    // The test runner only resolves this step against an isolated twin. Never return rows to an MCP preview.
    policy: { click: 'step', background: 'run', mailboxHook: 'refuse', unattended: 'run', mcpRun: 'refuse', mcpDryRun: 'skip', public: 'refuse', test: 'run', egress: 'internal' },
    fields: {
        source: { type: 'binding', required: true, description: 'A records binding on an app table. Optional filter, match, fields and limit (1–200, default 100). The order is always ascending record ID.' },
        cursor: { type: 'binding', description: 'Empty for the first page. Otherwise use the previous nextCursor for the same viewer and selection.' },
        resultVar: { type: 'string', required: true, maxLen: 60, description: 'Stores { records, count, hasMore, nextCursor }. The last page has nextCursor null.' },
    },
    description: 'Read one page of app records in stable ID order. '
        + 'Use a bounded while loop and process vars.page.records before moving on. Set the cursor from vars.page.nextCursor. '
        + 'Stop at hasMore false. If the run must stop sooner, save the cursor after the last successfully processed page. '
        + 'Each read reapplies current permissions and filters. A cursor is a position, not a snapshot. Linked tables and public pages are excluded.',
};
