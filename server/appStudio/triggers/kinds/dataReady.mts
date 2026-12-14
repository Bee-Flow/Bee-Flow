/**
 * The `dataReady` trigger: run an action when a table of the app has new data in it, after a source
 * loaded it (and, for a model table, after its refresh).
 *
 *   { id, kind: 'dataReady', actionId, tableId }
 *
 *   tableId   a table of the app's data model that a source loads or a refresh makes (a raw table,
 *             or a model table), by its id
 *
 * It fires once per load or refresh that CHANGED rows of the table, never on a run that found
 * nothing new. The run is the app owner (unattendedIdentity.mts) and reads what happened as the
 * `trigger` root under its kind's own name:
 *
 *   trigger.kind                 'dataReady'
 *   trigger.dataReady.tableId    the table
 *   trigger.dataReady.rows       how many rows the run changed
 *   trigger.dataReady.at         when it finished (ISO text)
 *
 * The rows a source brings in are the source's own data, so the run may hold no http_request step,
 * as for a webhook delivery: what a source delivers does not leave again over HTTP.
 *
 * The version: a definition with this kind is stored as the version it was introduced in
 * (`since`): an installation that reads an older version refuses it before anything is written.
 */

import type { Finding, KindValidateCtx, Obj, Push, TriggerKind } from '../triggerKinds.mts';
import { INBOUND_REFUSED_KINDS } from '../recordTriggerRule.mts';
import { DATA_READY_SINCE } from '../dataReadyWord.mts';

const MAX_ID_LEN = 80;
const PROBLEM = 'tableId is the id of a table of the app that a source loads';

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTableId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LEN;

function canon(raw: Obj, at: string, push: Push): Obj | null {
    if (!isTableId(raw.tableId)) {
        push('triggers.data_ready_invalid', `${at}.tableId`, `${PROBLEM} — the trigger was removed.`);
        return null;
    }
    return { tableId: raw.tableId };
}

function validate(trigger: Obj, at: string, ctx: KindValidateCtx): void {
    const finding = (message: string, hint: string): Finding => ({ code: 'triggers.data_ready_invalid', severity: 'error', path: `${at}.tableId`, message, hint });
    if (!isTableId(trigger.tableId)) {
        ctx.pushE(finding(`Data-ready trigger: ${PROBLEM}.`, 'Write tableId: "tbl_…" for the table whose new data starts the action.'));
        return;
    }
    if (ctx.dataModel === undefined) return;
    const tables = isObject(ctx.dataModel) && Array.isArray(ctx.dataModel.tables) ? ctx.dataModel.tables : [];
    if (!tables.some((t) => isObject(t) && t.id === trigger.tableId)) {
        ctx.pushE(finding(`A data-ready trigger names table ${JSON.stringify(trigger.tableId)}, which is not in the app's data model.`, 'Point it at a table a source loads, or add the source first.'));
    }
}

const dataReady: TriggerKind = {
    kind: 'dataReady',
    since: DATA_READY_SINCE,
    // In a test (the app's test twin) a trigger of this kind is counted as fired, never delivered.
    test: 'capture',
    fields: ['tableId'],
    canon,
    validate,
    config: (trigger) => ({ tableId: trigger.tableId }),
    refusedKinds: INBOUND_REFUSED_KINDS,
    shape: '{ id, kind: "dataReady", actionId, tableId, enabled? }',
    description: 'dataReady runs the action when a source has loaded new rows into table tableId (a table of the app that a source fills), '
        + 'once per load that changed rows, never when a load found nothing new. '
        + 'The action reads trigger.dataReady.tableId, trigger.dataReady.rows (how many rows changed) and trigger.dataReady.at. '
        + 'The rows come from outside, so the action may hold no http_request step.',
};

export default dataReady;
