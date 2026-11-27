import { GraduationCap, LifeBuoy } from 'lucide-react';
import { useState } from 'react';
import { useHelpContact, useSetHelpContact } from '../../api/queries/helpContact';
import { useTranslation } from '../../hooks/useTranslation';

interface SelfHostedHelpSectionProps {
    /** The Learning Center opens here (not on a phone, not without the plan). */
    showLearningLink: boolean;
    onOpenLearning: () => void;
    /** An admin of the organisation: may write the contact its members see. */
    canEditContact: boolean;
}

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
                className="flex-1 min-w-0 px-3 py-2 rounded-lg border text-sm bg-[var(--bg-primary)] border-[var(--border-default)] text-[var(--text-primary)]"
                data-testid="help-contact-input"
            />
            <button
                type="submit"
                disabled={save.isPending}
                className="px-3 py-2 rounded-lg text-sm font-medium bg-[var(--accent-primary)] text-[var(--accent-primary-fg,#fff)] disabled:opacity-60"
                data-testid="help-contact-save"
            >
                {t('shell_nav.help_contact_save', 'Save')}
            </button>
            {save.isError && <p role="alert" className="text-sm text-[var(--error-ink)] m-0">{t('shell_nav.help_contact_save_failed', 'Could not save the contact. Please try again.')}</p>}
        </form>
    );
}

/**
 * Help on a self-hosted install: there is no Bee Flow support inbox, so the
 * page offers the Learning Center and the organisation's own help contact (one
 * line its admins write here).
 */
export default function SelfHostedHelpSection({ showLearningLink, onOpenLearning, canEditContact }: SelfHostedHelpSectionProps) {
    const { t } = useTranslation();
    const contact = useHelpContact();
    const line = contact.data?.contact ?? null;
    return (
        <div className="space-y-4" data-testid="self-hosted-help">
            <h2 className="text-lg font-semibold text-[var(--text-primary)] m-0">{t('shell_nav.help', 'Help')}</h2>
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
                <div className="flex items-start gap-3">
                    <LifeBuoy className="w-5 h-5 mt-0.5 text-[var(--accent-primary)]" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-[var(--text-primary)] m-0">{t('shell_nav.help_contact_title', 'Questions? Ask your organisation')}</h3>
                        <p className="text-sm text-[var(--text-secondary)] m-0 mt-1" data-testid="help-contact">
                            {line ?? t('shell_nav.help_contact_none', 'Your organisation has not named a help contact yet. Ask your administrator.')}
                        </p>
                        {canEditContact && !contact.isPending && <ContactEditor key={line ?? ''} current={line} />}
                    </div>
                </div>
            </section>
            {showLearningLink && (
                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5 flex items-start gap-3">
                    <GraduationCap className="w-5 h-5 mt-0.5 text-[var(--accent-primary)]" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-[var(--text-primary)] m-0">{t('shell_nav.help_learning_title', 'Learning Center')}</h3>
                        <p className="text-sm text-[var(--text-secondary)] m-0 mt-1">{t('shell_nav.help_learning_body', 'Short lessons on everything you can do in Bee Flow.')}</p>
                        <button type="button" onClick={onOpenLearning} className="mt-3 text-sm font-medium text-[var(--accent-primary)] hover:underline" data-testid="help-open-learning">
                            {t('shell_nav.help_learning_open', 'Open the Learning Center')}
                        </button>
                    </div>
                </section>
            )}
        </div>
    );
}
