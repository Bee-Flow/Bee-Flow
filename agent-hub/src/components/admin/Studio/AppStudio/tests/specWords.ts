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
export function pathLabel(t: TranslateFn, path: string): string {
    switch (path) {
        case 'ok': return t('studio_tests.path_ok', 'The run ends without an error');
        case 'stopped': return t('studio_tests.path_stopped', 'The run was stopped');
        case 'result': return t('studio_tests.path_result', 'The result');
        case 'sent.count': return t('studio_tests.path_sent', 'Mail it would send (count)');
        case 'wouldWrite.count': return t('studio_tests.path_write', 'Rows it would write (count)');
        case 'effects.count': return t('studio_tests.path_effects', 'Other effects (count)');
        default: break;
    }
    if (path.startsWith('vars.')) return t('studio_tests.path_var', 'The variable {name}', { name: path.slice(5) });
    const n = stepNumberOf(path.replace(/\.result$/, ''));
    return n ? t('studio_tests.path_step', 'The answer of step {n}', { n }) : path;
}
