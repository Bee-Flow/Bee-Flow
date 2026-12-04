import useTranslation from '@/hooks/useTranslation';
import AskAiButton from './AskAiButton';
import { describeEffect } from './describeEffect';
import type { AppDefinition } from './appDefinition';
import { slotIds } from './eventSlots';
import useAskAi from './useAskAi';
import type { EffectLookups } from './useEffectLookups';

export interface EventSentenceProps {
    /** "When clicked": what the sentence is about. */
    heading: string;
    /** The slot's action id, or the ids of a slot that runs several. */
    actionIds: unknown;
    definition: AppDefinition;
    lookups: EffectLookups;
    /** The text "Change with AI" drafts; `current` is what happens now, null for a slot with nothing wired. */
    buildPrompt: (current: { sentence: string; actionId: string } | null) => string;
    /** Where the slot sits, handed to the builder with the next message. */
    context?: { nodeId?: string; event?: string };
    disabled?: boolean;
}

const SENTENCE_TONE = {
    empty: 'text-[var(--text-tertiary)]',
    missing: 'text-[var(--text-primary)]',
    single: 'text-[var(--text-primary)]',
    flow: 'text-[var(--text-primary)]',
};

/**
 * One place that does something, in one plain sentence, with the button that asks the AI to change it.
 * The step-by-step editors are for Advanced mode; this is what everyone sees.
 */
export default function EventSentence({ heading, actionIds, definition, lookups, buildPrompt, context, disabled = false }: EventSentenceProps) {
    const { t } = useTranslation();
    const askAi = useAskAi();
    const effect = describeEffect(actionIds, definition, { t, titleFor: lookups.titleFor, tableName: lookups.tableName });
    const firstId = slotIds(actionIds)[0];
    const wired = effect.state !== 'empty' && !!firstId;
    const onClick = () => askAi(buildPrompt(wired ? { sentence: effect.text, actionId: firstId } : null), { ...context, ...(wired ? { actionId: firstId } : {}) });
    return (
        <div className="flex flex-col gap-1.5" data-testid="event-sentence" data-state={effect.state}>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">{heading}</p>
            <p className={`text-sm leading-snug ${SENTENCE_TONE[effect.state]}`}>{effect.text}</p>
            <AskAiButton onClick={onClick} disabled={disabled}>
                {wired ? t('studio_apps_effects.change_with_ai', 'Change with AI') : t('studio_apps_effects.set_with_ai', 'Set up with AI')}
            </AskAiButton>
        </div>
    );
}
