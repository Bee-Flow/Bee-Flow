// @typecheck
/**
 * A DATATABLE AS AGENT KNOWLEDGE — `datatable_query`, read-only, at question
 * time, as the person asking.
 *
 * A price list, a project register, a list of standard clauses. The owner of an
 * agent picks a table in the editor; the agent can then look a row up while it
 * answers, and cite it. One tool, one grant section:
 *
 *   config.tools.datatables = { [datatableId]: { scope:'own'|'all', columns } }
 *
 * ── LIVE, NOT INGESTED — AND NOT THE SAME THING AS THE KB SOURCE ────
 * `core/kb/sources/datatable.js` (K8) copies rows into `documents` on a
 * schedule and reads them back as embedded chunks. This reads the TABLE, now,
 * with SQL. Two consequences worth stating, because they are the whole reason
 * both exist:
 *
 *   K8 answers "what does the handbook say about the XL", fuzzily, over
 *   whatever was synced — and it reads AS THE KNOWLEDGE BASE'S OWNER, so its
 *   rows become visible to everyone the KB is shared with.
 *
 *   This answers "what is the XL's price right now", exactly, and it reads AS
 *   THE PERSON ASKING. Two colleagues asking the same agent the same question
 *   can get different rows, and that is correct: the table's own row-level
 *   rules are the ones that decide, per asker, every time.
 *
 * ── AS THE ASKER. NEVER AS THE AGENT'S OWNER ────────────────────────
 * The grade is recomputed from the table row and its grants on EVERY call, for
 * the asker (`resolveDatatableForStep`, which carries that refusal itself), and
 * the access predicate is the same one the routes and the automation runner
 * compile. There is deliberately no `actAs:'owner'` here: connection lending
 * exists so an agent can use its owner's Gmail token, and a datatable is not a
 * token — borrowing the owner's grade would hand every colleague the owner's
 * view of an HR table through a chat box.
 *
 * `scope:'own'` narrows FURTHER, on top of that predicate — `created_by =` the
 * asker — and it is the default for anything unreadable in the grant
 * (`toolPolicy.datatableGrantsOf`). It is a narrowing, never a replacement: an
 * asker who may see nothing still sees nothing when the grant says 'all'.
 *
 * ── WHAT THE MODEL MAY ADDRESS ──────────────────────────────────────
 * Only the granted columns, and only through the compiler's CLOSED descriptor
 * (field + op + bound value) — there is no SQL surface here, the same as every
 * other datatable path.
 *
 * The filterable set is the granted set, NOT everything the compiler will
 * resolve. `queryCompiler.resolveColumn` accepts the system columns
 * (id/created_at/updated_at/created_by/org_id) for filter and sort whatever the
 * table declares, so passing the model's `field` straight through would let it
 * binary-search a column the owner deliberately left out — `created_by eq X`
 * answers "did X write a row in here", one call at a time, without that column
 * ever being returned. So `created_by` and `org_id` are refused outright and
 * only `created_at`/`updated_at` ride along, for ordering and date filters:
 * they say when a row was touched, never by whom.
 *
 * ── A FAILED CHECK IS A REFUSAL, NEVER AN EMPTY TABLE ───────────────
 * Every failure below comes back as an `error` the model has to relay. None of
 * them returns `rows: []`, because "there are no matching rows" and "I could
 * not find out" are different sentences and only one of them is true — and the
 * false one is the reassuring one. That includes the identity read: an
 * unresolved account degrades to "in no org, not an admin, in no group", so
 * `resolveDatatableForStep` is handed `identityError` and refuses an org table
 * with `datatable_identity_unavailable` rather than blaming the owner for a
 * lookup failure.
 *
 * ── OFFERED AND ENFORCED, TWICE ─────────────────────────────────────
 * `buildDatatableTools` resolves every granted table AS THE ASKER and omits the
 * ones they cannot read, so the model is never told about a table it would be
 * refused on (and no table name leaks through a tool description). That is a
 * convenience, not the gate: `executeDatatableTool` re-reads the grants off the
 * PUBLISHED agent config and re-resolves the table on every call. A definition
 * assembled at the top of a turn is a snapshot, and a grant revoked mid-turn
 * has to stop working inside that turn.
 *
 * A table dropped from the stack because the DATABASE blinked is a different
 * thing from one the asker may not read, and it is the same false reassurance
 * in another place: the agent then answers the question from its own head,
 * with no sign that a source went missing. It is still not offered — a table
 * we could not resolve is not a table we can serve — but the count of them
 * reaches the tool description, so the model can say a source was unreachable
 * instead of answering as though it had been read. `ANSWERED_REFUSALS` is
 * where the two are told apart.
 */

