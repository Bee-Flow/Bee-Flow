import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LifeBuoy, Plus, ArrowLeft, GraduationCap } from 'lucide-react';
import {
    NewThreadForm,
    ThreadDetail,
    STATUS_LABELS,
    formatRelative,
} from '../../components/support/SupportDrawer';
import { useTranslation } from '../../hooks/useTranslation';
import { logger } from '../../utils/logger';
import { RefusedError } from '../../api/mutate';
import { apiRequest } from '@/api/typedRequest';

interface HelpSupportSectionProps {
    showLearningLink?: boolean;
    onOpenLearning?: () => void;
}

/** One row of GET /api/support/threads/mine. */
interface SupportThread {
    id: string;
    subject: string;
    status: keyof typeof STATUS_LABELS;
    last_message_at: string | null;
    requester_org_role: string | null;
    requester_org_name: string | null;
}

type SupportView = 'list' | 'new' | 'detail';

/**
 * HelpSupportSection — the Bee Flow support inbox on the Help page (cloud).
 *
 * Reuses NewThreadForm and ThreadDetail from SupportDrawer.jsx (named
 * exports). The floating Help-drawer was retired; this section is the
 * canonical entry point for a logged-in user to talk to Bee Flow.
 *
 * `showLearningLink` hides the Learning Center button where that page cannot
 * open (phones, plans without it); `onOpenLearning` lets the settings shell
 * switch to it instead of the synthetic popstate below.
 */
const MY_THREADS_KEY = ['support', 'myThreads'] as const;
const NO_THREADS: SupportThread[] = [];

