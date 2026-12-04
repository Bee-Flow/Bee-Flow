// The row of a designed document's own tools: parameters, sections, design
// (or a deck's look) and filling in values with a preview. Bee is behind
// "Edit" in the bar (the regular chat with the document beside it), as in
// every document.
// A document made from a template is filled in by its person: the row then
// offers the form alone, and the template's own tools behind "Edit template".

import { PencilRuler } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

export type WorkspaceTab = 'parameters' | 'sections' | 'design' | 'preview';

export interface WorkspaceTabsProps {
    isDeck: boolean;
    tab: WorkspaceTab | null;
    onTab: (tab: WorkspaceTab | null) => void;
    slideCount: number;
    /** Only the form: the template's own tools wait behind "Edit template" (onEditTemplate; absent for a reader). */
    fillOnly?: boolean;
    onEditTemplate?: () => void;
    /** A presentation: its outline beside the slides, shown or not (absent for a reader). */
    slides?: { editing: boolean; onEditing: (on: boolean) => void };
}

export default function WorkspaceTabs({ isDeck, tab, onTab, slideCount, fillOnly = false, onEditTemplate, slides }: WorkspaceTabsProps) {
    const { t } = useTranslation();
    const fillIn: [WorkspaceTab, string] = ['preview', t('doc_editor.tab_fill_in', 'Fill in & preview')];
    const tabs: Array<[WorkspaceTab, string]> = fillOnly ? [fillIn] : isDeck
        ? [['design', t('documents.tools.look', 'Look')], ['parameters', t('documents.tools.parameters', 'Parameters')], fillIn]
        : [['parameters', t('documents.tools.parameters', 'Parameters')], ['sections', t('documents.tools.sections', 'Sections')], ['design', t('documents.tools.design', 'Design')], fillIn];
    return (
        <nav className="flex flex-wrap items-center gap-1 px-4 py-1.5 border-b border-[var(--border-subtle)]" aria-label={t('documents.tools.label', 'Document tools')}>
            {slides && (
                <button type="button" aria-pressed={slides.editing} onClick={() => slides.onEditing(!slides.editing)} data-testid="deck-edit-slides"
                    className={`text-xs rounded px-3 py-1.5 hover:bg-[var(--item-hover-bg)] ${slides.editing ? 'bg-[var(--bg-tertiary)] font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
                    {t('documents_editor.deck.edit_slides', 'Edit slides')}
                </button>
            )}
            {tabs.map(([key, label]) => (
                <button key={key} type="button" aria-pressed={tab === key} onClick={() => onTab(tab === key ? null : key)}
                    className={`text-xs rounded px-3 py-1.5 hover:bg-[var(--item-hover-bg)] ${tab === key ? 'bg-[var(--bg-tertiary)] font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
                    {label}
                </button>
            ))}
            {fillOnly && onEditTemplate && (
                <button type="button" onClick={onEditTemplate} data-testid="document-edit-template"
                    title={t('doc_members.edit_template_hint', 'Change the fields, sections and layout of this document')}
                    className="ml-auto inline-flex items-center gap-1.5 text-xs rounded px-3 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--item-hover-bg)]">
                    <PencilRuler size={13} aria-hidden="true" />{t('doc_members.edit_template', 'Edit template')}
                </button>
            )}
            {isDeck && slideCount > 0 && (
                <span className="ml-auto text-xs text-[var(--text-tertiary)]" data-testid="document-slide-count">{t('documents.slides_count', '{count} slides', { count: slideCount })}</span>
            )}
        </nav>
    );
}
