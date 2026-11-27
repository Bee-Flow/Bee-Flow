// The built-in templates (Quote, Invoice, Letter, …) in the Templates view,
// next to the reader's own: choosing one starts a document from it to fill
// in, as "New document" does. They are the same list the gallery offers
// (GET /api/studio-documents/starters), in the language on screen.

import { FilePenLine, Presentation } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useStarters, type Starter } from '../documentQueries';

export interface BuiltInTemplatesProps {
    locale: string;
    busy: boolean;
    onUse: (starter: Starter) => void;
}

export default function BuiltInTemplates({ locale, busy, onUse }: BuiltInTemplatesProps) {
    const { t } = useTranslation();
    const starters = useStarters(locale, true);
    const list = starters.data || [];
    if (!list.length) return null;
    return (
        <section aria-labelledby="doc-builtin-templates" className="space-y-2" data-testid="documents-builtin-templates">
            <div>
                <h3 id="doc-builtin-templates" className="text-sm font-semibold text-[var(--text-primary)]">{t('doc_members.builtin_title', 'Built-in templates')}</h3>
                <p className="text-xs text-[var(--text-tertiary)]">{t('doc_members.builtin_hint', 'Pick one to make a new document from it and fill it in.')}</p>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((s) => {
                    const Icon = s.docType === 'presentation' ? Presentation : FilePenLine;
                    const count = s.settings?.contract?.parameters?.length || 0;
                    return (
                        <li key={s.id}>
                            <button type="button" disabled={busy} onClick={() => onUse(s)} data-testid={`documents-builtin-${s.id}`}
                                className="flex w-full items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2.5 text-left hover:border-[var(--accent-primary)] hover:bg-[var(--item-hover-bg)] disabled:opacity-50">
                                <Icon size={18} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                                <span className="min-w-0">
                                    <span className="block truncate text-sm font-medium text-[var(--text-primary)]">{s.name}</span>
                                    {count > 0 && <span className="block text-xs text-[var(--text-tertiary)]">{count === 1 ? t('doc_gallery.fields_one', '1 field to fill in') : t('doc_gallery.fields', '{count} fields to fill in', { count })}</span>}
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