'use strict';

const { toCitation } = require('../kb/citation');
const { DATATABLE_QUERY_TOOL, DEFAULT_ROW_LIMIT, MAX_ROW_LIMIT, MAX_QUERY_FILTERS, MAX_ORG_PROBES, HIDDEN_COLUMNS, _deps, grantsOf, resolveAsker, resolveForAsker, resolveGrantedTarget, declaredColumnsOf, grantedColumnsFor, describeGrantedTable, toolDefinitionFor, buildDatatableTools } = require('./datatableToolDefs');
const { MAX_CELL_CHARS, ORDERABLE_SYSTEM_COLUMNS, VALUE_PARTS, rowLabel, clampRowLimit, renderRowText, answerText } = require('./datatableRows');
const { parseLookup, runLookup, lookupResult, chatLookupCaps } = require('../dataEngine/tableLookup.mts');

/**
 * @param {string} toolName
 */
function isDatatableTool(toolName) {
    return toolName === DATATABLE_QUERY_TOOL;
}

/**
 * A refusal the model relays. Never `{rows: []}` — see the module header.
 * @param {string} message
 */
function refuse(message) {
    return { error: message };
}

/**
 * The grant and the table, resolved AS THE ASKER, fresh off the published
 * config: `{ grant, resolved }` or `{ refusal }`.
 * @param {Record<string, unknown>} args
 * @param {string} userId
 * @param {string} agentId
 * @param {ReturnType<typeof _deps>} deps
 */
async function grantedTableFor(args, userId, agentId, deps) {
    // Never the definition assembled at the top of the turn: a grant revoked
    // while the model was thinking has to stop working inside the same turn.
    let agent;
    try {
        agent = await deps.agentStore.getForRuntime(agentId);
    } catch (e) {
        return { refusal: refuse(`Could not check which tables this assistant may read (${/** @type {Error} */ (e).message}). Nothing was read.`) };
    }
    const grants = grantsOf(agent && agent.config, deps);
    if (Object.keys(grants).length === 0) {
        return { refusal: refuse('This assistant has no data tables. Answer from what you already know instead.') };
    }
    const datatableId = typeof args.datatable_id === 'string' ? args.datatable_id.trim() : '';
    if (!datatableId || !Object.hasOwn(grants, datatableId)) {
        // The granted ids are deliberately NOT listed back. Some of them are
        // tables this asker cannot read, and `buildDatatableTools` goes to the
        // trouble of keeping those out of the tool description — enumerating
        // them in an error would hand them over through the back door. The
        // model already has the readable ones in its tool definition.
        return { refusal: refuse(`"${datatableId || '(none given)'}" is not a table this assistant may read. `
            + 'Use one of the table ids listed in the tool description.') };
    }
    const grant = grants[datatableId];
    const asker = await resolveAsker(userId, deps);
    try {
        return { grant, datatableId, resolved: await resolveGrantedTarget(datatableId, grant, asker, deps, grants) };
    } catch (e) {
        // A refusal, an outage and a deleted table are three different
        // sentences, and every one of them beats "no rows found".
        return { refusal: refuse(e && /** @type {Error} */ (e).message ? /** @type {Error} */ (e).message : 'That table could not be read.') };
    }
}

/**
 * Run `datatable_query`: one lookup, or a batch, in one granted table
 * (core/dataEngine/tableLookup.mts), as the person asking.
 *
 * @param {string} toolName
 * @param {Record<string, unknown>} toolArgs   the model's arguments
 * @param {{ userId?: string, agentId?: string, deps?: object }} [context]
 *   userId: the person asking — the identity every access decision here is made for;
 *   agentId: whose grants apply; deps: injection seam for tests
 */
