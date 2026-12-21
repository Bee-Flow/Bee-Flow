import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthFetchOptions } from '../../utils/helpers';
import { ChevronDown, ChevronRight, Mail } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { RefusedError } from '../../api/mutate';
import { apiRequest } from '@/api/typedRequest';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';

interface EmailThread {
    thread_id: string;
    message_count: number;
    latest?: string;
}

export interface EmailThreadDoc {
    id: string;
    title?: string;
    metadata?: { from?: string; date?: string; hasAttachments?: boolean; threadId?: string };
}

interface EmailThreadExplorerProps {
    kbId: string;
    authFetch: (url: string, init?: AuthFetchOptions) => Promise<Response>;
    onOpenDoc?: (doc: EmailThreadDoc) => void;
}

/**
 * Email Thread Explorer — groups email KB documents by their threadId.
 * Clicking a thread expands to show all messages in it, ordered by date.
 *
 * Props:
 *   - kbId       : string (required)
 *   - authFetch  : fetch wrapper with auth cookies
 *   - onOpenDoc? : (doc) => void  (optional: let the parent jump to the doc)
 */
const NO_THREADS: EmailThread[] = [];
const THREAD_CONTROL = cx(FOCUS_RING, 'min-h-[var(--ui-height-control-touch)] rounded-[var(--ui-radius-md)] hover:bg-[var(--ui-bg-hover)]');

export default function EmailThreadExplorer({ kbId, onOpenDoc }: EmailThreadExplorerProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState<{ kbId: string; threadId: string } | null>(null);

    const queryClient = useQueryClient();
    const threadsKey = ['kb', kbId, 'emailThreads'] as const;
    const threadsQuery = useQuery<EmailThread[]>({
        queryKey: threadsKey,
        enabled: !!kbId,
        staleTime: 0,
        retry: false,
        queryFn: async () => {
            try {
                const res = await apiRequest('GET /api/kb/{id}/threads', { params: { id: kbId }, query: { limit: '100' } }).catch((err: unknown) => {
                    if (err instanceof RefusedError) return null;
                    throw err;
                });
                // A refusal keeps what was shown.
                return res ? ((await res.json()).threads || []) : (queryClient.getQueryData<EmailThread[]>(threadsKey) ?? NO_THREADS);
            } catch (e) {
                console.error('Failed to load threads:', e);
                throw e;
            }
        },
    });
    const loading = threadsQuery.isFetching;
    const threads = threadsQuery.data ?? NO_THREADS;

    if (loading && threads.length === 0) {
        return <div role="status" className={cx(TEXT_MD, 'py-3 text-center text-[var(--ui-text-muted)]')}>{t('knowledge.email_thread_explorer_loading_threads', 'Loading threads…')}</div>;
    }
    if (threads.length === 0) {
        return null;
    }

    return (
        <div data-testid="email-thread-explorer" className={cx(TEXT_MD, 'mt-4 rounded-lg border border-[var(--ui-border)] text-[var(--ui-text)]')}>
            <div className="flex items-center gap-2 border-b border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-3 py-2">
                <Mail aria-hidden="true" className="size-4 text-[var(--ui-text-muted)]" />
                <h5 className="font-medium">{t('knowledge.email_thread_explorer_email_threads_count', 'Email threads ({count})', { count: threads.length })}</h5>
            </div>
            <ul className="divide-y divide-[var(--ui-border)]">
                {threads.map((th: EmailThread) => {
                    const isOpen = expanded?.kbId === kbId && expanded.threadId === th.thread_id;
                    return (
                        <li key={th.thread_id}>
                            <button type="button" aria-expanded={isOpen}
                                onClick={() => setExpanded(isOpen ? null : { kbId, threadId: th.thread_id })}
                                className={cx(THREAD_CONTROL, 'flex w-full items-center gap-2 px-3 py-2 text-left')}>
                                {isOpen ? <ChevronDown aria-hidden="true" className="size-4 shrink-0" /> : <ChevronRight aria-hidden="true" className="size-4 shrink-0" />}
                                <span className="min-w-0 flex-1 truncate">{th.thread_id}</span>
                                <span className="text-[var(--ui-text-muted)]">{th.message_count} {t('knowledge.email_thread_explorer_msgs', 'msgs')}</span>
                                {th.latest && <span className="text-[var(--ui-text-muted)]">{new Date(th.latest).toLocaleDateString()}</span>}
                            </button>
                            {isOpen && <ThreadDocuments kbId={kbId} threadId={th.thread_id} onOpenDoc={onOpenDoc} />}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

function ThreadDocuments({ kbId, threadId, onOpenDoc }: Pick<EmailThreadExplorerProps, 'kbId' | 'onOpenDoc'> & { threadId: string }) {
    const { t } = useTranslation();
    const documents = useQuery<EmailThreadDoc[]>({
        queryKey: ['kb', kbId, 'emailThreadDocuments', threadId],
        retry: false,
        queryFn: async ({ signal }) => {
            const response = await apiRequest('GET /api/kb/{id}/threads/{threadId}/documents', {
                params: { id: kbId, threadId }, init: { signal },
            });
            return (await response.json()).documents ?? [];
        },
    });

    return (
        <div className="px-3 pb-3" data-testid="email-thread-documents">
            {documents.isPending || documents.isFetching ? (
                <p role="status">{t('knowledge.email_thread_explorer_loading', 'Loading…')}</p>
            ) : documents.isError ? (
                <div className="flex flex-wrap items-center gap-2">
                    <p role="alert">{t('knowledge.email_thread_explorer_error', 'Could not load messages.')}</p>
                    <button type="button" className={cx(THREAD_CONTROL, 'px-2 underline')} onClick={() => void documents.refetch()}>
                        {t('knowledge.email_thread_explorer_retry', 'Retry')}
                    </button>
                </div>
            ) : !documents.data.length ? (
                <p role="status" className="text-[var(--ui-text-muted)]">{t('knowledge.email_thread_explorer_empty', 'No messages in this thread.')}</p>
            ) : (
                <ol className="space-y-1">
                    {documents.data.map((doc) => (
                        <li key={doc.id} className="flex items-center gap-2 px-2 py-1">
                            <div className="min-w-0 flex-1">
                                <div className="truncate">{doc.title || t('knowledge.email_thread_explorer_untitled', 'Untitled')}</div>
                                <div className="truncate text-[var(--ui-text-muted)]">
                                    {doc.metadata?.from ? String(doc.metadata.from).replace(/<[^>]+>/, '').trim() : ''}
                                    {doc.metadata?.date ? ` · ${new Date(doc.metadata.date).toLocaleDateString()}` : ''}
                                    {doc.metadata?.hasAttachments ? ' · 📎' : ''}
                                </div>
                            </div>
                            {onOpenDoc && (
                                <button type="button" className={cx(THREAD_CONTROL, 'shrink-0 px-2 underline')} onClick={() => onOpenDoc(doc)}>
                                    {t('knowledge.email_thread_explorer_open', 'Open')}
                                </button>
                            )}
                        </li>
                    ))}
                </ol>
            )}
        </div>
    );
}
