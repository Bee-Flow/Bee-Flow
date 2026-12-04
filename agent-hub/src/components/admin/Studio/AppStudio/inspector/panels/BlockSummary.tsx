import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useEditorChrome } from '../../editor/EditorChromeContext';
import { blockEntries } from '../../runtime/components/customBlock/blockHost';
import AskAiButton from '../AskAiButton';
import type { AppDefinition, AppNode } from '../appDefinition';
import { buildChangePrompt } from '../describeEffect';
import EventSentence from '../EventSentence';
import { nodeLabel } from '../nodeLabel';
import useAskAi from '../useAskAi';
import useEffectLookups from '../useEffectLookups';
import type { EffectLookups } from '../useEffectLookups';

const NS = 'studio_apps_effects';
const TABLE_KINDS = new Set(['records', 'record', 'aggregate']);

/** One input of a design, in the words of someone who never reads a binding: where its data comes from. */
export function inputSummary(binding: unknown, lookups: EffectLookups, t: TranslateFn): string {
    const b = binding && typeof binding === 'object' ? binding as { kind?: unknown; tableId?: unknown; expr?: unknown } : {};
    if (typeof b.kind === 'string' && TABLE_KINDS.has(b.kind)) {
        const table = typeof b.tableId === 'string' ? lookups.tableName(b.tableId) : null;
        return table
            ? t(`${NS}.block_input_table`, 'Data from {table}', { table })
            : t(`${NS}.block_input_table_unknown`, 'Data from a table');
    }
    if (b.kind === 'static') return t(`${NS}.block_input_fixed`, 'A fixed value');
    if (b.kind === 'formula' && typeof b.expr === 'string' && /\bcurrentUser\b/.test(b.expr)) {
        return t(`${NS}.block_input_user`, 'The signed-in user');
    }
    if (b.kind === 'formula') return t(`${NS}.block_input_calc`, 'A calculated value');
    return t(`${NS}.block_input_other`, 'Other data');
}

interface BlockSummaryProps {
    node: AppNode;
    definition: AppDefinition;
    block: { inputs?: unknown; events?: unknown };
    /** A design that does not work yet: its error, kept in plain words even without Advanced mode. */
    problem?: string;
    /** What is drawn after the plain summary, for the panel's own status line. */
    status?: ReactNode;
    disabled?: boolean;
}

/**
 * What a custom design is, without its code: that the AI draws it, what data it shows, and what its
 * events do, each as a sentence with "Change with AI". The code itself sits under the panel's
 * Advanced disclosure.
 */
export default function BlockSummary({ node, definition, block, problem = '', status = null, disabled = false }: BlockSummaryProps) {
    const { t } = useTranslation();
    const askAi = useAskAi();
    const lookups = useEffectLookups(definition, useEditorChrome()?.appId ?? null);
    const inputs = blockEntries(block.inputs);
    const events = blockEntries(block.events);
    const label = nodeLabel(node);
    const type = t(`${NS}.block_type`, 'custom design');
    const changeText = t(`${NS}.block_prompt`, 'Change this custom design (id {nodeId}). I want it to ', { nodeId: node.id });
    const fixText = t(`${NS}.block_fix_prompt`, 'Fix this custom design (id {nodeId}); it does not work yet: {error}', { nodeId: node.id, error: problem });
    return (
        <div className="flex flex-col gap-3" data-testid="block-summary">
            <p className="text-sm text-[var(--text-primary)]">{t(`${NS}.block_title`, 'Custom design, drawn by the AI')}</p>
            {status}
            {problem ? (
                <div className="flex flex-col gap-1.5" role="alert">
                    <p className="text-xs text-[var(--error-ink)]">{t(`${NS}.block_error`, 'This design does not work yet, so it cannot be shown. The problem: {error}', { error: problem.split('\n')[0].slice(0, 160) })}</p>
                    <AskAiButton onClick={() => askAi(fixText)} disabled={disabled}>{t(`${NS}.fix_with_ai`, 'Fix with AI')}</AskAiButton>
                </div>
            ) : null}
            {inputs.length ? (
                <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">{t(`${NS}.block_inputs`, 'Shows')}</span>
                    <ul className="flex flex-col gap-0.5 text-xs text-[var(--text-primary)]">
                        {inputs.map(([name, binding]) => (
                            <li key={name}>{t(`${NS}.block_input_line`, '{name}: {summary}', { name, summary: inputSummary(binding, lookups, t) })}</li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {events.map(([name, actionId]) => (
                <EventSentence
                    key={name}
                    heading={t(`${NS}.block_event`, 'When “{event}” happens', { event: name })}
                    actionIds={actionId}
                    definition={definition}
                    lookups={lookups}
                    disabled={disabled}
                    buildPrompt={(current) => buildChangePrompt(
                        t,
                        { type, label, nodeId: node.id, event: name, eventPhrase: t(`${NS}.block_event_phrase`, 'when “{event}” happens', { event: name }) },
                        current,
                    )}
                />
            ))}
            <AskAiButton onClick={() => askAi(changeText)} disabled={disabled}>{t(`${NS}.change_with_ai`, 'Change with AI')}</AskAiButton>
        </div>
    );
}
