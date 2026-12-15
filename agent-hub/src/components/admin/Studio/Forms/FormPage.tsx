import { BarChart3, ClipboardList, ExternalLink, Link2, ListChecks, Loader2, Settings2, Share2, Workflow } from 'lucide-react';
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import useEditorNavigationGuard from '@/hooks/useEditorNavigationGuard';
import AnswersDashboard from './answers/AnswersDashboard';
import PendingChanges from './form/PendingChanges';
import QuestionsTab from './form/QuestionsTab';
import QuestionConflict from './form/QuestionConflict';
import SettingsTab from './form/SettingsTab';
import ShareTab from './form/ShareTab';
import useFormDetail, { FormDraft } from './form/useFormDetail';
import { formLiveness, publicFormPath } from './formDirectory';
import type { FormListRow } from './FormsStudio.types';
import { useTranslation } from '@/hooks/useTranslation';
import ManagedPartBanner from '@/components/shared/ManagedPartBanner';
import StudioSectionHeader, { PRIMARY_ACTION_STYLE } from '@/components/shared/StudioSectionHeader';
import Tabs from '@/components/shared/Tabs';
import { toast } from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';

/**
 * Studio → Forms → one form. Tabs: Questions · Share · Answers · Settings for
 * the owner; Answers only for a colleague the answers TABLE is shared with.
 * The automation builder stays one click away ("Open the automation") for the
 * work this page does not do — pages after page one, the steps.
 *
 * Addressed by the AUTOMATION id (`form.automationId`) — the page token is a
 * credential and never travels in a URL. `tab` is the path's sub segment
 * (`/app/studio/forms/<id>/<tab>`), adopted the way KnowledgeStudio adopts
 * its tab.
 */
const TABS_OWNER = ['questions', 'share', 'answers', 'settings'];
const TABS_VIEWER = ['answers'];

interface FormPageProps {
    form: FormListRow;
    tab?: string | null;
    onTab?: ((tab: string) => void) | null;
    onNavigate?: ((path: string) => void) | null;
    user?: unknown;
    onBack: () => void;
    onChanged?: (() => Promise<void>) | null;
}

function useFormNavigation({ saving, dirty, discard }: ReturnType<typeof useFormDetail>) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();

    // Leaving with unsaved questions asks first — on a tab switch here, and
    // on the browser's own leave.
    useEffect(() => {
        if (!dirty && !saving) return undefined;
        const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, [dirty, saving]);

    const canLeave = useEditorNavigationGuard(() => {
        if (saving) return false;
        if (!dirty) return true;
        return confirm({
            title: t('forms.page.unsaved_title', 'Unsaved changes'),
            description: t('forms.page.unsaved_body', 'The questions were changed and not saved. Leave and lose them?'),
            confirmLabel: t('forms.page.unsaved_leave', 'Leave'),
            cancelLabel: t('forms.page.unsaved_stay', 'Keep editing'),
            destructive: true,
        }).then(ok => {
            // A local link immediately passes through the shell's guard too.
            if (ok) flushSync(discard);
            return !!ok;
        });
    });

    return { canLeave, confirmDialog };
}

