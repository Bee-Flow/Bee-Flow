import { AppWindow } from 'lucide-react';
import { nOf } from '../KnowledgeStudio/plural';
import type { AttentionAppGroup } from './attentionGroups';
import type { TranslateParams } from '@/hooks/useTranslation';

type TFn = (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;

const REASON_FALLBACK: Record<string, string> = {
    action: 'A button or automatic step is incomplete or set up wrong.',
    binding: 'A data link points to a table or source that is missing or set up wrong.',
    data_not_moved: 'The data of this app has not been moved to the new database yet.',
    formula: 'A formula contains a mistake.',
    look: 'A screen, a component or a style setting needs a closer look.',
    other: 'Something in this app needs a closer look.',
    variable: 'A variable is set up wrong or is not used.',
};

// Whole class names, so Tailwind can see them.
const TONE_CLASS: Record<string, string> = {
    error: 'bg-[color-mix(in_srgb,var(--error)_5%,transparent)] border-[color-mix(in_srgb,var(--error)_20%,transparent)]',
    warning: 'bg-[color-mix(in_srgb,var(--warning)_5%,transparent)] border-[color-mix(in_srgb,var(--warning)_20%,transparent)]',
};
const NEUTRAL_TONE = 'bg-[color-mix(in_srgb,var(--text-tertiary)_5%,transparent)] border-[color-mix(in_srgb,var(--text-tertiary)_20%,transparent)]';

/**
 * One app on the "Needs attention" list: its name, how many things there are
 * to check, one plain sentence per kind of problem (never a validator code or
 * an id) and a way into that app's editor.
 */
export default function AttentionAppCard({ group, t, onOpen }: { group: AttentionAppGroup; t: TFn; onOpen: (() => void) | null }) {
    const name = group.name || t('studio_attention.unnamed_app', 'An app without a name');
    return (
        <div
            data-testid={`studio-attention-app-${group.appId}`}
            data-severity={group.severity}
            className={`rounded border px-2.5 py-1.5 ${TONE_CLASS[group.severity] || NEUTRAL_TONE}`}
        >
            <div className="flex items-center gap-1.5">
                <AppWindow className="w-3.5 h-3.5 flex-shrink-0 text-[var(--kind-app)]" strokeWidth={1.75} aria-hidden="true" />
                <span className="font-semibold text-[var(--text-primary)] truncate">{name}</span>
                <span className="text-[11.5px] text-[var(--text-tertiary)]" data-testid="studio-attention-app-count">
                    {nOf(t, 'studio_attention.app_count', group.count, '{count} thing to check', '{count} things to check')}
                </span>
                {onOpen && (
                    <button
                        type="button"
                        onClick={onOpen}
                        aria-label={t('studio_attention.open_app', 'Open {name}', { name })}
                        data-testid="studio-attention-app-open"
                        className="ml-auto flex-shrink-0 rounded px-2 py-0.5 text-[11.5px] font-medium text-[var(--text-primary)] border border-[var(--border-default)] hover:bg-[var(--ui-bg-hover)]"
                    >
                        {t('studio_attention.open', 'Open')}
                    </button>
                )}
            </div>
            <ul className="mt-1 space-y-0.5 text-[11.5px] text-[var(--text-secondary)] list-disc pl-5">
                {group.reasons.map((reason) => (
                    <li key={reason}>{t(`studio_attention.reason_${reason}`, REASON_FALLBACK[reason])}</li>
                ))}
            </ul>
        </div>
    );
}