export default function HelpSupportSection({ showLearningLink = true, onOpenLearning }: HelpSupportSectionProps) {
    const { t } = useTranslation();
    const [view, setView] = useState<SupportView>('list'); // 'list' | 'new' | 'detail'
    const [activeId, setActiveId] = useState<string | null>(null);

    const queryClient = useQueryClient();
    const threadsQuery = useQuery<SupportThread[]>({
        queryKey: MY_THREADS_KEY,
        staleTime: 0,
        retry: false,
        queryFn: async () => {
            try {
                const res = await apiRequest('GET /api/support/threads/mine').catch((err: unknown) => {
                    if (err instanceof RefusedError) return null;
                    throw err;
                });
                // A refusal keeps the list that is shown.
                if (!res) return queryClient.getQueryData<SupportThread[]>(MY_THREADS_KEY) ?? NO_THREADS;
                return (await res.json()).threads || [];
            } catch (err) {
                logger.warn('support threads load failed', err);
                throw err;
            }
        },
    });
    const threads = threadsQuery.data ?? NO_THREADS;
    const loading = threadsQuery.isPending;
    const { refetch } = threadsQuery;
    const fetchMine = useCallback(() => { void refetch(); }, [refetch]);

    // Deep-link: a support notification navigates here as
    // /app/settings/help_support?thread=<id>. Open that thread directly, then
    // strip the param so a refresh / back doesn't re-trigger it. Also re-checked
    // on popstate in case we're already mounted when the link fires.
    useEffect(() => {
        const openFromUrl = () => {
            try {
                const params = new URLSearchParams(window.location.search);
                const tid = params.get('thread');
                if (!tid) return;
                setActiveId(tid);
                setView('detail');
                params.delete('thread');
                const qs = params.toString();
                window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : ''));
            } catch (err) { logger.debug('no-op', err); }
        };
        openFromUrl();
        window.addEventListener('popstate', openFromUrl);
        return () => window.removeEventListener('popstate', openFromUrl);
    }, []);

    const openLearning = () => {
        if (onOpenLearning) { onOpenLearning(); return; }
        window.history.pushState({}, '', '/app/settings/learning');
        window.dispatchEvent(new PopStateEvent('popstate'));
    };

    return (
        <div>
            {/* Header — stacks on phones so the action buttons don't overflow. */}
            <div className="mb-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
                <div>
                    <div className="flex items-center gap-2 mb-1">
                        <LifeBuoy className="w-5 h-5 flex-shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                        <h2 className="m-0 text-base font-semibold text-[var(--text-primary)]">{t('member_settings.support_title', 'Bee Flow support')}</h2>
                    </div>
                    <p className="text-sm text-[var(--text-muted)]">
                        {t('settings.help_support.subtitle', 'Ask Bee Flow anything. Our AI replies first; a human takes over if needed.')}
                    </p>
                </div>
                {view === 'list' && (
                    <div className="flex items-center gap-2 flex-shrink-0 flex-wrap">
                        {/* Self-serve first: hands-on courses often answer the question. */}
                        {showLearningLink && (
                            <button
                                type="button"
                                onClick={openLearning}
                                className="px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-1.5 border hover:bg-[var(--bg-tertiary)] transition-colors [border-color:var(--border-default)] [color:var(--text-secondary)]! [background:transparent]!"
                                title={t('settings.help_support.learning_title', 'Hands-on courses in the Learning Center')}
                            >
                                <GraduationCap className="w-3.5 h-3.5" /> {t('settings.help_support.learning_center', 'Learning Center')}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => setView('new')}
                            className="px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-1.5 [background:var(--accent-primary)] [color:white]!"
                        >
                            <Plus className="w-3.5 h-3.5" /> {t('settings.help_support.new_question', 'New question')}
                        </button>
                    </div>
                )}
            </div>

            {view === 'list' && (
                <div className="rounded-xl border overflow-hidden border-[var(--border-default)] bg-[var(--bg-card)]">
                    {loading ? (
                        <div className="p-8 text-sm text-center text-[var(--text-muted)]">{t('settings.help_support.loading', 'Loading…')}</div>
                    ) : threads.length === 0 ? (
                        <div className="p-8 text-sm text-center text-[var(--text-muted)]">
                            {t('settings.help_support.empty_prefix', 'No conversations yet. Click')} <strong>{t('settings.help_support.new_question', 'New question')}</strong> {t('settings.help_support.empty_suffix', 'to ask Bee Flow something — the AI will reply within seconds.')}
                        </div>
                    ) : threads.map((th: SupportThread) => (
                        <button
                            key={th.id}
                            onClick={() => { setActiveId(th.id); setView('detail'); }}
                            className="w-full text-left px-4 py-3 border-b last:border-b-0 hover:bg-[var(--bg-tertiary)] border-[var(--border-default)]"
                        >
                            <div className="text-sm font-medium text-[var(--text-primary)]">{th.subject}</div>
                            <div className="text-xs mt-0.5 flex items-center justify-between text-[var(--text-muted)]">
                                <span>{STATUS_LABELS[th.status] || th.status}</span>
                                <span>{formatRelative(th.last_message_at)}</span>
                            </div>
                            {(th.requester_org_role || th.requester_org_name) && (
                                <div className="text-xs mt-1 text-[var(--text-muted)]">
                                    {t('settings.help_support.posted_as', 'Posted as')} <strong className="text-[var(--text-secondary)]">{th.requester_org_role || 'member'}</strong>
                                    {th.requester_org_name ? ` ${t('settings.help_support.posted_at', 'at {org}', { org: th.requester_org_name })}` : ''}
                                </div>
                            )}
                        </button>
                    ))}
                </div>
            )}

            {view === 'new' && (
                <div className="rounded-xl border overflow-hidden border-[var(--border-default)] bg-[var(--bg-card)]">
                    <div className="px-4 py-2 border-b flex items-center gap-2 border-[var(--border-default)]">
                        <button onClick={() => setView('list')} className="p-1 rounded hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)]">
                            <ArrowLeft className="w-4 h-4" />
                        </button>
                        <div className="text-sm font-medium text-[var(--text-primary)]">{t('settings.help_support.new_question', 'New question')}</div>
                    </div>
                    <NewThreadForm
                        onCancel={() => setView('list')}
                        onCreated={(id: string | undefined) => {
                            if (id) { setActiveId(id); setView('detail'); }
                            else setView('list');
                            fetchMine();
                        }}
                    />
                </div>
            )}

            {view === 'detail' && activeId && (
                <div className="rounded-xl border overflow-hidden h-[640px] max-h-[80vh] flex flex-col border-[var(--border-default)] bg-[var(--bg-card)]">
                    <ThreadDetail
                        threadId={activeId}
                        onBack={() => { setView('list'); fetchMine(); }}
                        onChanged={fetchMine}
                    />
                </div>
            )}
        </div>
    );
}
