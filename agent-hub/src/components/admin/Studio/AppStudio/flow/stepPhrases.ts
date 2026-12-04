import { findModal } from '../inspector/actionLabels';
import { PHRASE_PREFIX, plainText, screenNameOf, tableNameOf, withText } from './phraseArgs';
import type { PhraseContext, PhrasePick, StepPhrase } from './phraseArgs';
import { STEP_CATALOG } from './stepCatalog';
import type { ActionStep } from './stepCatalog';
import { EXTENSION_STEP_KINDS, stepMeta } from './stepKinds';

/**
 * A step in one verb phrase, third person, completing "When clicked, it …": "adds a row to
 * Requests", "emails the manager", "opens the Thanks screen". The sentence a person reads for a
 * whole action is made of these (inspector/describeEffect.ts).
 *
 * The base kinds are the table below; a registry kind carries its own `phrase` in its file under
 * steps/ (one file per kind). Both name every wording they can produce in `texts`, so
 * stepPhrases.lockstep.test.ts can hold each one to the dictionaries. A field that holds a formula
 * or a placeholder is never printed: the generic wording says "a message" rather than a
 * calculation, and a missing name never reaches the sentence as "undefined".
 */

const only = (suffix: string, en: string): StepPhrase => ({ texts: { [suffix]: en } });

/** A kind with a plain wording and a named one, chosen by one text. */
function named(
    suffix: string, plain: string, namedEn: string, param: string, read: (step: ActionStep, ctx: PhraseContext) => string,
): StepPhrase {
    return {
        texts: { [suffix]: plain, [`${suffix}_${param}`]: namedEn },
        pick: (step, ctx) => withText(suffix, `${suffix}_${param}`, param, read(step, ctx)),
    };
}

/** A kind that names a table, in the wording of the kind's own preposition. */
const onTable = (suffix: string, plain: string, withTable: string): StepPhrase => named(
    suffix, plain, withTable, 'table', (step, ctx) => tableNameOf(ctx, step.tableId),
);

const modalNamed = (suffix: string, plain: string, withName: string): StepPhrase => named(
    suffix, plain, withName, 'name', (step, ctx) => plainText(findModal(ctx.definition, typeof step.modalId === 'string' ? step.modalId : undefined), 40),
);

const FILE_FORMATS = new Set(['csv', 'xlsx', 'json', 'pdf', 'docx', 'pptx', 'txt', 'html']);

function generateFilePick(step: ActionStep): PhrasePick {
    const format = typeof step.format === 'string' && FILE_FORMATS.has(step.format) ? step.format.toUpperCase() : '';
    return withText('generate_file', 'generate_file_format', 'format', format);
}

function variableName(step: ActionStep): string {
    const name = typeof step.name === 'string' ? step.name : '';
    return /^[A-Za-z_]\w{0,23}$/.test(name) ? name : '';
}