async function executeDatatableTool(toolName, toolArgs, context = {}) {
    if (!isDatatableTool(toolName)) return refuse(`Unknown tool: ${toolName}`);
    const deps = _deps(context.deps);
    const args = (toolArgs && typeof toolArgs === 'object' && !Array.isArray(toolArgs)) ? toolArgs : {};

    const userId = context.userId;
    if (!userId) {
        return refuse('This table can only be read on behalf of a signed-in person, and this run has none.');
    }
    const agentId = context.agentId;
    if (!agentId) {
        return refuse('Only an assistant whose owner granted a table can read one, and this run is not one.');
    }

    const granted = await grantedTableFor(args, userId, agentId, deps);
    if (granted.refusal) return granted.refusal;
    const { grant, datatableId, resolved } = granted;
    const { table, target, orgId } = resolved;
    if (target.columns.length === 0) {
        return refuse(`No columns of "${table.name}" are shared with this assistant, so there is nothing to read. `
            + 'Its owner has to pick the columns in the assistant\'s editor.');
    }

    const caps = chatLookupCaps();
    const parsed = parseLookup(args, target, caps);
    if ('error' in parsed) return refuse(parsed.error);
    const run = await runLookup(target, parsed.plan);
    // A derived field the rules found nothing for reads "null (not found)", as in an AI step.
    const derived = target.derived ? new Set(Object.keys(target.derived)) : undefined;
    const { output, rows } = lookupResult(parsed.plan, run, caps, derived);
    // A failure with nothing found before it is a refusal, never `results: []`.
    // It carries no stored value either: a note an earlier lookup of the batch made
    // (the values that come closest) has not been scanned, so it stays behind.
    if (output.error && !(Array.isArray(output.results) && output.results.length > 0)) {
        return Object.fromEntries(Object.entries(output).filter(([k]) => k !== 'results' && k !== 'returned' && !VALUE_PARTS.includes(k)));
    }
    const rowsScope = grant.scope === 'own' ? 'only rows the person asking created' : 'every row the person asking may see';
    const shown = parsed.plan.fields;
    // Every stored value the answer carries is scanned: the rows, and what an op or a note lists.
    const text = answerText(output, rows, shown, deps);
    return shieldAndCite({ output, rows, text, shown, table, datatableId, orgId, userId, rowsScope }, deps);
}

/**
 * ── THE PRIVACY SHIELD, ON THIS PATH TOO ────────────────────────────
 *
 * These rows go to a model. The SAME rows reaching the same model through the
 * knowledge-base route (K8) are scanned first — tokenised, so the agent knows
 * the terms and not the customer, or blocked outright.
 *
 * One scan per tool call, over the rendered rows of the whole batch, not one
 * per row: fifty guard round trips inside a chat turn is not a privacy
 * feature, it is an outage.
 *
 * The switch is the org's knowledge-base setting (`privacy_scan_knowledge_bases`),
 * deliberately: it is the same data going to the same model. The org is the
 * TABLE's (for an app table: the app's) — the policy belongs to whoever owns the
 * data, not to whoever happens to be asking.
 *
 * AND IT FAILS CLOSED, which is where this differs from the ingest path.
 * `applyShield` answers PASS with `piiStatus: 'unscanned'` when it could not
 * read the policy, could not reach the detector, or the detector threw. Here
 * there is no row to mark and no later — the text either goes to the model or
 * it does not. So "I could not check" refuses.
 * @param {{ output: Record<string, any>, rows: Record<string, any>[], text: string, shown: string[], table: { name: string },
 *   datatableId: string, orgId: string | null, userId: string, rowsScope: string }} a
 * @param {ReturnType<typeof _deps>} deps
 */
