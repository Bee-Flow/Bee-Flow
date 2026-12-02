import React, { useState } from 'react';
import { ArrowUp, MessageCircle, Calendar, Tag } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useAvailableProviders } from '@/hooks/useAvailableProviders';
import ModelTierSelector from '../../licensing/ModelTierSelector';
import beeFlowIcon from '@/assets/BeeFlow-logo-Icon-2026.svg';
import BuilderSplit from './BuilderSplit';
import type { EditorAgent } from './builderSplit/editorTypes';
import type { ModelTierMap } from '@/hooks/useModelTierSelection';
import { useConfigTiersForUser } from '@/api/queries/configModels';
import { isImeEnter } from '@/components/projects/workspace/chat/ime';
import { apiFetch } from '@/api/typedRequest';

// Landing-only wizard. The legacy "review/plan card" stage has been removed:
// the landing flow now creates a placeholder agent and hands the first prompt
// straight to BuilderSplit as `initialRefinement`. The old submitPrompt,
// refine, commitAndBuild, submitFollowUp helpers plus the review JSX they
// powered were unreachable code; deleted in this pass to keep the wizard
// surface honest about the flow it actually runs.
interface AgentWizardProps {
    user?: unknown;
    onClose: (() => void) | null | undefined;
    onPublished: (agent: { id?: string | null; } | null | undefined) => Promise<void>;
    onSwitchToManual: () => void;
}

const EMPTY_TIERS: ModelTierMap = {};

export default function AgentWizard({ user, onClose, onPublished, onSwitchToManual }: AgentWizardProps) {
    const { t, locale } = useTranslation();
    // The templates promise no app this person lacks: no chat app or tracker by name, and the day planner, which
    // reads a calendar and mail, only for someone who works in a suite that has them.
    const hasCalendar = useAvailableProviders().inUse.some((p) => p === 'microsoft' || p === 'google' || p === 'nextcloud');
    const examples = [
        { icon: <MessageCircle size={16} />, title: t('agent_wizard.example_qna_title'), sub: t('agent_wizard.example_docs_sub', 'Answer questions using your documentation') },
        ...(hasCalendar ? [{ icon: <Calendar size={16} />, title: t('agent_wizard.example_planner_title'), sub: t('agent_wizard.example_planner_mail_sub', 'Plan my day from my calendar and my mail') }] : []),
        { icon: <Tag size={16} />, title: t('agent_wizard.example_bug_title'), sub: t('agent_wizard.example_bug_list_sub', 'Score incoming bugs, set priorities and list what to fix first') },
    ];
    const [stage, setStage] = useState('landing'); // landing | builder
    const [prompt, setPrompt] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [agent, setAgent] = useState<EditorAgent | null>(null);
    const [tier, setTier] = useState('fast');
    // The first prompt is handed to BuilderSplit which fires its own
    // /wizard/refine on mount — keeps the conversation in one place.
    const [pendingRefinement, setPendingRefinement] = useState<string | null>(null);

    const tiersQuery = useConfigTiersForUser();
    const tiers = tiersQuery.data ?? EMPTY_TIERS;

    const submitPromptInstant = async (text: string) => {
        const trimmed = (text || '').toString().trim();
        if (!trimmed || busy) return;
        setBusy(true);
        setError(null);
        try {
            const res = await apiFetch('POST /agents', {
                body: {
                    name: t('agent_studio.untitled', 'Untitled'),
                    description: '',
                    systemPrompt: '',
                    config: {
                        avatar: '🤖',
                        enabledIntegrations: [],
                        knowledge_base_ids: [],
                        attachedSkillIds: [],
                        memoryEnabled: false,
                    },
                },
            });
            if (!res.ok) throw new Error(await res.text());
            const newAgent = await res.json();
            setAgent(newAgent);
            setPendingRefinement(trimmed);
            setStage('builder');
        } catch (err) {
            setError((err as Error).message);
        } finally {
            setBusy(false);
        }
    };

    if (stage === 'builder' && agent) {
        return (
            <BuilderSplit
                agent={agent}
                plan={null}
                history={[]}
                tier={tier}
                locale={locale}
                initialRefinement={pendingRefinement}
                onBack={() => { setStage('landing'); setAgent(null); setPendingRefinement(null); }}
                onPublished={(updated) => {
                    if (onPublished) onPublished(updated);
                    else if (onClose) onClose();
                }}
            />
        );
    }

    return (
        <div className="flex flex-col h-full bg-[var(--bg-primary)]">
            <div className="flex-1 flex flex-col items-center justify-center px-6">
                <img src={beeFlowIcon} alt={t('agent_wizard.agent_wizard_bee_flow', 'Bee Flow')} className="w-14 h-14 mb-3" />
                <h1 className="text-2xl font-semibold text-[var(--text-primary)] mb-6">{t('agent_wizard.title')}</h1>
                <div className="w-full max-w-xl rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] overflow-hidden">
                    <div className="p-4">
                        <PromptInput
                            value={prompt}
                            onChange={setPrompt}
                            onSubmit={() => submitPromptInstant(prompt)}
                            busy={busy}
                            tiers={tiers}
                            tier={tier}
                            onTierChange={setTier}
                            placeholder={t('agent_wizard.placeholder_docs', 'Build an agent that answers questions based on the documentation I provide.')}
                            noBorder
                        />
                    </div>
                </div>
                <div className="w-full max-w-xl mt-6">
                    <div className="text-[13px] font-medium text-[var(--text-secondary)] mb-2">{t('agent_wizard.or_template', 'Or start from a template')}</div>
                    <div className="flex flex-col gap-2">
                        {examples.map((ex) => (
                            <button
                                key={ex.title}
                                onClick={() => submitPromptInstant(`${ex.title}: ${ex.sub}`)}
                                className="flex items-center gap-3 w-full text-left px-3 py-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card,#fff)] hover:bg-[var(--bg-secondary)] transition shadow-sm"
                            >
                                <span className="shrink-0 text-[var(--text-tertiary)]">{ex.icon}</span>
                                <span className="shrink-0 whitespace-nowrap text-sm text-[var(--text-primary)] font-medium">{ex.title}</span>
                                <span className="min-w-0 text-sm text-[var(--text-tertiary)] truncate" title={ex.sub}>{ex.sub}</span>
                            </button>
                        ))}
                    </div>
                </div>
                {error && <div className="mt-4 text-sm text-red-500 max-w-xl">{error}</div>}
            </div>
        </div>
    );
}

