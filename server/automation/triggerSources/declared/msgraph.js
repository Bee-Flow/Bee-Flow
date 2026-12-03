// @typecheck strict
/**
 * Microsoft 365. Delivered by Graph change notifications to a webhook, so
 * without a public base URL a subscription can never fire — which is why the
 * availability rule requires one rather than listing it dishonestly.
 *
 * Migrated verbatim from the hardcoded TRIGGER_PROVIDERS array and the
 * TRIGGER_FIELDS_BY_EVENT / TRIGGER_OUTPUT_SAMPLES maps. The catalog payload is
 * guarded byte-for-byte by triggerRegistry.golden.test.js.
 */
module.exports = { TRIGGER_SOURCES: [{
        id: 'msgraph',
        label: 'Microsoft 365 (Outlook)',
        order: 70,
        defaultEvent: 'mail.new',
        availability: {
            kind: 'tools',
            apps: ['outlook', 'ms-calendar', 'onedrive', 'outlook-readonly'],
            requiresPublicBaseUrl: true,
        },
        events: [
            {
                id: 'mail.new',
                label: 'New email (Outlook)',
                fields: ['subscriptionId', 'changeType', 'resource', 'resourceData', 'mailbox'],
                sample: {
                    subscriptionId: 'a1b2c3d4-0000-0000-0000-000000000001',
                    changeType: 'created',
                    resource: 'Users(\'user-guid\')/Messages(\'AAMkAGI2…\')',
                    resourceData: {
                        id: 'AAMkAGI2…',
                        '@odata.type': '#Microsoft.Graph.Message',
                    },
                    mailbox: 'me',
                },
                // filter.mailbox: "me" (or absent) watches the own inbox through a
                // Graph subscription; a shared mailbox's address is polled instead
                // (Graph has no change notifications for shared mailboxes on
                // delegated access), see triggerBus/pollers/msGraphMail.mts.
                configFields: [
                    {
                        key: 'mailbox',
                        label: 'Mailbox',
                        hint: 'Empty or "me" for your own inbox, or the address of a shared mailbox you have Full Access to (checked about once a minute).',
                    },
                ],
                scope: 'user',
                source: {
                    kind: 'push',
                },
            },
            {
                id: 'mail.flagged',
                label: 'Email flagged',
                fields: ['subscriptionId', 'changeType', 'resource', 'resourceData'],
                sample: {
                    subscriptionId: 'a1b2c3d4-0000-0000-0000-000000000002',
                    changeType: 'updated',
                    resource: 'Users(\'user-guid\')/Messages(\'AAMkAGI2…\')',
                    resourceData: {
                        id: 'AAMkAGI2…',
                        '@odata.type': '#Microsoft.Graph.Message',
                    },
                },
                scope: 'user',
                source: {
                    kind: 'push',
                },
            },
            {
                id: 'event.created',
                label: 'Calendar event created',
                fields: ['subscriptionId', 'changeType', 'resource', 'resourceData'],
                sample: {
                    subscriptionId: 'a1b2c3d4-0000-0000-0000-000000000003',
                    changeType: 'created',
                    resource: 'Users(\'user-guid\')/Events(\'AAMkAGI2…\')',
                    resourceData: {
                        id: 'AAMkAGI2…',
                        '@odata.type': '#Microsoft.Graph.Event',
                    },
                },
                scope: 'user',
                source: {
                    kind: 'push',
                },
            },
            {
                id: 'event.changed',
                label: 'Calendar event changed',
                fields: ['subscriptionId', 'changeType', 'resource', 'resourceData'],
                sample: {
                    subscriptionId: 'a1b2c3d4-0000-0000-0000-000000000004',
                    changeType: 'updated',
                    resource: 'Users(\'user-guid\')/Events(\'AAMkAGI2…\')',
                    resourceData: {
                        id: 'AAMkAGI2…',
                        '@odata.type': '#Microsoft.Graph.Event',
                    },
                },
                scope: 'user',
                source: {
                    kind: 'push',
                },
            },
            {
                id: 'file.new',
                label: 'New OneDrive file',
                // One event per file, read from the drive's delta feed by
                // triggerBus/pollers/msGraphDrive.mts (a Graph drive notification
                // names no file; it only makes the row due sooner).
                fields: ['subscriptionId', 'changeType', 'resource', 'resourceData', 'name', 'webUrl', 'mimeType', 'size', 'createdDateTime', 'lastModifiedDateTime', 'driveId'],
                sample: {
                    subscriptionId: 'a1b2c3d4-0000-0000-0000-000000000006',
                    changeType: 'created',
                    resource: 'me/drive/root',
                    resourceData: {
                        id: '01BYE5RZ…',
                        '@odata.type': '#Microsoft.Graph.DriveItem',
                    },
                    name: 'Report.xlsx',
                    webUrl: 'https://example-my.sharepoint.com/personal/user/Documents/Report.xlsx',
                    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    size: 24576,
                    createdDateTime: '2026-12-03T09:05:00Z',
                    lastModifiedDateTime: '2026-12-03T09:05:00Z',
                    driveId: 'b!a1b2c3…',
                },
                scope: 'user',
                source: {
                    kind: 'push',
                },
            },
            {
                id: 'file.changed',
                label: 'OneDrive file changed',
                // One event per file, read from the drive's delta feed by
                // triggerBus/pollers/msGraphDrive.mts (a Graph drive notification
                // names no file; it only makes the row due sooner).
                fields: ['subscriptionId', 'changeType', 'resource', 'resourceData', 'name', 'webUrl', 'mimeType', 'size', 'createdDateTime', 'lastModifiedDateTime', 'driveId'],
                sample: {
                    subscriptionId: 'a1b2c3d4-0000-0000-0000-000000000007',
                    changeType: 'updated',
                    resource: 'me/drive/root',
                    resourceData: {
                        id: '01BYE5RZ…',
                        '@odata.type': '#Microsoft.Graph.DriveItem',
                    },
                    name: 'Report.xlsx',
                    webUrl: 'https://example-my.sharepoint.com/personal/user/Documents/Report.xlsx',
                    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    size: 24576,
                    createdDateTime: '2026-12-03T09:05:00Z',
                    lastModifiedDateTime: '2026-12-03T09:05:00Z',
                    driveId: 'b!a1b2c3…',
                },
                scope: 'user',
                source: {
                    kind: 'push',
                },
            },
            {
                id: 'event.updated',
                label: 'event.updated',
                hidden: true,
                fields: ['subscriptionId', 'changeType', 'resource', 'resourceData'],
                sample: {
                    subscriptionId: 'a1b2c3d4-0000-0000-0000-000000000005',
                    changeType: 'updated',
                    resource: 'Users(\'user-guid\')/Events(\'AAMkAGI2…\')',
                    resourceData: {
                        id: 'AAMkAGI2…',
                        '@odata.type': '#Microsoft.Graph.Event',
                    },
                },
                scope: 'user',
                source: {
                    kind: 'push',
                },
            },
        ],
    }] };
