// One entry of the release-notes review queue: version and status chips, the
// publish / unpublish / discard actions, the editable headline and lead, and
// the drafted items grouped by kind. ReleaseNotesPanel owns the data.

import { Check, Eye, EyeOff, Trash2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { CARD, CHIP, CHIP_SUCCESS, CHIP_WARNING } from '@/components/mcpLibrary/ui';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { FIELD, TextField } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface ReleaseNoteItem {
    kind?: string;
    title?: string;
    body?: string;
}

/** One entry of GET /api/release-notes/admin. */
export interface ReleaseNoteEntry {
    id: string;
    version?: string | null;
    status?: string;
    services?: string | null;
    title?: string;
    lead?: string;
    items?: Array<ReleaseNoteItem | null>;
    publishedAt?: string | null;
}

const KIND_LABELS: Record<string, { key: string; en: string }> = {
    feature: { key: 'cms_site.blocks.release_notes.new', en: 'New' },
    improvement: { key: 'cms_site.blocks.release_notes.improved', en: 'Improved' },
    fix: { key: 'cms_site.blocks.release_notes.fixed', en: 'Fixed' },
};
const KIND_ORDER = ['feature', 'improvement', 'fix'];

interface ReleaseNoteCardProps {
    entry: ReleaseNoteEntry;
    busy: boolean;
    onAct: (id: string, path: string, method?: string) => void;
    /** Local edit while typing. */
    onEdit: (id: string, fields: Partial<Pick<ReleaseNoteEntry, 'title' | 'lead'>>) => void;
    /** Saved on blur. */
    onSave: (id: string, fields: Record<string, string>) => void;
}

function KindList({ entry }: { entry: ReleaseNoteEntry }) {
    const { t } = useTranslation();
    return (
        <>
            {KIND_ORDER.map(kind => {
                // The filter drops the null elements the wire may carry.
                const items = (entry.items || []).filter(i => i && i.kind === kind) as ReleaseNoteItem[];
                if (!items.length) return null;
                return (
                    <div key={kind}>
                        <div className={cx('mb-1 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                            {t(KIND_LABELS[kind].key, KIND_LABELS[kind].en)}
                        </div>
                        <ul className={cx('m-0 flex list-disc flex-col gap-1 pl-4 text-[var(--ui-text-muted)]', TEXT_MD)}>
                            {items.map((it, i) => (
                                <li key={i}>
                                    <strong className="font-medium text-[var(--ui-text)]">{it.title}</strong>
                                    {it.title && it.body ? ' — ' : null}{it.body}
                                </li>
                            ))}
                        </ul>
                    </div>
                );
            })}
        </>
    );
}

export default function ReleaseNoteCard({ entry, busy, onAct, onEdit, onSave }: ReleaseNoteCardProps) {
    const { t } = useTranslation();
    const published = entry.status === 'published';
    const rolling = !entry.version;
    return (
        <article className={CARD} data-testid={`release-note-${entry.id}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <span className={`${CHIP} font-medium text-[var(--ui-text)]`}>{entry.version || t('admin.release_unreleased', 'Unreleased')}</span>
                    <span className={published ? CHIP_SUCCESS : CHIP_WARNING}>
                        {published ? t('cms_blog.status.live', 'Published') : t('cms_blog.status.draft', 'Draft')}
                    </span>
                    {entry.services ? <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{entry.services}</span> : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    {published ? (
                        <Button variant="secondary" size="sm" icon={EyeOff} disabled={busy} onClick={() => onAct(entry.id, '/unpublish')}>
                            {t('cms_site.site.releasenotes.unpublish', 'Unpublish')}
                        </Button>
                    ) : (
                        <Button variant="secondary" size="sm" icon={Check} disabled={busy} onClick={() => onAct(entry.id, '/publish')}>
                            {t('cms_site.site.releasenotes.publish', 'Publish')}
                        </Button>
                    )}
                    <IconButton
                        icon={Trash2}
                        size="sm"
                        disabled={busy}
                        onClick={() => onAct(entry.id, '', 'DELETE')}
                        title={t('cms_site.site.releasenotes.discard', 'Discard')}
                        label={t('cms_site.site.releasenotes.discard', 'Discard')}
                    />
                </div>
            </div>

            {rolling && !published ? (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('cms_site.site.releasenotes.rolling_draft', 'This is the rolling draft — the next build will regenerate it, replacing any edits. Publish it to freeze the copy.')}
                </p>
            ) : null}

            <TextField
                value={entry.title || ''}
                aria-label={t('cms_site.site.releasenotes.headline', 'Headline')}
                placeholder={t('cms_site.site.releasenotes.headline', 'Headline')}
                onChange={e => onEdit(entry.id, { title: e.target.value })}
                onBlur={e => onSave(entry.id, { title: e.target.value })}
            />
            <textarea
                className={cx(FIELD, 'h-auto py-2')}
                rows={2}
                value={entry.lead || ''}
                aria-label={t('cms_site.site.releasenotes.lead', 'One or two sentences for a customer')}
                placeholder={t('cms_site.site.releasenotes.lead', 'One or two sentences for a customer')}
                onChange={e => onEdit(entry.id, { lead: e.target.value })}
                onBlur={e => onSave(entry.id, { lead: e.target.value })}
            />

            <KindList entry={entry} />

            {published && entry.publishedAt ? (
                <div className={cx('flex items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    <Eye className="size-3.5" aria-hidden="true" /> {t('cms_site.site.releasenotes.live_since', 'Live since {date}', { date: new Date(entry.publishedAt).toLocaleDateString() })}
                </div>
            ) : null}
        </article>
    );
}
