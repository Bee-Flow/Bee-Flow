/**
 * The words of a test's checks, shared by the form that writes them (./SpecForm.tsx) and the lines
 * that say how a run failed one (./testsModel.ts outcomeLines): what a path reads and what an
 * operator asks, in the words a person knows. Pure.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import { stepNumberOf } from './specForm';

const OP_WORDS: Readonly<Record<string, string>> = Object.freeze({
    is: 'is', isNot: 'is not', eq: 'equals', neq: 'does not equal', contains: 'contains', notContains: 'does not contain',
    startsWith: 'starts with', endsWith: 'ends with', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most',
    isEmpty: 'is empty', isNotEmpty: 'is not empty',
});

/** What an operator asks ("equals", "is at least"), in the person's language. */
export function opWord(t: TranslateFn, op: string): string {
    return t(`studio_tests.op_${op}`, OP_WORDS[op] ?? op);
}

/** What a path reads, by the words a person knows: the run's own outcome, what it would do, each step's answer. */
/** The paths of a component test (server appTests/kinds/component.mts): what it showed, called, and its props. */
function componentPathLabel(t: TranslateFn, path: string): string | null {
    if (path === 'text') return t('studio_tests.path_component_text', 'The text it shows');
    if (path === 'calls') return t('studio_tests.path_component_calls', 'What it asked for');
    if (path === 'errors') return t('studio_tests.path_component_errors', 'Errors while drawing');
    if (path.startsWith('values.')) return t('studio_tests.path_component_prop', 'The value of {prop}', { prop: path.slice(7) });
    return null;
}

/** The paths of a data test (server appTests/kinds/{load,recipe,measure}.mts): the counts, the rows and the sums of a run. */
function dataPathLabel(t: TranslateFn, path: string): string | null {
    const row = /^(?:table\.rows|table\.rejects|answer\.rows)\[(\d+)\]$/.exec(path);
    if (row) return t('studio_tests.path_data_row', 'Row {n} of the expected rows', { n: Number(row[1]) + 1 });
    if (path === 'load.status') return t('studio_tests.path_load_status', 'The load');
    if (path === 'load.inserted') return t('studio_tests.path_load_inserted', 'Rows written');
    if (path === 'load.rejected') return t('studio_tests.path_load_rejected', 'Rows turned away');
    if (path === 'table.rows.count' || path === 'answer.rows.count' || path === 'table.count') return t('studio_tests.path_data_count', 'Rows in the result');
    if (path === 'table.rejects.count') return t('studio_tests.path_rejects_count', 'Rows turned away');
    if (path === 'table.guard') return t('studio_tests.path_data_guard', 'A step that repeats rows');
    if (path.startsWith('table.totals')) return t('studio_tests.path_data_total', 'A sum');
    if (path.startsWith('answer.hidden.')) return t('studio_tests.path_measure_hidden', 'Measure {name} hidden', { name: path.slice(14) });
    return null;
}

function knownPath(t: TranslateFn, path: string): string | null {
    switch (path) {
        case 'ok': return t('studio_tests.path_ok', 'The run ends without an error');
        case 'stopped': return t('studio_tests.path_stopped', 'The run was stopped');
        case 'result': return t('studio_tests.path_result', 'The result');
        case 'sent.count': return t('studio_tests.path_sent', 'Mail it would send (count)');
        case 'wouldWrite.count': return t('studio_tests.path_write', 'Rows it would write (count)');
        case 'effects.count': return t('studio_tests.path_effects', 'Other effects (count)');
        case 'fired': return t('studio_tests.path_fired', 'Times this trigger fires');
        case 'firedAll.count': return t('studio_tests.path_fired_all', 'Total triggers fired');
        case 'dom.text': return t('studio_tests.path_dom_text', 'The text of the page');
        case 'screen.shown': return t('studio_tests.path_screen_shown', 'The screen is shown to this person');
        default: return null;
    }
}

export function pathLabel(t: TranslateFn, path: string): string {
    const known = knownPath(t, path);
    if (known) return known;
    const probe = /^probes\[(\d+)\]$/.exec(path);
    if (probe) return t('studio_tests.path_probe', 'Read check {n}', { n: Number(probe[1]) + 1 });
    if (path.startsWith('dom.node.')) return t('studio_tests.path_dom_node', 'A part of the screen');
    if (path.startsWith('vars.')) return t('studio_tests.path_var', 'The variable {name}', { name: path.slice(5) });
    const component = componentPathLabel(t, path) ?? dataPathLabel(t, path);
    if (component) return component;
    const n = stepNumberOf(path.replace(/\.result$/, ''));
    return n ? t('studio_tests.path_step', 'The answer of step {n}', { n }) : path;
}
