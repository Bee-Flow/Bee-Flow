import type React from 'react';
import { FileText, Globe, Library, Loader2, Mail, StickyNote, X, type LucideIcon } from 'lucide-react';
import EmailThreadExplorer from './EmailThreadExplorer';
import type { EmailThreadDoc } from './EmailThreadExplorer';
import KBIngestPanel from './KBIngestPanel';
import { AnswerSwitches, KnowledgeBaseList, type KnowledgeBasesState } from './KnowledgeBaseList';
import useKnowledgeBases from '../../hooks/useKnowledgeBases';
import type { KbDocument, KbDocFilters, KnowledgeBase } from '../../hooks/useKnowledgeBases';
import { authFetch } from '../../utils/helpers';
import GoogleDrivePicker from '../chat/GoogleDrivePicker';
import { useTranslation, type TranslateFn } from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Checkbox, TextField } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface KbDocumentRow extends KbDocument {
    title?: string;
    source_type?: string;
    chunk_count?: number;
    created_at: string;
    metadata?: { from?: string; hasAttachments?: boolean };
}

interface KnowledgePanelProps {
    /** Accepted, never read: see the note below. */
    agentId?: string | null;
    API_BASE: string;
    strictKnowledge?: boolean;
    onStrictKnowledgeChange?: (strict: boolean) => void;
    includeSourceReferences?: boolean;
    onIncludeSourceReferencesChange?: (include: boolean) => void;
    knowledgeBaseIds?: string[];
    onKnowledgeBaseIdsChange?: (ids: string[]) => void;
}

// `agentId` is deliberately NOT read here any more. It used to feed the flat
// per-agent knowledge layer (GET /agents/:id/knowledge) that lived behind a
// `{false && …}` branch; both are gone. The panel's data now hangs off knowledge
// BASE ids, so callers may keep passing agentId — nothing consumes it, and a new
// fetch keyed on it would be the regression KnowledgePanel.test.jsx pins.
const KnowledgePanel = ({ API_BASE, strictKnowledge = false, onStrictKnowledgeChange, includeSourceReferences = false, onIncludeSourceReferencesChange, knowledgeBaseIds = [], onKnowledgeBaseIdsChange }: KnowledgePanelProps) => {
    const { t } = useTranslation();
    // ── Multi-KB (shared hook) ──────────────────────────────────────
    // Agent-picker context: list only KBs usable by agents, and keep the
    // agent's knowledgeBaseIds in sync when a KB is created/deleted here.
    const kb = useKnowledgeBases({
        listContext: 'agent',
        paginateDocs: true,
        enableDrive: true,
        enableAzureInfo: true,
        onKBCreated: (created: KnowledgeBase) => { if (onKnowledgeBaseIdsChange) onKnowledgeBaseIdsChange([...knowledgeBaseIds, created.id]); },
        onKBDeleted: (kbId: string) => { if (onKnowledgeBaseIdsChange) onKnowledgeBaseIdsChange(knowledgeBaseIds.filter((id: string) => id !== kbId)); },
    });

    // ── KB link toggle (agent-specific link state) ──────────────────
    const toggleKBLink = (kbId: string) => {
        if (!onKnowledgeBaseIdsChange) return;
        const current = new Set(knowledgeBaseIds);
        if (current.has(kbId)) current.delete(kbId);
        else current.add(kbId);
        onKnowledgeBaseIdsChange([...current]);
    };

    return (
        <div className="flex h-full flex-col space-y-4" data-testid="knowledge-panel" data-tour="agent-knowledge">
            {/* Google Drive Picker Modal */}
            <GoogleDrivePicker
                isOpen={kb.drivePickerOpen}
                onClose={() => kb.setDrivePickerOpen(false)}
                onFilesSelected={kb.ingestDriveFiles}
                apiBase={API_BASE}
            />
            <div className="max-w-3xl space-y-6">
                <AnswerSwitches
                    t={t}
                    strictKnowledge={strictKnowledge}
                    onStrictKnowledgeChange={onStrictKnowledgeChange}
                    includeSourceReferences={includeSourceReferences}
                    onIncludeSourceReferencesChange={onIncludeSourceReferencesChange}
                />
                <div className="space-y-4">
                    <KnowledgeBaseList t={t} kb={kb} knowledgeBaseIds={knowledgeBaseIds} toggleKBLink={toggleKBLink} />
                    {kb.selectedKB && <SelectedKnowledgeBase t={t} kb={kb} selectedKB={kb.selectedKB} />}
                </div>
            </div>
            {kb.confirmDialog}
        </div>
    );
};