export const BASE_STEP_PHRASES: Record<string, StepPhrase> = {
    navigate: named('navigate', 'opens another screen', 'opens the {screen} screen', 'screen', (step, ctx) => screenNameOf(ctx, step.screenId)),
    toast: named('toast', 'shows a message', 'shows the message “{text}”', 'text', (step) => plainText(step.message)),
    open_url: named('open_url', 'opens a web page', 'opens {url}', 'url', (step) => plainText(step.url, 40)),
    open_modal: modalNamed('open_modal', 'opens a dialog', 'opens the “{name}” dialog'),
    close_modal: modalNamed('close_modal', 'closes a dialog', 'closes the “{name}” dialog'),
    reset_form: only('reset_form', 'clears the form'),
    download_file: named('download_file', 'downloads a file', 'downloads {name}', 'name', (step) => plainText(step.fileName, 40)),
    confirm: named('confirm', 'asks for confirmation', 'asks for confirmation: “{text}”', 'text', (step) => plainText(step.message)),
    set_variable: named('set_variable', 'remembers a value', 'remembers {name}', 'name', variableName),
    refresh: onTable('refresh', 'refreshes the data', 'refreshes {table}'),
    run_automation: {
        texts: { run_automation: 'starts an automation', run_automation_titled: 'starts the automation “{title}”' },
        pick: (step, ctx) => {
            const title = typeof ctx.titleFor === 'function' ? plainText(ctx.titleFor(step.automationId as string | null | undefined), 40) : '';
            return withText('run_automation', 'run_automation_titled', 'title', title);
        },
    },
    create_record: onTable('create_record', 'adds a row', 'adds a row to {table}'),
    update_record: onTable('update_record', 'changes a row', 'changes a row in {table}'),
    delete_record: onTable('delete_record', 'deletes a row', 'deletes a row from {table}'),
    request_approval: only('request_approval', 'asks for approval'),
    ai_extract: only('ai_extract', 'asks the AI to read data from a document'),
    ai_generate: named('ai_generate', 'asks the AI to write something', 'asks the AI: “{text}”', 'text', (step) => plainText(step.prompt)),
    kb_query: only('kb_query', 'searches the knowledge base'),
    send_email: named('send_email', 'sends an e-mail', 'emails {to}', 'to', (step) => plainText(step.to, 40)),
    generate_file: {
        texts: { generate_file: 'creates a file', generate_file_format: 'creates a {format} file' },
        pick: generateFilePick,
    },
    fill_document: only('fill_document', 'fills in a document'),
    generate_presentation: only('generate_presentation', 'creates a presentation'),
    redact_pdf: only('redact_pdf', 'redacts a PDF'),
    file_intake: only('file_intake', 'collects incoming files'),
    dataset_query: only('dataset_query', 'looks up data in a dataset'),
    ai_browse: only('ai_browse', 'lets the AI browse the web'),
    copy_document: only('copy_document', 'copies a document'),
    kb_log_query: only('kb_log_query', 'reads entries from a knowledge base log'),
    kb_log_review: only('kb_log_review', 'reviews an entry in a knowledge base log'),
    condition: only('condition', 'decides between paths'),
    loop: only('loop', 'repeats steps for each row'),
    switch: only('switch', 'picks a path'),
    call_action: only('call_action', 'runs another action'),
    transaction: only('transaction', 'saves several rows together'),
    // Not a step kind a sequence holds, but the kind of an action: a nested one reads as a group.
    sequence: only('sequence', 'runs a series of steps'),
};

/** The phrase table entry of a kind, from the base table or the kind's own file. */
export function phraseEntry(kind: string): StepPhrase | null {
    if (Object.hasOwn(BASE_STEP_PHRASES, kind)) return BASE_STEP_PHRASES[kind];
    return Object.hasOwn(EXTENSION_STEP_KINDS, kind) ? EXTENSION_STEP_KINDS[kind].phrase ?? null : null;
}

/** Every wording of every kind: key suffix → English. The lockstep test and the dictionary check read it. */
export function allPhraseTexts(): Record<string, string> {
    const out: Record<string, string> = {};
    const entries = [...Object.values(BASE_STEP_PHRASES), ...Object.values(EXTENSION_STEP_KINDS).map((m) => m.phrase)];
    for (const entry of entries) Object.assign(out, entry?.texts);
    return out;
}

/** The kind's label in lower case when it has no phrase, the raw kind when the label is no more than that. */
function labelFallback(kind: string, ctx: PhraseContext): string {
    const known = Object.hasOwn(STEP_CATALOG, kind) || Object.hasOwn(EXTENSION_STEP_KINDS, kind);
    return known ? stepMeta(kind, ctx.t).label.toLowerCase() : kind;
}

/** What a step does, as a verb phrase in the language of `ctx.t`. */
export function stepPhrase(step: unknown, ctx: PhraseContext): string {
    const kind = step && typeof step === 'object' && typeof (step as ActionStep).kind === 'string' ? (step as ActionStep).kind : '';
    if (!kind) return ctx.t(`${PHRASE_PREFIX}unknown`, 'does something');
    const entry = phraseEntry(kind);
    if (!entry) return labelFallback(kind, ctx);
    const first = Object.keys(entry.texts)[0];
    const [suffix, params] = (entry.pick ? entry.pick(step as ActionStep, ctx) : null) ?? [first];
    // A pick that names a wording the entry does not have is a mistake in that entry; the first wording still reads.
    const en = Object.hasOwn(entry.texts, suffix) ? entry.texts[suffix] : entry.texts[first];
    return ctx.t(`${PHRASE_PREFIX}${Object.hasOwn(entry.texts, suffix) ? suffix : first}`, en, params);
}
