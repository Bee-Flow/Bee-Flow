import { Info, Loader2, Workflow } from 'lucide-react';
import { Suspense, lazy, useState, type ReactNode } from 'react';
import AiDraftPanel from './AiDraftPanel';
import { useTranslation } from '@/hooks/useTranslation';
import DashCard from '@/components/shared/dashboard/DashCard';
import { PRIMARY_ACTION_STYLE } from '@/components/shared/StudioSectionHeader';
import { nOf } from '../../KnowledgeStudio/plural';
import { takeSeed } from '../../studioAi/handoff';
import type { FormDetail, FormDraft } from './useFormDetail';
import { styleAssistFor } from '@/api/formStyleAssist';

// The builder's own form editor — title, intro, questions, button text,
// thank-you message, theme, preview. Lazy: it drags the builder chunk.
const FormBuilderFields = lazy(() => import('@/components/automation/Builder/flow/settings/FormBuilderFields'));

const BTN = 'px-3 py-2 rounded-[10px] text-sm border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 disabled:opacity-50';

interface QuestionsTabProps {
    detail: FormDetail;
    draft: FormDraft | null;
    setDraft: (next: FormDraft | null) => void;
    dirty: boolean;
    save: () => void | Promise<void>;
    discard: () => void;
    saving: boolean;
    saveError: { message?: string } | null;
    onNavigate?: ((path: string) => void) | null;
    readOnly?: boolean;
    conflict?: ReactNode;
}

/**
 * The Questions tab: the trigger's form, editable without the automation
 * builder. Pages after page one stay in the builder (a note says so); the
 * answers table follows every save (the columns note says that).
 */
export default function QuestionsTab({ detail, draft, setDraft, dirty, save, discard, saving, saveError, onNavigate, conflict, readOnly = false }: QuestionsTabProps) {
    const { t } = useTranslation();
    const pages = Array.isArray(detail?.pages) ? detail.pages : [];
    const collecting = !!detail?.answers?.collecting;
    // A brief parked for THIS form by the "New form" dialog or the Studio AI
    // router — read once, on the first render, and gone from storage either
    // way (handoff.takeSeed): a brief for another form never lands here.
    const [seed] = useState(() => (detail?.automationId ? takeSeed(`form:${detail.automationId}`) : null));
    return (
        <div className="space-y-4" data-testid="form-questions">
            {conflict}
            {draft && !readOnly && !conflict && (
                <AiDraftPanel form={draft} onApply={(next: FormDraft) => setDraft(next)} seed={seed} />
            )}
            {pages.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-sm px-3 py-2 rounded-lg bg-[var(--bg-secondary)] text-[var(--text-secondary)]" data-testid="form-pages-note">
                    <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="flex-1 min-w-0">
                        {nOf(t, 'forms.page.pages_note', pages.length, '{count} more page — edit it in the automation', '{count} more pages — edit them in the automation')}
                    </span>
                    <button type="button" onClick={() => onNavigate && onNavigate(`studio/automations/${detail.automationId}`)} className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
                        <Workflow className="w-3 h-3" aria-hidden="true" />{t('forms.studio.open_automation', 'Open the automation')}
                    </button>
                    <div className="basis-full flex flex-wrap gap-2">
                        {pages.map((page, index) => page?.stepId && (
                            <button
                                type="button"
                                key={page.stepId}
                                onClick={() => onNavigate?.(`studio/automations/${detail.automationId}?view=build&step=${encodeURIComponent(page.stepId!)}`)}
                                data-testid="form-open-page"
                                className="inline-flex max-w-full items-center gap-2 rounded-md bg-[var(--bg-card)] border border-[var(--border-default)] px-3 py-1.5 text-[var(--text-primary)] hover:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]"
                            >
                                <span className="text-xs text-[var(--text-secondary)]">{index + 2}</span>
                                <span className="truncate">{page.label || t('forms.page.extra_page', 'Edit page')}</span>
                                <Workflow className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            </button>
                        ))}
                    </div>
                </div>
            )}
            <DashCard testId="form-questions-card">
                {draft ? (
                    <Suspense fallback={<div className="flex items-center gap-2 text-xs py-6 text-[var(--text-tertiary)]"><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />{t('forms.page.loading_editor', 'Loading the editor…')}</div>}>
                        <fieldset disabled={readOnly || !!conflict} className="min-w-0">
                            <FormBuilderFields form={draft} onChange={setDraft} bindingBase="trigger.output" onStyleAssist={styleAssistFor(detail?.automationId)} />
                        </fieldset>
                    </Suspense>
                ) : (
                    <p className="text-xs text-[var(--text-tertiary)]">{t('forms.page.readonly_hint', 'Shared with this account through its answers table — the questions and settings belong to the form’s owner.')}</p>
                )}
            </DashCard>
            {collecting && (
                <p className="text-xs flex items-start gap-2 text-[var(--text-tertiary)]" data-testid="form-columns-note">
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{t('forms.page.columns_note', 'Every question here is a column in the answers table. Renaming a question renames its column; removing one keeps the column, marked “no longer on the form”.')}</span>
                </p>
            )}
            {draft && !conflict && (
                <div className="sticky bottom-0 flex items-center justify-end gap-2 py-3 -mx-1 px-1 [background:var(--bg-primary)]" data-testid="form-savebar">
                    {saveError && <span role="alert" className="mr-auto text-xs text-[var(--error)]">{saveError.message || t('forms.page.save_failed', 'Could not save the form.')}</span>}
                    <button type="button" onClick={discard} disabled={!dirty || saving} className={BTN} style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', outlineColor: 'var(--accent-primary)' }}>
                        {t('forms.page.discard', 'Discard changes')}
                    </button>
                    <button type="button" onClick={() => save()} disabled={!dirty || saving || readOnly} className={`${BTN} font-medium inline-flex items-center gap-1.5`} style={{ ...PRIMARY_ACTION_STYLE, borderColor: 'transparent', outlineColor: 'var(--accent-primary)' }} data-testid="form-save">
                        {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                        {t('forms.page.save', 'Save')}
                    </button>
                </div>
            )}
        </div>
    );
}