export default KnowledgePanel;

/** The chosen knowledge base: its name and re-index, the ingest block, then its documents. */
function SelectedKnowledgeBase({ t, kb, selectedKB }: { t: TranslateFn; kb: KnowledgeBasesState; selectedKB: KnowledgeBase }) {
    const hasEmail = kb.kbDocs.some((d: KbDocument) => d.source_type === 'email');
    return (
        <section className="space-y-4 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] p-4" aria-labelledby="kb-selected-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 id="kb-selected-heading" className={cx('m-0 flex min-w-0 items-center gap-2 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    <Library className="size-4 shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                    <span className="truncate">{selectedKB.name}</span>
                </h4>
                <div className="flex items-center gap-2">
                    {kb.reindexStatus && (
                        <span role="status" className={cx('flex items-center gap-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                            {kb.reindexing && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                            {kb.reindexStatus}
                        </span>
                    )}
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={kb.reindexKB}
                        disabled={kb.reindexing || kb.kbDocs.length === 0}
                        title={t('knowledge.knowledge_re_fetch_urls_and_re_embed_all', 'Re-fetch URLs and re-embed all documents with current model')}
                    >
                        {kb.reindexing ? '⏳ Re-indexing...' : '🔄 Re-index'}
                    </Button>
                </div>
            </div>

            <KBIngestPanel kb={kb} />

            <div>
                <DocumentsHeader t={t} kb={kb} />
                {hasEmail && <EmailFilters t={t} kb={kb} kbId={selectedKB.id} />}
                <DocumentList t={t} kb={kb} />
                {hasEmail && selectedKB.id && (
                    <EmailThreadExplorer
                        kbId={selectedKB.id}
                        authFetch={authFetch}
                        onOpenDoc={(doc: EmailThreadDoc) => kb.setKbDocsFilters((f: KbDocFilters) => ({ ...f, threadId: doc.metadata?.threadId || '' }))} />
                )}
            </div>
        </section>
    );
}

function DocumentsHeader({ t, kb }: { t: TranslateFn; kb: KnowledgeBasesState }) {
    return (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h5 className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_SM)}>
                {kb.kbDocsTotal > kb.kbDocs.length ? t('knowledge.knowledge_documents_of', 'Documents ({count} of {total})', { count: kb.kbDocs.length, total: kb.kbDocsTotal }) : t('knowledge.knowledge_documents', 'Documents ({count})', { count: kb.kbDocs.length })}
            </h5>
            {kb.kbSelectedIds.size > 0 && (
                <div className="flex items-center gap-2">
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{t('knowledge.knowledge_selected', '{count} selected', { count: kb.kbSelectedIds.size })}</span>
                    <Button variant="secondary" size="sm" onClick={kb.bulkDeleteSelected} busy={kb.kbBulkBusy}>
                        {kb.kbBulkBusy ? 'Deleting…' : 'Delete selected'}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => kb.setKbSelectedIds(new Set())}>{t('knowledge.knowledge_clear', 'Clear')}</Button>
                </div>
            )}
        </div>
    );
}

