import { AlertTriangle, Combine } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { deepEqual } from '@/utils/deepEqual';
import { PRIMARY_ACTION_STYLE } from '@/components/shared/StudioSectionHeader';
import type { compareQuestions } from './formDraftState';

type Changes = NonNullable<ReturnType<typeof compareQuestions>>;
interface Props {
    changes: Changes;
    resolve: (keep: boolean) => void;
}

const ACTION = 'px-3 py-2 text-sm font-medium rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]';

// Show only the settings that actually compete. In a long form two identical
// lists of question labels can conceal e.g. a required flag or a choice.
function Differences({ value, other }: { value: unknown; other: unknown }) {
    const { t } = useTranslation();
    if (value == null || value === '') return <em>{t('forms.conflict.empty', 'Not set')}</em>;
    if (typeof value === 'boolean') return value ? t('forms.conflict.yes', 'Yes') : t('forms.conflict.no', 'No');
    if (typeof value !== 'object') return <span className="whitespace-pre-wrap">{String(value)}</span>;
    const entries = Object.entries(value);
    if (!entries.length) return <em>{t('forms.conflict.empty', 'Not set')}</em>;
    const previous = other && typeof other === 'object' ? other as Record<string, unknown> : {};
    const list = Array.isArray(value);
    const keys = Array.from(new Set([...Object.keys(value), ...Object.keys(previous)]));
    return (
        <ul className="space-y-1">
            {keys.map(key => {
                const item = (value as Record<string, unknown>)[key];
                if (deepEqual(item, previous[key])) return null;
                const name = list ? `${Number(key) + 1}. ${labelOf(item ?? previous[key])}` : key;
                return (
                    <li key={key}>
                        <span className="font-medium">{name}</span>
                        <div className="pl-3"><Differences value={item} other={previous[key]} /></div>
                    </li>
                );
            })}
        </ul>
    );
}

function labelOf(item: unknown) {
    if (!item || typeof item !== 'object') return '';
    const field = item as Record<string, unknown>;
    return String(field.label ?? field.name ?? '');
}

function Preview({ label, changes, saved }: { label: string; changes: Changes; saved?: boolean }) {
    const { t } = useTranslation();
    const form = saved ? changes.latest : changes.local;
    const other = saved ? changes.local : changes.latest;
    const headings: Record<string, string> = {
        fields: t('forms.page.tab_questions', 'Questions'),
        title: t('forms.conflict.title', 'Form title'),
        description: t('forms.conflict.description', 'Introduction'),
        submitLabel: t('automations.form_builder_fields.button_text', 'Button text'),
        successMessage: t('automations.form_builder_fields.thank_you_message', 'Thank-you message'),
        style: t('forms.conflict.style', 'Appearance'),
        theme: t('forms.conflict.theme', 'Theme'),
        collect: t('forms.settings.collect_title', 'Collect answers in a table'),
    };
    return (
        <div className="min-w-0 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] p-3">
            <h4 className="font-semibold">{label}</h4>
            <dl className="space-y-3 mt-2">
                {changes.conflicts.map(key => (
                    <div key={key} className="[overflow-wrap:anywhere]">
                        <dt className="text-xs text-[var(--text-secondary)]">{Object.hasOwn(headings, key) ? headings[key] : key}</dt>
                        <dd className="mt-1"><Differences value={form[key]} other={other[key]} /></dd>
                    </div>
                ))}
            </dl>
        </div>
    );
}

// A decision changes the local draft only. Saving always remains explicit.
export default function QuestionConflict({ changes, resolve }: Props) {
    const { t } = useTranslation();
    const section = useRef<HTMLElement>(null);
    useEffect(() => {
        section.current?.focus({ preventScroll: true });
        section.current?.scrollIntoView?.({ block: 'start' });
    }, []);
    const overlap = changes.conflicts.length > 0;
    const Icon = overlap ? AlertTriangle : Combine;
    return (
        <section ref={section} tabIndex={-1} aria-labelledby="questions-conflict-heading" data-testid="question-conflict" className="scroll-mt-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4 text-sm text-[var(--text-primary)] space-y-3 outline-offset-2 outline-[var(--accent-primary)]">
            <div role="alert">
                <h3 id="questions-conflict-heading" className="flex items-center gap-2 font-semibold">
                    <Icon aria-hidden="true" className="w-4 h-4 text-[var(--warning-ink)]" />
                    {t('forms.conflict.heading', 'This form changed elsewhere')}
                </h3>
                <p className="mt-1 leading-5 text-[var(--text-secondary)]">
                    {overlap
                        ? t('forms.conflict.choose', 'Compare the overlapping edits below. Keeping your changes also keeps the latest workflow steps and other edits. Review the result before saving.')
                        : t('forms.conflict.merge', 'Your changes can be combined with the latest workflow. Review the result before saving.')}
                </p>
                {changes.conflicts.includes('fields') && (
                    <p className="mt-1 text-[var(--text-secondary)]">{t('forms.conflict.list', 'Keeping your changes uses the entire question list from this tab, including its order.')}</p>
                )}
            </div>
            {overlap && (
                <div className="grid sm:grid-cols-2 gap-3 max-h-60 overflow-y-auto">
                    <Preview label={t('forms.conflict.saved', 'Saved version')} changes={changes} saved />
                    <Preview label={t('forms.conflict.mine', 'In this tab')} changes={changes} />
                </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={ACTION} style={PRIMARY_ACTION_STYLE} onClick={() => resolve(true)}>
                    {overlap ? t('forms.conflict.keep', 'Keep my changes') : t('forms.conflict.combine', 'Combine changes')}
                </button>
                <button type="button" className={`${ACTION} border border-[var(--border-default)] bg-[var(--bg-card)] hover:bg-[var(--bg-tertiary)]`} onClick={() => resolve(false)}>
                    {t('forms.conflict.discard', 'Discard my changes and reload')}
                </button>
            </div>
        </section>
    );
}