export default function FormPage({ form, tab = null, onTab, onBack, onNavigate, user = null, onChanged = null }: FormPageProps) {
    const { t } = useTranslation();
    const tabId = useId();
    const detailState = useFormDetail(form?.automationId);
    const { detail, loading, error, reload, dirty } = detailState;
    const mine = form?.mine === true && form.canManage === true && detail?.canManage !== false;
    const grade = form?.answers?.grade || null;
    const allowed = mine ? TABS_OWNER : TABS_VIEWER;
    const fallback = mine ? 'questions' : 'answers';
    const [active, setActive] = useState(tab && allowed.includes(tab) ? tab : fallback);
    useAdjustOnChange([tab, mine], () => setActive(tab && allowed.includes(tab) ? tab : fallback));

    const { canLeave, confirmDialog } = useFormNavigation(detailState);
    const switchTab = useCallback(async (next: string) => {
        if (next === active || !await canLeave()) return;
        setActive(next);
        if (onTab) onTab(next);
    }, [active, canLeave, onTab]);

    const leaveFor = async (path: string) => {
        if (onNavigate && await canLeave()) onNavigate(path);
    };

    const merged = (detail || form) as FormListRow;
    const title = merged?.title || t('forms.studio.untitled', 'Untitled form');
    const liveness = formLiveness(merged);
    const chipLabel = { live: t('forms.status.live', 'Live'), off: t('forms.status.off', 'Not live'), unknown: t('forms.status.unknown', 'Status unknown') }[liveness];
    const answersCount = merged?.answers?.rowCount;

    const tabs = useMemo(() => {
        const all: Record<string, { id: string; label: string; icon: React.JSX.Element; } | { id: string; label: string; icon: React.JSX.Element; badge: number | undefined; }> = {
            questions: { id: 'questions', label: t('forms.page.tab_questions', 'Questions'), icon: <ListChecks className="w-3.5 h-3.5" /> },
            share: { id: 'share', label: t('forms.page.tab_share', 'Share'), icon: <Share2 className="w-3.5 h-3.5" /> },
            answers: { id: 'answers', label: t('forms.page.tab_answers', 'Answers'), icon: <BarChart3 className="w-3.5 h-3.5" />, badge: typeof answersCount === 'number' ? answersCount : undefined },
            settings: { id: 'settings', label: t('forms.page.tab_settings', 'Settings'), icon: <Settings2 className="w-3.5 h-3.5" /> },
        };
        return allowed.map(id => all[id]);
    }, [allowed, answersCount, t]);

    const path = detail && publicFormPath(detail);
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const copyLink = useCallback(async () => {
        if (!path) return;
        try {
            await navigator.clipboard.writeText(`${origin}${path}`);
            toast.success(t('forms.studio.copied', 'Link copied'));
        } catch {
            toast.error(t('forms.studio.copy_failed', 'Could not copy the link — your browser refused clipboard access.'));
        }
    }, [origin, path, t]);

    const rename = mine && detail?.definition && !detailState.readOnly && !dirty && !detailState.saving ? async (next: string) => {
        const name = String(next || '').trim();
        if (!name) return;
        try {
            await detailState.save({ title: name });
            if (onChanged) onChanged();
        } catch (e) {
            toast.error((e as Error)?.message || t('forms.page.save_failed', 'Could not save the form.'));
        }
    } : undefined;

    return (
        <div className="h-full flex flex-col overflow-hidden" data-testid="form-page">
            <StudioSectionHeader
                kind="form"
                icon={ClipboardList}
                title={title}
                onRename={rename}
                onBack={async () => { if (await canLeave()) onBack(); }}
                backLabel={t('forms.page.back', 'All forms')}
                statusChip={chipLabel}
                primary={path ? (
                    <button type="button" onClick={copyLink} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium" style={PRIMARY_ACTION_STYLE} data-testid="form-page-copy">
                        <Link2 className="w-3.5 h-3.5" aria-hidden="true" />{t('forms.studio.copy_link', 'Copy the link')}
                    </button>
                ) : null}
                extras={(
                    <>
                        {mine && <PendingChanges detail={detail} dirty={dirty} disabled={detailState.readOnly || detailState.saving} onPublished={async () => { await reload({ keepDraft: true }); if (onChanged) onChanged(); }} />}
                        {path && (
                            <a href={`${origin}${path}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border hover:bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-secondary)]" title={t('forms.page.open_new_tab', 'Open in a new tab')} data-testid="form-page-open">
                                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />{t('forms.page.open_form', 'Open the form')}
                            </a>
                        )}
                        {mine && detail && (
                            <button type="button" onClick={() => leaveFor(`studio/automations/${form.automationId}`)} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border hover:bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-secondary)]" data-testid="form-page-open-automation">
                                <Workflow className="w-3.5 h-3.5" aria-hidden="true" />{t('forms.studio.open_automation', 'Open the automation')}
                            </button>
                        )}
                        {!mine && (
                            <span className="text-[11px] hidden md:inline text-[var(--text-tertiary)]" title={t('forms.page.readonly_hint', 'Shared with this account through its answers table — the questions and settings belong to the form’s owner.')}>
                                {t('forms.page.readonly_chip', 'shared with you')}
                            </span>
                        )}
                    </>
                )}
            />
            <div className="flex-1 overflow-y-auto">
                <div className="mx-auto px-6 py-6 max-w-[900px]">
                    {detailState.managed && <ManagedPartBanner managed={detailState.managed} onNavigate={onNavigate} className="mb-5" />}
                    <Tabs idPrefix={tabId} value={active} onChange={switchTab} items={tabs} size="sm" ariaLabel={t('forms.page.tabs_label', 'This form')} className="mb-5" />
                    <div role="tabpanel" id={`${tabId}-panel-${active}`} aria-labelledby={`${tabId}-tab-${active}`}>
                        <h2 className="sr-only">{tabs.find(item => item.id === active)?.label}</h2>
                        {loading && !detail && (
                            <div className="flex items-center gap-2 py-8 text-xs text-[var(--text-tertiary)]" role="status">
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />{t('forms.page.loading', 'Loading the form…')}
                            </div>
                        )}
                        {error && !detail && (
                            <p role="alert" className="text-xs text-[var(--error)]">{t('forms.page.load_failed', 'Could not load the form.')}</p>
                        )}
                        {active === 'questions' && detail && (
                            <QuestionsTab
                                conflict={detailState.conflict && <QuestionConflict changes={detailState.conflict} resolve={detailState.resolve} />}
                                detail={detail}
                                draft={detailState.draft}
                                setDraft={detailState.setDraft}
                                dirty={dirty}
                                save={async () => {
                                    try {
                                        await detailState.save();
                                        toast.success(t('forms.page.saved', 'Saved.'));
                                        if (onChanged) onChanged();
                                    } catch {
                                        // Keep the draft in place with the hook's error or comparison.
                                        return;
                                    }
                                }}
                                discard={detailState.discard}
                                saving={detailState.saving}
                                saveError={detailState.saveError as { message?: string } | null}
                                onNavigate={leaveFor}
                                readOnly={detailState.readOnly}
                            />
                        )}
                        {active === 'share' && detail && (
                            <ShareTab detail={detail} canEdit={mine} onNavigate={onNavigate} onChanged={async () => { await reload({ keepDraft: true }); if (onChanged) onChanged(); }} />
                        )}
                        {active === 'answers' && detail && (
                            merged?.answers?.datatableId ? (
                                <AnswersDashboard
                                    datatableId={merged.answers.datatableId}
                                    grade={grade}
                                    mine={mine}
                                    automationId={form.automationId}
                                    onNavigate={onNavigate}
                                    onCopyLink={path ? copyLink : null}
                                    testId="form-answers"
                                />
                            ) : (
                                <div className="rounded-xl border p-6 text-center border-[var(--border-default)] bg-[var(--bg-card)]" data-testid="form-answers-none">
                                    <p className="text-sm font-semibold text-[var(--text-primary)]">{t('forms.answers.no_table_title', 'No answers table')}</p>
                                    <p className="text-xs mt-1 text-[var(--text-secondary)]">{t('forms.answers.no_table_body', 'This form starts an automation and does not collect answers in a table.')}</p>
                                </div>
                            )
                        )}
                        {active === 'settings' && detail && (
                            <SettingsTab detail={detail} managed={detailState.readOnly} save={async (patch: FormDraft|null|undefined) => { await detailState.save(patch); if (onChanged) onChanged(); }} reload={async () => { await reload({ keepDraft: true }); if (onChanged) onChanged(); }} onNavigate={onNavigate} onBack={onBack} user={user} />
                        )}
                    </div>
                </div>
            </div>
            {confirmDialog}
        </div>
    );
}