interface PromptInputProps {
    value: string;
    onChange: React.Dispatch<React.SetStateAction<string>>;
    onSubmit: () => Promise<void>;
    busy: boolean;
    placeholder: string;
    tiers: {};
    tier: string;
    onTierChange: React.Dispatch<React.SetStateAction<string>>;
    noBorder: boolean;
}

function PromptInput({ value, onChange, onSubmit, busy, placeholder, tiers, tier, onTierChange, noBorder }: PromptInputProps) {
    return (
        <div className={`w-full max-w-xl px-1 py-1 ${noBorder ? '' : 'rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] px-4 py-3'}`}>
            <textarea
                data-tour="agent-wizard-prompt"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !isImeEnter(e)) { e.preventDefault(); onSubmit(); } }}
                rows={2}
                placeholder={placeholder}
                className="w-full bg-transparent outline-none text-sm text-[var(--text-primary)] placeholder-[var(--text-tertiary)] resize-none"
                disabled={busy}
            />
            <div className="flex items-center justify-end mt-1 gap-2">
                {onTierChange && (
                    <ModelTierSelector tiers={tiers || {}} value={tier} onChange={onTierChange} dropDirection="up" variant="input" />
                )}
                <button
                    onClick={onSubmit}
                    disabled={busy || !value.trim()}
                    className="w-9 h-9 rounded-full bg-[var(--text-primary)] text-[var(--text-on-ink)] flex items-center justify-center disabled:opacity-30"
                >
                    <ArrowUp size={16} />
                </button>
            </div>
        </div>
    );
}
