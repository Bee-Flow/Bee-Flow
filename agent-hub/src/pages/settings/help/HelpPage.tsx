import { Flag, GraduationCap } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useHelpContact, useSetHelpContact } from '@/api/queries/helpContact';
import { canOpenMeetings } from '@/authedApp/meetingsAccess';
import { useOptionalSession } from '@/authedApp/SessionContext';
import ReportProblemDialog from '@/components/feedback/ReportProblemDialog';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { formatVersion, formatVersionWithDate } from '@/utils/appVersion';
import HelpSupportSection from '../HelpSupportSection';

interface HelpPageProps {
    /** No Bee Flow support inbox on a self-hosted install. */
    isSelfHosted: boolean;
    /** An admin of the organisation: may write the contact its members see. */
    canEditContact: boolean;
    /** Learn opens here (not on a phone, not without the plan). */
    showLearn: boolean;
    onOpenLearn: () => void;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

/** The contact line, editable by the organisation's admins. */
function ContactEditor({ current }: { current: string | null }) {
    const { t } = useTranslation();
    const save = useSetHelpContact();
    const [draft, setDraft] = useState(current ?? '');
    return (
        <form
            className="mt-3 flex flex-col sm:flex-row gap-2"
            onSubmit={(e) => { e.preventDefault(); save.mutate(draft.trim()); }}
        >
            <label htmlFor="help-contact-input" className="sr-only">{t('shell_nav.help_contact_label', 'Help contact for your members')}</label>
            <input
                id="help-contact-input"
                type="text"
                maxLength={300}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t('shell_nav.help_contact_placeholder', 'For example: IT desk, it@company.com, extension 200')}
                className="flex-1 min-w-0 h-9 px-3 rounded-lg border text-sm bg-[var(--bg-primary)] border-[var(--border-default)] text-[var(--text-primary)]"
                data-testid="help-contact-input"
            />
            <Button type="submit" variant="secondary" busy={save.isPending} data-testid="help-contact-save">
                {t('shell_nav.help_contact_save', 'Save')}
            </Button>
            {save.isError && <p role="alert" className="text-sm text-[var(--error-ink)] m-0">{t('shell_nav.help_contact_save_failed', 'Could not save the contact. Please try again.')}</p>}
        </form>
    );
}

/** Whether this person has Meetings: its shortcut does nothing for anyone else. */
function useMeetingsOpen(): boolean {
    const user = useOptionalSession()?.user;
    const { hasFeature } = useLicenseContext();
    const permissions = user?.permissions ?? [];
    return !!user && canOpenMeetings({ user, hasLicenseFeature: hasFeature, hasPermission: (p) => permissions.includes('all') || permissions.includes(p) });
}

function shortcuts(t: TranslateFn, meetings: boolean): Array<{ keys: string; label: string }> {
    const mod = isMac ? '⌘' : 'Ctrl';
    return [
        { keys: `${mod} K`, label: t('member_settings.shortcut_search', 'Search everything') },
        { keys: `${mod} Enter`, label: t('more_menu.shortcut_send', 'Send or save what you are writing in a text box') },
        { keys: `${mod} S`, label: t('more_menu.shortcut_save', 'Save the document you are editing') },
        ...(meetings ? [{ keys: `${mod} Shift M`, label: t('more_menu.shortcut_meetings', 'Find or record a meeting') }] : []),
        { keys: 'Esc', label: t('member_settings.shortcut_close', 'Close a dialog or panel') },
    ];
}

/**
 * Help, a page of its own (reached from the account menu): who to ask in your
 * organisation, or "Report a problem" in that place when nobody is named;
 * Learn; the Bee Flow support inbox (cloud only); keyboard shortcuts; the
 * version.
 */
export default function HelpPage({ isSelfHosted, canEditContact, showLearn, onOpenLearn }: HelpPageProps) {
    const { t } = useTranslation();
    const contact = useHelpContact();
    const line = contact.data?.contact ?? null;
    const [reporting, setReporting] = useState(false);
    const meetings = useMeetingsOpen();

    return (
        <div className="space-y-10" data-testid="help-page">
            <section aria-labelledby="help-ask-org">
                <h2 id="help-ask-org" className="m-0 text-base font-semibold text-[var(--text-primary)]">
                    {line || contact.isPending ? t('member_settings.help_ask_org', 'Ask your organisation') : t('more_menu.help_problem_title', 'Something not working?')}
                </h2>
                {contact.isPending ? null : line ? (
                    <p className="m-0 mt-1 text-sm text-[var(--text-secondary)]" data-testid="help-contact">{line}</p>
                ) : (
                    <div className="mt-1">
                        <p className="m-0 text-sm text-[var(--text-muted)]" data-testid="help-contact-none">{t('more_menu.help_problem_text', 'Tell us what you did and what went wrong. Your organisation has not named someone to ask yet.')}</p>
                        <Button className="mt-3" icon={Flag} onClick={() => setReporting(true)} data-testid="help-report-problem">
                            {t('member_settings.report_problem', 'Report a problem')}
                        </Button>
                    </div>
                )}
                {canEditContact && !contact.isPending && <ContactEditor key={line ?? ''} current={line} />}
            </section>

            {showLearn && (
                <section aria-labelledby="help-learn" className="flex items-start gap-3">
                    <GraduationCap className="mt-0.5 h-5 w-5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                    <div className="min-w-0">
                        <h2 id="help-learn" className="m-0 text-base font-semibold text-[var(--text-primary)]">{t('more_menu.learning', 'Learning Center')}</h2>
                        <p className="m-0 mt-1 text-sm text-[var(--text-muted)]">{t('member_settings.learn_body', 'Short lessons on everything you can do in Bee Flow, with your progress.')}</p>
                        <Button className="mt-3" onClick={onOpenLearn} data-testid="help-open-learning">{t('more_menu.learning_open', 'Open the Learning Center')}</Button>
                    </div>
                </section>
            )}

            {!isSelfHosted && <HelpSupportSection showLearningLink={false} />}

            <section aria-labelledby="help-shortcuts">
                <h2 id="help-shortcuts" className="m-0 text-base font-semibold text-[var(--text-primary)]">{t('member_settings.shortcuts', 'Keyboard shortcuts')}</h2>
                <dl className="m-0 mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                    {shortcuts(t, meetings).map(({ keys, label }) => (
                        <Fragment key={keys}>
                            <dt><kbd className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-xs text-[var(--text-secondary)]">{keys}</kbd></dt>
                            <dd className="m-0 text-[var(--text-secondary)]">{label}</dd>
                        </Fragment>
                    ))}
                </dl>
            </section>

            <p className="m-0 text-xs text-[var(--text-muted)]" title={formatVersionWithDate()} data-testid="help-version">
                {t('member_settings.version', 'Version')} {formatVersion()}
            </p>

            {reporting && <ReportProblemDialog open onClose={() => setReporting(false)} />}
        </div>
    );
}
