/**
 * What follows a finished load for sources that are fresh and live (loadEvents.mts): the
 * registrations of the listeners of the inbox (inbox.mts) and the `dataReady` triggers
 * (dataReady.mts) and the refresh of the model tables that follow the raw table (refreshRun.mts). Imported for its effect by the load run, so requiring a listener's module starts
 * nothing by itself.
 */

import { announceDataReady } from './dataReady.mts';
import { registerInboxListener } from './inbox.mts';
import { onLoadFinished } from './loadEvents.mts';
import { queueAfterLoadEvent } from './refreshRun.mts';

registerInboxListener();
onLoadFinished('dataReady', async (e) => { await announceDataReady({ appId: e.appId, tableId: e.tableId, changed: e.changed }); });
onLoadFinished('refresh', async (e) => { await queueAfterLoadEvent(e); });
