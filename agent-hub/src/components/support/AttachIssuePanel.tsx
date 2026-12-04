import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { SetStateAction, Dispatch, useCallback, useState } from 'react';
import StateChip from './IssueStateChip';
import { useTranslation } from '../../hooks/useTranslation';
import { ALERT_ERROR } from '@/components/mcpLibrary/ui';
import { Button } from '@/ui/Button';
import { Checkbox, FIELD, SearchField, TextField } from '@/ui/fields';
import { TEXT_SM, cx } from '@/ui/cx';
import { errorMessage } from '../../utils/caughtError';
import { errorBody, RefusedError } from '../../api/mutate';
import { apiFetch, apiRequest } from '@/api/typedRequest';

interface IssueSearchResult {
    id: string;
    summary?: string;
    state?: string | null;
    resolved?: boolean;
    linkedHere?: boolean;
    linkedTicketCount: number;
}

interface EgressRefusal {
    error?: string;
    detail?: string;
}

interface AttachIssuePanelProps {
    threadId?: string | null;
    ticketRef?: string;
    onAttached?: () => void;
}

/**
 * Attaching issues to a ticket: search first, create second.
 *
 * The ordering is the point. Searching existing issues is what stops the
 * duplicate BFSF-442 was written about, so it is the default view and
 * "create a new issue" only appears once an agent has looked and not found.
 *
 * The create form starts EMPTY rather than pre-filled from the customer's
 * message. Drafting from their words would only teach the tool to launder a
 * quote into the payload; the agent writes the problem in their own words,
 * which is the better bug report anyway. The server refuses anything carrying
 * personal data and says what to remove — see server/support/issueEgress.js.
 */