async function shieldAndCite({ output, rows, text, shown, table, datatableId, orgId, userId, rowsScope }, deps) {
    let shielded = null;
    if (text) {
        const verdict = await deps.applyShield({
            orgId: orgId || null,
            userId,
            text,
            filename: table.name || 'table',
        }).catch(e => ({ _threw: e }));

        if (verdict && verdict._threw) {
            return refuse(`The privacy check on this table could not run (${verdict._threw.message}). Nothing was read.`);
        }
        if (verdict.outcome === deps.SHIELD_OUTCOME.SKIPPED) {
            return refuse(`This table holds personal data that your organisation does not allow an assistant to read (${verdict.reason || 'blocked by the privacy shield'}). Nothing was read.`);
        }
        if (verdict.piiStatus === 'unscanned') {
            return refuse(`This table could not be checked for personal data (${verdict.reason || 'the privacy check did not answer'}), so it was not read.`);
        }
        // PASS with 'none' (shield off) and PASS with 'found' (the legacy "warn"
        // setting: mark it, do not touch it) both keep the rows as they are.
        if (verdict.outcome === deps.SHIELD_OUTCOME.REDACTED) shielded = verdict.text;
    }

    if (shielded !== null) {
        // A redacted answer travels as ONE source and ONE row: a tokenised blob
        // cannot honestly be split back into the columns it came from. Every part
        // that went into the scan is in the blob, so none of it stays beside it.
        const rest = Object.fromEntries(Object.entries(output).filter(([k]) => k !== 'results' && !VALUE_PARTS.includes(k)));
        return {
            _action: 'kb_sources',
            _sources: [toCitation({
                title: table.name, content: shielded, datatable_id: datatableId, row_id: null, section: table.name,
            }, { index: 0, kind: 'datatable_row', source: { id: null, name: table.name } })],
            ...rest,
            rows_scope: rowsScope,
            privacy: 'Personal data in these rows was replaced with placeholders before you saw them. The terms are real; the people are not named.',
            results: [{ row_id: null, redacted_rows: shielded }],
        };
    }

    // `toolRoundExecutor` reads `_sources` and `results` by the same index, so
    // the two lists stay aligned row for row (`rows` is in `results` order).
    const sources = rows.map((row, index) => toCitation({
        title: rowLabel(row, shown),
        content: renderRowText(row, shown, deps),
        datatable_id: datatableId,
        row_id: row.id,
        // There are no headings in a table, so the chip's heading is the table's name.
        section: table.name,
    }, { index, kind: 'datatable_row', source: { id: null, name: table.name } }));
    return { _action: 'kb_sources', _sources: sources, ...output, rows_scope: rowsScope };
}

module.exports = {
    DATATABLE_QUERY_TOOL,
    isDatatableTool,
    buildDatatableTools,
    executeDatatableTool,
    // Exported for the colocated tests and for the editor surfaces that need
    // the same bounds the runtime uses.
    DEFAULT_ROW_LIMIT, MAX_ROW_LIMIT, MAX_QUERY_FILTERS, MAX_CELL_CHARS, MAX_ORG_PROBES,
    HIDDEN_COLUMNS, ORDERABLE_SYSTEM_COLUMNS,
    declaredColumnsOf, grantedColumnsFor, rowLabel,
    resolveAsker, resolveForAsker, describeGrantedTable, toolDefinitionFor, clampRowLimit,
};

/**
 * @typedef {{
 *   agentStore: typeof import('../../stores/agentStore'),
 *   datatableDbStore: typeof import('../../stores/datatableDbStore'),
 *   resolveDatatableForStep: typeof import('../automationRunner/datatableResolve').resolveDatatableForStep,
 *   queryCompiler: typeof import('../dataEngine/queryCompiler'),
 *   accessFilter: typeof import('../dataEngine/accessFilter'),
 *   askerContext: typeof import('../kb/askerContext').askerContext,
 *   applyShield: typeof import('../kb/ingestPrivacy').applyShield,
 *   SHIELD_OUTCOME: typeof import('../kb/ingestPrivacy').OUTCOME,
 *   userStore: typeof import('../../stores/userStore'),
 *   toolPolicy: typeof import('../agentRuntime/toolPolicy'),
 *   renderRow: typeof import('../kb/sources/datatable').renderRow,
 * }} DatatableDeps
 */

/** @typedef {ReturnType<typeof import('../agentRuntime/toolPolicy').datatableGrantsOf>[string]} DatatableGrant */

/** @typedef {import('../automationRunner/datatableResolve').ResolvedDatatable['tableMeta']} TableMeta */

/** One declared column of a table descriptor. @typedef {{ key?: string, type?: string, computed?: { stored?: boolean } }} DatatableField */

/** @typedef {Awaited<ReturnType<typeof resolveAsker>>} Asker */

/** A data-table row as the database returns it (user-defined columns). @typedef {Record<string, any>} DatatableRecord */