/** The filter bar of a knowledge base that holds e-mail: sender, dates, attachments. */
function EmailFilters({ t, kb, kbId }: { t: TranslateFn; kb: KnowledgeBasesState; kbId: string }) {
    const set = (patch: Partial<KbDocFilters>) => kb.setKbDocsFilters((f: KbDocFilters) => ({ ...f, ...patch }));
    const clear = () => {
        const cleared = { sender: '', threadId: '', hasAttachment: false, dateFrom: '', dateTo: '' };
        kb.setKbDocsFilters(cleared);
        void kb.fetchKBDocs(kbId, { offset: 0, filters: cleared });
    };
    return (
        <div className="mb-3 flex flex-wrap items-center gap-2">
            <TextField type="text" placeholder={t('knowledge.knowledge_sender', 'Sender')} aria-label={t('knowledge.knowledge_sender', 'Sender')} value={kb.kbDocsFilters.sender}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ sender: e.target.value })} className="w-40" />
            <TextField type="date" value={kb.kbDocsFilters.dateFrom} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ dateFrom: e.target.value })} />
            <TextField type="date" value={kb.kbDocsFilters.dateTo} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ dateTo: e.target.value })} />
            <label className={cx('flex items-center gap-2 text-[var(--ui-text)]', TEXT_MD)}>
                <Checkbox checked={kb.kbDocsFilters.hasAttachment} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ hasAttachment: e.target.checked })} />
                {t('knowledge.knowledge_has_attachment', 'Has attachment')}
            </label>
            <Button variant="secondary" onClick={() => { void kb.fetchKBDocs(kbId, { offset: 0 }); }}>{t('knowledge.knowledge_apply', 'Apply')}</Button>
            <Button variant="ghost" onClick={clear}>{t('knowledge.knowledge_clear', 'Clear')}</Button>
        </div>
    );
}

const SOURCE_ICON: Record<string, LucideIcon> = { web: Globe, upload: FileText, email: Mail };

function DocumentList({ t, kb }: { t: TranslateFn; kb: KnowledgeBasesState }) {
    if (kb.kbDocs.length === 0) {
        return (
            <p className={cx('m-0 rounded-[var(--ui-radius-md)] border border-dashed border-[var(--ui-border)] px-4 py-4 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('knowledge.knowledge_no_documents_yet_ingest_text_files_or', 'No documents yet. Ingest text, files, or URLs above.')}
            </p>
        );
    }
    return (
        <>
            <label className={cx('mb-2 flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <Checkbox
                    checked={kb.kbDocs.length > 0 && kb.kbDocs.every((d: KbDocument) => kb.kbSelectedIds.has(d.id))}
                    onChange={kb.toggleSelectAllOnPage} />
                {t('knowledge.knowledge_select_all_on_page', 'Select all on page')}
            </label>
            <ul className="m-0 list-none space-y-1 p-0">
                {(kb.kbDocs as KbDocumentRow[]).map((doc: KbDocumentRow) => {
                    const Icon = SOURCE_ICON[doc.source_type ?? ''] ?? StickyNote;
                    return (
                        <li key={doc.id} className="group flex items-center justify-between gap-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)] px-3 py-2"
                            data-testid={`kb-doc-${doc.id}`}>
                            <div className="flex min-w-0 items-center gap-2">
                                <Checkbox checked={kb.kbSelectedIds.has(doc.id)} onChange={() => kb.toggleSelectDoc(doc.id)} aria-label={doc.title || 'Untitled'} />
                                <Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                                <div className="min-w-0">
                                    <div className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{doc.title || 'Untitled'}</div>
                                    <div className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>
                                        {t('knowledge.knowledge_chunks_2', '{count} chunks · {date}', { count: doc.chunk_count || 0, date: new Date(doc.created_at).toLocaleDateString() })}
                                        {doc.metadata?.from ? ` · ${String(doc.metadata.from).replace(/<[^>]+>/, '').trim().slice(0, 30)}` : ''}
                                        {doc.metadata?.hasAttachments ? ' · 📎' : ''}
                                    </div>
                                </div>
                            </div>
                            <IconButton
                                icon={X}
                                size="sm"
                                label={t('knowledge.docs.delete', 'Delete')}
                                onClick={() => { void kb.deleteDoc(doc.id); }}
                                data-testid={`kb-doc-delete-${doc.id}`}
                                className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
                            />
                        </li>
                    );
                })}
            </ul>
            {kb.kbDocsTotal > kb.kbDocs.length && (
                <div className="mt-2 flex justify-center">
                    <Button variant="secondary" size="sm" onClick={kb.loadMoreKBDocs}>
                        {t('knowledge.knowledge_load_more', 'Load more (')}{kb.kbDocsTotal - kb.kbDocs.length} {t('knowledge.knowledge_left', 'left)')}
                    </Button>
                </div>
            )}
        </>
    );
}
