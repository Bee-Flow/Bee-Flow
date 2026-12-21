import { describe, expect, it } from 'vitest';
import { VERBS, describeAppToolCall, appDetailPayload, landedTypeLabel, verbFor, turnLabel } from './appToolCallDisplay';
import { friendlyBuilderError } from './builderPaneModel';
import { dictionaryTranslation } from '@/test/i18n';
import TOOL_SCHEMAS_NAMES from './appToolNames.generated.json';

// Tools the server ships that have no verb yet: their row shows the humanised
// tool name. A verb is a user-facing string, so it needs an i18n key first.
// Remove a name here when it gets its verb (the test below fails until then).
// A registry tool (server builderTools/tools/) carries its own verb: appToolVerbs.generated.json.
const NO_VERB_YET = new Set<string>([]);

describe('describeAppToolCall', () => {
    it('distinguishes confirmed corrections from discarded draft changes and real refusals', () => {
        const step = { name: 'app_code_edit', ok: false };
        expect(describeAppToolCall({ ...step, corrected: true })).toMatchObject({ status: 'corrected', title: 'Corrected before saving', error: null });
        expect(describeAppToolCall({ ...step, discarded: true, errorSaid: true, error: 'Review the draft.' })).toMatchObject({ status: 'discarded', error: 'Review the draft.' });
        expect(describeAppToolCall(step).status).toBe('failed');
    });

    it('shows the reason a proposal was not committed without exposing component details', () => {
        const step = { name: 'app_code_render', ok: false, error: 'function Header()' };
        const failed = describeAppToolCall(step);
        expect(failed.title).toBe('Preview check failed');
        expect(failed.error).not.toContain('Header');
        expect(describeAppToolCall({ ...step, corrected: true }).status).toBe('corrected');
        const reason = 'The proposal did not pass the interaction checks.';
        expect(friendlyBuilderError('validation_failed', reason, null)).toEqual({ message: reason, canRetry: false });
    });

    it('names a batch by count and lists what landed, typed, in order', () => {
        const row = describeAppToolCall({ name: 'app_add_components', ok: true, added: [{ id: 'c1', type: 'page_header', label: 'Facturen' }, { id: 'c2', type: 'stat', label: 'Totaal' }, { id: 'c3', type: 'data_grid', label: null }] });
        expect(row.status).toBe('ok');
        expect(row.title).toBe('Added 3 components');
        expect(row.added.map((a) => a.title)).toEqual(['Facturen', 'Totaal', 'Data grid']);
        expect(row.detail).toBe('Facturen · Totaal · Data grid');
        expect(describeAppToolCall({ name: 'app_add_components', ok: true, added: [{ id: 'c1', type: 'heading' }] }).title).toBe('Added 1 component');
    });

    it('a refusal reads as one plain sentence; the model\'s English error and hint are not shown', () => {
        const row = describeAppToolCall({ name: 'app_add_components', ok: false, error: 'Unknown parentId "sec_x".', hint: 'Use a real id.', summary: 'Unknown parentId "sec_x".' });
        expect(row.status).toBe('failed');
        expect(row.title).toBe('Not applied');
        expect(row.detail).toBe('This step was not carried out. The assistant continues without it.');
        expect(row.error).toBe(row.detail);
        expect(row.hint).toBeNull();
        const nl = dictionaryTranslation({ 'studio_builder_steps.refused': 'Deze stap is niet uitgevoerd. De assistent gaat verder zonder.' }, 'nl').t;
        expect(describeAppToolCall({ name: 'app_add_screen', ok: false, error: 'The person asked for exactly 1 screen', hint: 'Put it on scr_1' }, nl).detail)
            .toBe('Deze stap is niet uitgevoerd. De assistent gaat verder zonder.');
        // A refusal the server wrote for the person, in their language, is shown as it is.
        const said = describeAppToolCall({ name: 'app_add_screen', ok: false, error: 'Geen scherm toegevoegd: je vroeg om één scherm.', errorSaid: true }, nl);
        expect(said.detail).toBe('Geen scherm toegevoegd: je vroeg om één scherm.');
    });

    it('a step that went through says what it did in words, never with an id or the server\'s English summary', () => {
        const nl = dictionaryTranslation({ 'studio_builder_steps.rows': '{n} rijen', 'studio_builder_steps.links': '{n} bedieningselementen', 'studio_builder_steps.no_problems': 'Geen problemen gevonden' }, 'nl').t;
        const seeded = describeAppToolCall({ name: 'app_seed_records', ok: true, arguments: '{"tableId":"tbl_9696d3"}', result: '{"inserted":5,"tableId":"tbl_9696d3"}', summary: 'Inserted 5 row(s) into tbl_9696d3' }, nl);
        expect(seeded.detail).toBe('5 rijen');
        expect(describeAppToolCall({ name: 'app_bind_action', ok: true, result: '{"batch":true,"applied":2}', summary: 'Wired 2 handler(s)' }, nl).detail).toBe('2 bedieningselementen');
        expect(describeAppToolCall({ name: 'app_dry_run', ok: true, result: '{"ok":true}', summary: 'Dry-run clean' }, nl).detail).toBe('Geen problemen gevonden');
        expect(describeAppToolCall({ name: 'app_update_screen', ok: true, arguments: '{"screenId":"scr_5e32g9"}', summary: 'Updated screen scr_5e32g9' }).detail).toBeNull();
        expect(describeAppToolCall({ name: 'app_propose_plan', ok: true, result: '{"presented":true,"planId":"plan_ab816e"}', summary: 'Proposed a build plan (plan_ab816e)' }).detail).toBeNull();
        expect(describeAppToolCall({ name: 'app_mark_phase', ok: true, result: '{"index":1,"label":"Koppelingen"}', summary: 'Phase 1: Koppelingen' }).detail).toBe('Koppelingen');
    });

    it('a turn that only planned is labelled as planned, one that only read the app as looked at', () => {
        expect(turnLabel([{ name: 'app_propose_plan', ok: true }]).en).toBe('Planned');
        expect(turnLabel([{ name: 'app_get_draft', ok: true }, { name: 'app_query_data', ok: true }]).en).toBe('Looked at the app');
        expect(turnLabel([{ name: 'app_set_plan', ok: true }, { name: 'app_add_screen', ok: true }]).en).toBe('Built');
    });

    it('single landings name the thing; other tools use their verb; translation goes through t()', () => {
        expect(describeAppToolCall({ name: 'app_add_screen', ok: true, added: [{ id: 's1', type: 'screen', label: 'Detail' }] }).detail).toBe('Detail');
        expect(describeAppToolCall({ name: 'app_link_datatable', ok: true, added: [{ id: 't1', type: 'table', label: 'Facturen' }], summary: 'Linked "Facturen"' }).title).toBe('Linked a table');
        const t = (key: string) => `⟦${key}⟧`;
        expect(describeAppToolCall({ name: 'app_finalize', ok: true }, t).title).toBe('⟦app_studio.builder.act.finalize⟧');
        expect(describeAppToolCall({ name: 'app_something_new', ok: true }).title).toBe('something new');
        expect(landedTypeLabel('chart', null)).toBe('Chart');
        expect(landedTypeLabel('table', null)).toBe('Table');
        // A component type in the person's language, as the palette names it.
        expect(landedTypeLabel('chart', dictionaryTranslation({ 'studio_editor.components.chart.label': 'Grafiek' }, 'nl').t)).toBe('Grafiek');
    });

    it('every app_* tool the server ships has a verb, bar the listed ones', () => {
        for (const name of TOOL_SCHEMAS_NAMES) {
            if (NO_VERB_YET.has(name)) expect(VERBS[name], `${name} has a verb now: drop it from NO_VERB_YET`).toBeUndefined();
            else expect(verbFor(name), `verb for ${name}`).toBeTruthy();
        }
        for (const name of NO_VERB_YET) expect(TOOL_SCHEMAS_NAMES, `${name} is no longer a server tool`).toContain(name);
    });

    it('a registry tool reads its verb from the generated list; the table wins for a base tool', () => {
        const registry = { app_zz_note: { key: 'zz_fixture.act_note', en: 'Wrote a note' } };
        expect(verbFor('app_zz_note', registry)).toEqual(registry.app_zz_note);
        expect(verbFor('app_zz_note')).toBeNull();
        expect(verbFor('app_set_meta', { app_set_meta: { key: 'x.y', en: 'Other' } })).toBe(VERBS.app_set_meta);
        expect(verbFor('app_zz_bad', { app_zz_bad: { key: 7, en: 'x' } as never })).toBeNull();
        expect(verbFor('constructor', {})).toBeNull();
        expect(describeAppToolCall({ name: 'app_inspect_catalog', ok: true }).title).toBe('Looked up the building blocks');
    });

    it('app_set_meta says what it changed: the name, the description, or how numbers and dates are shown', () => {
        const named = describeAppToolCall({ name: 'app_set_meta', ok: true, arguments: '{"name":"Pipeline"}', summary: 'App is now "Pipeline"' });
        expect(named.title).toBe('Named the app');
        const format = describeAppToolCall({ name: 'app_set_meta', ok: true, arguments: '{"format":{"language":"nl-NL","dateFormat":"yyyy-MM-dd"}}', summary: 'App is now "CRM pipeline"' });
        expect(format.title).toBe('Changed how numbers and dates are shown');
        expect(format.verbLabel).toBe('Changed how numbers and dates are shown');
        expect(format.detail).toBe('nl-NL · yyyy-MM-dd');
        // The app's own name repeated next to a format is no renaming.
        const both = describeAppToolCall({ name: 'app_set_meta', ok: true, arguments: '{"name":"CRM pipeline","format":{"language":"nl-NL"}}', summary: 'App is now "CRM pipeline"' });
        expect(both.title).toBe('Changed how numbers and dates are shown');
        const details = describeAppToolCall({ name: 'app_set_meta', ok: true, arguments: { description: 'Tracks deals.' } });
        expect(details.title).toBe('Changed the app\'s description or icon');
        expect(details.detail).toBe('Tracks deals.');
    });

    it('appDetailPayload parses the bounded JSON strings the server sends', () => {
        expect(appDetailPayload({ arguments: '{"a":1}', result: '{"ok":true}' })).toEqual({ args: { a: 1 }, result: { ok: true } });
        expect(appDetailPayload({ arguments: 'not json', result: undefined })).toEqual({ args: 'not json', result: undefined });
    });
});