export default function AttachIssuePanel({ threadId, ticketRef, onAttached }: AttachIssuePanelProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState<string>('');
    const [results, setResults] = useState<IssueSearchResult[]>([]);
    const [searching, setSearching] = useState<boolean>(false);
    const [picked, setPicked] = useState<Set<string>>(() => new Set<string>());
    const [attaching, setAttaching] = useState<boolean>(false);
    const [error, setError] = useState<string | null | undefined>(null);

    const [creating, setCreating] = useState<boolean>(false);
    const [summary, setSummary] = useState<string>('');
    const [description, setDescription] = useState<string>('');
    const [blocked, setBlocked] = useState<EgressRefusal | null>(null);
    const [submitting, setSubmitting] = useState<boolean>(false);

    const search = useCallback(async () => {
        const q = query.trim();
        if (!q) { setResults([]); return; }
        setSearching(true);
        setError(null);
        try {
            const params = new URLSearchParams({ q, threadId: threadId || '' });
            let res: Response;
            try {
                res = await apiRequest('GET /api/support/youtrack/search', { query: params });
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                const d = errorBody(err) ?? {};
                setError(d.error || 'Search failed');
                setResults([]);
                return;
            }
            const d = await res.json().catch(() => ({}));
            setResults(d.issues || []);
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setSearching(false);
        }
    }, [query, threadId]);

    const togglePick = (id: string) => setPicked((prev: Set<string>) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    const attach = async () => {
        const issueIds = Array.from(picked);
        if (!issueIds.length) return;
        setAttaching(true);
        setError(null);
        try {
            let res: Response;
            try {
                res = await apiRequest('POST /api/support/threads/{id}/issues', { params: { id: String(threadId) }, body: { issueIds } });
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                const d = errorBody(err) ?? {};
                setError(d.error || 'Could not attach');
                return;
            }
            const d = await res.json().catch(() => ({}));
            setPicked(new Set());
            setQuery('');
            setResults([]);
            onAttached?.();
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setAttaching(false);
        }
    };

    const create = async () => {
        setSubmitting(true);
        setBlocked(null);
        setError(null);
        try {
            const res = await apiFetch('POST /api/support/threads/{id}/issues/create', { params: { id: String(threadId) }, body: { summary, description } });
            const d = await res.json().catch(() => ({}));
            // 422 is the egress refusal — not an error to apologise for, a list
            // of things to take out. Show it verbatim beside the field.
            if (res.status === 422) { setBlocked(d); return; }
            if (!res.ok) { setError(d.error || 'Could not create the issue'); return; }
            setCreating(false);
            setSummary('');
            setDescription('');
            onAttached?.();
        } catch (e) {
            setError(errorMessage(e));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="mt-2 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] p-3">
            <IssueSearchBar query={query} setQuery={setQuery} search={search} searching={searching} />

            {error && (
                <div className={`${ALERT_ERROR} mt-2`}>
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span>{error}</span>
                </div>
            )}

            {results.length > 0 && (
                <div className="mt-2 flex max-h-56 flex-col gap-0.5 overflow-y-auto">
                    {results.map((r: IssueSearchResult) => (
                        <IssueResultRow key={r.id} r={r} checked={picked.has(r.id)} onToggle={() => togglePick(r.id)} />
                    ))}
                </div>
            )}

            <IssuePanelActions setCreating={setCreating} setBlocked={setBlocked} creating={creating} picked={picked} attach={attach} attaching={attaching} />

            {creating && (
                <div className="mt-3 flex flex-col gap-2 border-t border-[var(--ui-border)] pt-3">
                    <TextField
                        value={summary}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSummary(e.target.value)}
                        placeholder={t('support.attach_issue_issue_title_describe_the_problem_not', 'Issue title — describe the problem, not the customer')}
                        className="w-full"
                    />
                    <textarea
                        value={description}
                        onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.target.value)}
                        rows={4}
                        placeholder={t('support.attach_issue_what_goes_wrong_in_your_own_words_don', 'What goes wrong, in your own words. Don\'t quote the customer — the ticket reference and a staff-only link are added for you.')}
                        className={cx(FIELD, 'h-auto w-full resize-y py-2')}
                    />
                    <div className={cx('flex items-start gap-1.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        <span>
                            {t('support.attach_issue_the_customer_s_name_address_and', 'The customer\'s name, address and organisation never reach YouTrack. The issue carries ticket')} <strong className="font-medium text-[var(--ui-text)]">{ticketRef || '—'}</strong> {t('support.attach_issue_and_a_link_only_bee_flow_staff_can', 'and a link only Bee Flow staff can open.')}
                        </span>
                    </div>

                    {blocked && (
                        <div className={ALERT_ERROR}>
                            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            <span><strong>{blocked.error}</strong> {blocked.detail}</span>
                        </div>
                    )}

                    <div className="flex justify-end">
                        <Button variant="primary" size="sm" onClick={create} disabled={submitting || !summary.trim()}>
                            {submitting ? t('support.attach_issue_creating', 'Creating…') : t('support.attach_issue_create_and_attach', 'Create and attach')}
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}

/** One search hit: pick it, unless it is already on this ticket. */
function IssueResultRow({ r, checked, onToggle }: { r: IssueSearchResult; checked: boolean; onToggle: () => void }) {
    const { t } = useTranslation();
    return (
        <label className={cx('flex items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5', TEXT_SM, r.linkedHere ? 'opacity-50' : 'cursor-pointer hover:bg-[var(--ui-bg-hover)]')}>
            <Checkbox disabled={r.linkedHere} checked={checked} onChange={onToggle} />
            <span className="shrink-0 font-medium text-[var(--ui-text)]">{r.id}</span>
            <span className="min-w-0 flex-1 truncate text-[var(--ui-text-muted)]" title={r.summary}>{r.summary}</span>
            <StateChip state={r.state} resolved={r.resolved} />
            {r.linkedHere && <span className="shrink-0 text-[var(--ui-text-subtle)]">{t('support.attach_issue_attached', 'attached')}</span>}
            {/* The count is the duplicate-stopper: seeing that four
                tickets already report this is what makes an agent
                attach instead of file. */}
            {!r.linkedHere && r.linkedTicketCount > 0 && (
                <span className="shrink-0 text-[var(--ui-text-subtle)]" title={t('support.attach_issue_other_tickets_already_report_this', 'Other tickets already report this')}>
                    {r.linkedTicketCount === 1 ? t('support.attach_issue_ticket_one', '{count} ticket', { count: 1 }) : t('support.attach_issue_ticket_other', '{count} tickets', { count: r.linkedTicketCount })}
                </span>
            )}
        </label>
    );
}

function IssuePanelActions({ setCreating, setBlocked, creating, picked, attach, attaching }: { setCreating: Dispatch<SetStateAction<boolean>>; setBlocked: Dispatch<SetStateAction<EgressRefusal | null>>; creating: boolean; picked: Set<string>; attach: () => Promise<void>; attaching: boolean; }) {
    const { t } = useTranslation();
    return <div className="mt-2 flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={() => { setCreating((c: boolean) => !c); setBlocked(null); }}>
            {creating ? t('support.attach_issue_back_to_search', 'Back to search') : t('support.attach_issue_nothing_matches_create', 'Nothing matches — create a new issue')}
        </Button>
        {picked.size > 0 && (
            <Button variant="primary" size="sm" onClick={attach} disabled={attaching}>
                {attaching
                    ? t('support.attach_issue_attaching', 'Attaching…')
                    : picked.size === 1 ? t('support.attach_issue_attach_one', 'Attach {count} issue', { count: 1 }) : t('support.attach_issue_attach_other', 'Attach {count} issues', { count: picked.size })}
            </Button>
        )}
    </div>;
}

function IssueSearchBar({ query, setQuery, search, searching }: { query: string; setQuery: Dispatch<SetStateAction<string>>; search: () => Promise<void>; searching: boolean; }) {
    const { t } = useTranslation();
    return <div className="flex items-center gap-2">
        <SearchField
            autoFocus
            value={query}
            onChange={setQuery}
            onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && search()}
            label={t('support.attach_issue_search_issues_or_paste_an_issue_number', 'Search issues, or paste an issue number like BFSF-441')}
            wrapperClassName="flex-1"
        />
        <Button variant="secondary" onClick={search} disabled={searching}>
            {searching ? t('support.attach_issue_searching', 'Searching…') : t('support.attach_issue_search', 'Search')}
        </Button>
    </div>;
}
