import { Download, Globe, Plus, Star, Trash2, Upload } from 'lucide-react';
import { useCallback, useState } from 'react';
import AddLanguageModal from './AddLanguageModal';
import EmailTemplateEditor from './EmailTemplateEditor';
import GuiStringEditor from './GuiStringEditor';
import NewUserLanguage from './NewUserLanguage';
import PromptEditor from './PromptEditor';
import useLanguages from './useLanguages';
import type { LanguagesState } from './useLanguages';
import { useTranslation } from '@/hooks/useTranslation';
import { useShellProps } from '@/authedApp/useShellProps';
import Spinner from '@/components/shared/Spinner';
import { ROW_ACTIVE, ROW_IDLE } from '@/components/shell/sidebar/sidebarTokens';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import { IconButton } from '@/ui/IconButton';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { Tag } from '@/ui/Tag';

type LanguagesSection = 'gui' | 'prompts' | 'emails';

const SECTIONS: readonly LanguagesSection[] = ['gui', 'prompts', 'emails'];

/** A path segment to a section; anything else is the first one. */
function languagesSectionOf(segment: string | undefined): LanguagesSection {
    return SECTIONS.find(s => s === segment) ?? 'gui';
}

/** The address of a locale's section: admin/languages/<locale>/<section>. */
function languagesPath(locale: string, section: LanguagesSection): string {
    return `admin/languages/${encodeURIComponent(locale)}/${section}`;
}

type LocaleListProps = Pick<LanguagesState,
    'locales' | 'selectedLocale' | 'setSelectedLocale' | 'handleSetDefault' | 'handleDeleteLocale'>;

/**
 * The installed locales, in the menu's row recipe (the current row a fill and
 * nothing else), with Set default and Delete on hover and on the current row.
 * Export and Import sit in the editor's header, once, for the locale that is
 * open. Below md the list is one row that scrolls sideways.
 */
