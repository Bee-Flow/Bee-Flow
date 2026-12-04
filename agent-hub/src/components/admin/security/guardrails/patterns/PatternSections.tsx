import { AlertTriangle, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useConfigChatModels } from '@/api/queries/configModels';
import type { PatternLibraryProps } from './patternTypes';
import { STARTER_SETS } from './starterSets';
import { useTranslation } from '@/hooks/useTranslation';
import { TIER_META, configuredTierKeys } from '@/components/licensing/tierMeta';
import { generateRegexWithAi } from '../api/guardrailsApi';
import { errorMessage } from '@/utils/caughtError';
import { ALERT_WARNING } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';

/** A section of the library page: a bordered card. */
const SECTION = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4';
/** Its heading: 16 px semibold. */
const SECTION_HEADING = 'm-0 mb-1 flex items-center gap-2 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]';

type StarterSet = (typeof STARTER_SETS)[number];

/**
 * Starter sets. The two empty columns below were the whole reason this page
 * read as unfinished: an authoring surface with nothing to author from.
 */
export function StarterSets({ onApply }: { onApply: (set: StarterSet) => void }) {
    const { t } = useTranslation();
    return (
        <section className={SECTION} aria-labelledby="gr-starter-heading">
            <h3 id="gr-starter-heading" className={SECTION_HEADING}>
                {t('admin.gr_starter_title', 'Start from a template')}
            </h3>
            <p className={cx('m-0 mb-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('admin.gr_starter_desc', 'Ready-made collections per country and theme. They are added to your library for review — nothing is applied to an organisation until you bind the collection.')}
            </p>
            <div className="flex flex-wrap gap-2">
                {STARTER_SETS.map(set => (
                    <Button key={set.id} variant="secondary" size="sm" icon={Plus} onClick={() => onApply(set)} title={set.description}>
                        {set.name}
                    </Button>
                ))}
            </div>
            {/* Worth saying plainly: this layer is not the PII detector.
                It is flat redaction that keeps working when the guard
                service is down — the state that produces "Privacy
                protection is temporarily unavailable". */}
            <p className={cx('m-0 mt-3 text-[var(--ui-text-subtle)]', TEXT_SM)}>
                {t('admin.gr_starter_note', 'These patterns are matched in the app itself, so they keep working when the PII Guard service is unavailable. They have no checksums — the guard handles that.')}
            </p>
        </section>
    );
}

/**
 * The tiers the server has configured, and the one picked for generation.
 *
 * The picker used to hard-code `fast|think|write|deep_thinking`, but the real
 * keys are `fast|standard|swarm|thinking|writer|pro`. Three of the four
 * matched nothing, so `tiers[key] || {}` silently fell back to the global
 * default model — including for `think`, which was the DEFAULT selection.
 * Sourcing the list from the server's own configured tiers makes that class
 * of drift impossible rather than fixing it once.
 */
const NO_TIERS: Record<string, unknown> = {};

function useGenerationTiers() {
    // A failed read leaves the picker empty; generation still works on the server default.
    const data = useConfigChatModels().data as { tiers?: Record<string, unknown> } | Record<string, unknown> | undefined;
    const tiers = (data as { tiers?: Record<string, unknown> } | undefined)?.tiers || data || NO_TIERS;
    const tierKeys: string[] = configuredTierKeys(tiers).filter((k: string) => k !== 'auto');
    const [picked, setAiModelTier] = useState('');
    // Until one is picked (or when the picked one is gone), the first configured tier.
    const aiModelTier = picked && tierKeys.includes(picked) ? picked : (tierKeys[0] || '');
    return { tierKeys, aiModelTier, setAiModelTier };
}

interface AiGenerateProps extends Pick<PatternLibraryProps, 'setRules' | 'setCollections'> {
    onSaved?: () => void;
}

/** Describe what to detect; the AI writes (and saves) the whole library. */
export function AiGenerate({ setRules, setCollections, onSaved }: AiGenerateProps) {
    const { t } = useTranslation();
    const [aiPrompt, setAiPrompt] = useState('');
    const [aiGenerating, setAiGenerating] = useState(false);
    const [aiMessage, setAiMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
    const { tierKeys, aiModelTier, setAiModelTier } = useGenerationTiers();

    const handleGenerateWithAI = async () => {
        if (!aiPrompt.trim() || aiGenerating) return;
        setAiGenerating(true);
        setAiMessage(null);
        try {
            const data = await generateRegexWithAi({ prompt: aiPrompt.trim(), modelTier: aiModelTier });
            if (data?.success) {
                setRules(data.regexGuardrails?.rules || []);
                setCollections(data.regexGuardrails?.collections || []);
                setAiMessage({ type: 'success', text: data.message || 'Rules generated successfully!' });
                setAiPrompt('');
                onSaved?.();
            } else {
                setAiMessage({ type: 'error', text: data?.error || 'Failed to generate rules' });
            }
        } catch (e) {
            setAiMessage({ type: 'error', text: 'Error communicating with AI: ' + errorMessage(e) });
        } finally {
            setAiGenerating(false);
        }
    };

    return (
        <section className={SECTION}>
            <h3 className={SECTION_HEADING}>
                <Sparkles className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                {t('admin.gr_ai_title', 'Generate with AI')}
            </h3>
            <p className={cx('m-0 mb-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('admin.gr_ai_desc', 'Describe what you want to detect and the AI will create rules and collections for you.')}
            </p>
            <div className="flex flex-wrap gap-2">
                <TextField
                    value={aiPrompt}
                    onChange={e => setAiPrompt(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleGenerateWithAI()}
                    placeholder={t('admin.gr_ai_placeholder', 'e.g. Dutch IBAN and passport numbers, EU credit cards…')}
                    aria-label={t('admin.gr_ai_placeholder', 'e.g. Dutch IBAN and passport numbers, EU credit cards…')}
                    disabled={aiGenerating}
                    className="min-w-[240px] flex-1"
                />
                <label className="sr-only" htmlFor="gr-ai-tier">{t('admin.gr_ai_tier', 'Model tier')}</label>
                <Select
                    id="gr-ai-tier"
                    value={aiModelTier}
                    onChange={e => setAiModelTier(e.target.value)}
                    disabled={aiGenerating || tierKeys.length === 0}
                >
                    {tierKeys.map(key => (
                        <option key={key} value={key}>{(TIER_META as Record<string, { label?: string } | undefined>)[key]?.label || key}</option>
                    ))}
                </Select>
                {/* Secondary: the page's one primary action is "Save all". */}
                <Button variant="secondary" icon={Sparkles} onClick={handleGenerateWithAI} disabled={aiGenerating || !aiPrompt.trim()}>
                    {aiGenerating ? t('admin.gr_ai_generating', 'Generating…') : t('admin.gr_ai_generate', 'Generate')}
                </Button>
            </div>
            {aiMessage && (
                <p className={cx('m-0 mt-2', TEXT_SM, aiMessage.type === 'success' ? 'text-[var(--ui-success)]' : 'text-[var(--ui-danger)]')} role="status">
                    {aiMessage.text}
                </p>
            )}
            {/* The endpoint persists inside its tool loop and returns the WHOLE
                library, which replaces anything unsaved here. Say so until the
                review-then-adopt flow lands in phase 2. */}
            <p className={cx(ALERT_WARNING, 'm-0 mt-3')}>
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{t('admin.gr_ai_replaces_warning', 'Generating saves immediately and replaces the full rule library — any unsaved edits above are lost.')}</span>
            </p>
        </section>
    );
}