function LocaleList({ locales, selectedLocale, setSelectedLocale, handleSetDefault, handleDeleteLocale }: LocaleListProps) {
    const { t } = useTranslation();
    return (
        <nav aria-label={t('admin_languages.title', 'Languages')} className="flex flex-row gap-0.5 overflow-x-auto md:flex-col md:overflow-x-visible">
            {locales.map(locale => {
                const active = selectedLocale === locale.code;
                return (
                    <div
                        key={locale.code}
                        className={cx('group flex shrink-0 items-center gap-1 rounded-[var(--ui-radius-md)] pr-1 transition-colors duration-[var(--ui-motion-fast)] md:shrink', active ? ROW_ACTIVE : ROW_IDLE)}
                    >
                        <button
                            type="button"
                            onClick={() => setSelectedLocale(locale.code)}
                            aria-current={active ? 'page' : undefined}
                            className={cx('flex h-[34px] min-w-0 flex-1 items-center gap-2 whitespace-nowrap rounded-[var(--ui-radius-md)] px-2.5 text-left text-[var(--ui-text)] pointer-coarse:h-10', active && 'font-medium', TEXT_MD, FOCUS_RING_INSET)}
                        >
                            <span className="truncate">{locale.name}</span>
                            <span className={cx('font-normal text-[var(--ui-text-subtle)]', TEXT_XS)}>{locale.code}</span>
                            {locale.isDefault && <Tag label={t('admin_languages.default', 'Default')} />}
                        </button>
                        {locale.code !== 'en' && (
                            <div
                                role="group"
                                aria-label={t('platform_panels.locale_actions', 'Actions for {name}', { name: locale.name })}
                                className={cx('flex items-center transition-opacity', active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100')}
                            >
                                {!locale.isDefault && (
                                    <IconButton icon={Star} size="sm" label={t('admin_languages.set_default', 'Set as default')} onClick={() => handleSetDefault(locale.code)} />
                                )}
                                <IconButton icon={Trash2} size="sm" label={t('admin_languages.delete', 'Delete')} onClick={() => handleDeleteLocale(locale.code)} />
                            </div>
                        )}
                    </div>
                );
            })}
        </nav>
    );
}

interface LocaleEditorProps {
    locale: string;
    localeName: string;
    activeSection: LanguagesSection;
    setActiveSection: (s: LanguagesSection) => void;
    onExport: () => void;
    onImport: () => void;
}

const SECTION_TABS = 'admin-languages-section';

/** The main pane: the locale's name, export/import, the section tabs and the selected section's editor. */
function LocaleEditor({ locale, localeName, activeSection, setActiveSection, onExport, onImport }: LocaleEditorProps) {
    const { t } = useTranslation();
    const sections = [
        { id: 'gui' as const, label: t('admin_languages.tab_gui', 'GUI Translations') },
        { id: 'prompts' as const, label: t('admin_languages.tab_prompts', 'Prompt translations') },
        { id: 'emails' as const, label: t('admin_languages.tab_emails', 'Email Templates') },
    ];
    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="flex shrink-0 flex-col gap-3">
                <header className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{localeName}</h2>
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{locale}</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button variant="secondary" size="sm" icon={Download} onClick={onExport}>{t('admin_languages.export', 'Export')}</Button>
                        <Button variant="secondary" size="sm" icon={Upload} onClick={onImport}>{t('admin_languages.import', 'Import')}</Button>
                    </div>
                </header>
                <Tabs value={activeSection} onChange={setActiveSection} items={sections} label={localeName} idPrefix={SECTION_TABS} />
            </div>

            <div className="min-h-0 flex-1 overflow-hidden" role="tabpanel" id={tabPanelId(SECTION_TABS, activeSection)} aria-labelledby={tabId(SECTION_TABS, activeSection)}>
                {activeSection === 'gui' && (
                    <GuiStringEditor locale={locale} key={`gui-${locale}`} />
                )}
                {activeSection === 'prompts' && (
                    <PromptEditor locale={locale} key={`prompts-${locale}`} />
                )}
                {activeSection === 'emails' && (
                    <EmailTemplateEditor locale={locale} key={`emails-${locale}`} />
                )}
            </div>
        </div>
    );
}

interface LanguagesPanelProps {
    /** The locale the address names (admin/languages/<locale>); left out, the panel picks one. */
    locale?: string;
    /** The section the address names (admin/languages/<locale>/<section>); left out, GUI translations. */
    section?: string;
    /** Navigation, when the host is not the app shell (a test, a kit). */
    onNavigate?: (page: string) => void;
}

/**
 * Admin → Languages: the language new users start in, the installed locales
 * and, per locale, the GUI strings, the prompt translations and the email
 * templates. The open locale and section live in the address
 * (admin/languages/<locale>/<section>), so a reload or Back keeps them; a host
 * that does not pass them still works, from the panel's own state.
 */
const LanguagesPanel = ({ locale: routeLocale, section: routeSection, onNavigate: onNavigateProp }: LanguagesPanelProps = {}) => {
    const { t } = useTranslation();
    const { onNavigate } = useShellProps({ onNavigate: onNavigateProp });
    const [chosenSection, setChosenSection] = useState<LanguagesSection>('gui');
    const activeSection = routeSection ? languagesSectionOf(routeSection) : chosenSection;
    const go = useCallback((code: string | null, section: LanguagesSection) => {
        if (code) onNavigate?.(languagesPath(code, section));
    }, [onNavigate]);
    const onLocaleChange = useCallback((code: string | null) => go(code, activeSection), [go, activeSection]);
    const langs = useLanguages({ routeLocale, onLocaleChange });
    const { locales, catalog, selectedLocale, loading, error, setError, showAddModal, setShowAddModal, handleAddLocale, handleExport, handleImport, confirmDialog } = langs;
    const setActiveSection = (section: LanguagesSection) => {
        setChosenSection(section);
        go(selectedLocale, section);
    };

    if (loading) {
        return (
            <div className={cx('flex h-full items-center justify-center gap-2 text-[var(--ui-text-muted)]', TEXT_MD)}>
                <Spinner size="sm" /> {t('admin_languages.loading', 'Loading languages...')}
            </div>
        );
    }

    const availableToAdd = catalog.filter(c => !locales.find(l => l.code === c.code));
    const selectedName = locales.find(l => l.code === selectedLocale)?.name || selectedLocale || '';

    return (
        <div className="flex h-full flex-col gap-4 overflow-hidden pt-4">
            {error && <Banner tone="danger" message={error} onDismiss={() => setError('')} />}

            <NewUserLanguage locales={locales} />

            <div className="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:gap-6">
                <aside className="flex shrink-0 flex-col gap-2 md:w-56 md:overflow-y-auto">
                    <LocaleList {...langs} />
                    <Button variant="ghost" size="sm" icon={Plus} onClick={() => setShowAddModal(true)} className="self-start">
                        {t('admin_languages.add_language_title', 'Add language')}
                    </Button>
                </aside>
                <section className="min-h-0 min-w-0 flex-1 md:border-l md:border-[var(--ui-border)] md:pl-6">
                    {selectedLocale ? (
                        <LocaleEditor
                            locale={selectedLocale}
                            localeName={selectedName}
                            activeSection={activeSection}
                            setActiveSection={setActiveSection}
                            onExport={() => handleExport(selectedLocale)}
                            onImport={() => handleImport(selectedLocale)}
                        />
                    ) : (
                        <EmptyState icon={Globe} message={t('admin_languages.empty', 'Add a language to get started')} />
                    )}
                </section>
            </div>

            {showAddModal && (
                <AddLanguageModal
                    available={availableToAdd}
                    onAdd={handleAddLocale}
                    onClose={() => setShowAddModal(false)}
                />
            )}
            {confirmDialog}
        </div>
    );
};

export default LanguagesPanel;
