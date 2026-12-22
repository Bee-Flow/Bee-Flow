import { Vault, Loader2, Trash2, Search, AlertTriangle, RefreshCw, EyeOff } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import useConfirm from '../../components/shared/useConfirm';

import { useTranslation } from '../../hooks/useTranslation';
import useDebouncedValue from '../../hooks/useDebouncedValue';
import { RefusedError } from '../../api/mutate';
import { apiRequest } from '@/api/typedRequest';
import { useTokenVaultPageRead } from '@/api/queries/tokenVault';

/** One entry of GET /api/privacy/token-vault (server/stores/piiVaultStore.js). */
interface VaultEntry {
    id: string;
    category: string;
    token: string;
    value: string | null;
    unreadable: boolean;
    firstSeenAt: string;
    lastUsedAt: string;
    useCount: number;
}

type VaultFailure = 'load' | 'delete' | 'unknown';
interface VaultState {
    entries: VaultEntry[];
    total: number | null;
    nextOffset: number | null;
    loading: boolean;
    failure: VaultFailure | null;
    term: string;
}

type VaultPage = { entries: VaultEntry[]; total: number; nextOffset?: number | null };
const PAGE_SIZE = 100;
const initial: VaultState = { entries: [], total: null, nextOffset: null, loading: true, failure: null, term: '' };

// Older servers report only the unfiltered total. A search examines a
// full page of stored values even when it returns no matches.
function continuation(data: VaultPage, offset: number, term: string) {
    if (data.nextOffset !== undefined) return data.nextOffset;
    const next = offset + (term ? PAGE_SIZE : data.entries.length);
    return next > offset && next < data.total ? next : null;
}

// A fresh term drops stale results. A failed refresh of the same term
// retains the last page the user could see. Only the newest read lands.
function useVaultEntries() {
    const [state, setState] = useState(initial);
    const latestLoad = useRef(0);
    const readPage = useTokenVaultPageRead<VaultPage>();
    const load = useCallback(async (offset: number, term: string) => {
        const id = ++latestLoad.current;
        setState(s => s.term === term ? { ...s, loading: true, failure: null } : { ...initial, term });
        try {
            const qs = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
            if (term) qs.set('search', term);
            const data = await readPage(qs);
            if (latestLoad.current !== id) return;
            if (!Array.isArray(data.entries) || !Number.isInteger(data.total) || data.total < 0) {
                setState(s => ({ ...s, loading: false, failure: 'load' }));
                return;
            }
            setState(s => {
                const previous = offset ? s.entries : [];
                const ids = new Set(previous.map(entry => entry.id));
                return {
                    entries: [...previous, ...data.entries.filter(entry => !ids.has(entry.id))],
                    total: data.total, nextOffset: continuation(data, offset, term),
                    term, loading: false, failure: null,
                };
            });
        } catch {
            if (latestLoad.current === id) setState(s => ({ ...s, loading: false, failure: 'load' }));
        }
    }, [readPage]);
    return { state, setState, load };
}

type Translator = ReturnType<typeof useTranslation>['t'];

function failureMessage(t: Translator, failure: VaultFailure) {
    if (failure === 'load') return t('vault.load_failed', 'Could not load your vault. Please try again.');
    if (failure === 'unknown') return t('privacy_compliance.vault_delete_unknown', 'The deletion could not be confirmed. Refresh the list to check.');
    return t('vault.delete_failed', 'Could not forget that. Nothing was removed. Please try again.');
}

function deletionPrompt(t: Translator, entry?: VaultEntry) {
    if (!entry) {
        return {
            title: t('vault.clear', 'Forget everything in this vault'),
            description: t('vault.clear_warning', 'Forget all stored values? Placeholders already saved in your conversations will stay as placeholders — this cannot be undone.'),
            confirmLabel: t('vault.clear_confirm', 'Yes, forget everything'),
            cancelLabel: t('common.cancel', 'Cancel'),
            destructive: true,
        };
    }
    const [title, ...rest] = t('vault.delete_confirm', 'Forget "{{value}}"?\n\nAny saved message that still shows {{token}} will keep showing the placeholder — this cannot be undone.')
        .replace('{{token}}', () => entry.token).replace('{{value}}', () => entry.value || entry.token).split('\n\n');
    return { title, description: rest.join(' '), confirmLabel: t('vault.delete', 'Forget this'), destructive: true };
}

function withoutEntry(s: VaultState, id: string): VaultState {
    return {
        ...s, failure: null, entries: s.entries.filter(e => e.id !== id),
        total: s.total === null ? null : Math.max(0, s.total - 1),
        nextOffset: s.nextOffset === null ? null : Math.max(0, s.nextOffset - 1),
    };
}

function useVault(t: Translator) {
    const { confirm, confirmDialog } = useConfirm();
    const { state, setState, load } = useVaultEntries();
    const [search, setSearch] = useState('');
    const [busyId, setBusyId] = useState<string | null>(null);
    const term = useDebouncedValue(search, 300);
    useEffect(() => { void load(0, term); }, [load, term]);

    const forget = async (entry?: VaultEntry) => {
        if (!await confirm(deletionPrompt(t, entry))) return;
        setBusyId(entry?.id ?? '__all__');
        try {
            if (entry) {
                await apiRequest('DELETE /api/privacy/token-vault/{id}', { params: { id: entry.id } });
                setState(s => withoutEntry(s, entry.id));
            } else {
                await apiRequest('DELETE /api/privacy/token-vault');
                // Even if the refresh fails, a confirmed purge must remove
                // the old plaintext from this screen immediately.
                setState(initial);
                await load(0, term);
            }
        } catch (error) {
            setState(s => ({ ...s, failure: error instanceof RefusedError ? 'delete' : 'unknown' }));
        } finally {
            setBusyId(null);
        }
    };
    const pending = state.loading || busyId !== null || search !== term || term !== state.term;
    return { ...state, search, setSearch, load, pending, busyId, forget, confirmDialog };
}

const TokenVaultSection = () => {
    const { t } = useTranslation();
    const { search, setSearch, load, pending, busyId, forget, confirmDialog, entries, total, nextOffset, loading, failure } = useVault(t);

    return (
        <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-5 space-y-4">
            <VaultHeading t={t} refresh={() => load(0, search)} disabled={pending} />

            <VaultSearch search={search} setSearch={setSearch} t={t} total={total} disabled={busyId !== null} />

            {failure && (
                <div role="alert" className="flex items-center gap-2 p-3 rounded-lg text-xs bg-[color-mix(in_srgb,var(--error)_10%,transparent)] text-[var(--error-ink)]">
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {failureMessage(t, failure)}
                </div>
            )}

            {loading ? (
                <div className="flex items-center gap-2 py-8 justify-center text-sm text-[var(--text-muted)]">
                    <Loader2 className="w-4 h-4 animate-spin" /> {t('common.loading', 'Loading…')}
                </div>
            ) : failure === 'load' && !entries.length ? null : entries.length === 0 ? (
                <div className="py-8 text-center">
                    <p className="text-sm text-[var(--text-secondary)]">
                        {emptyMessage(t, search, nextOffset)}
                    </p>
                    {!search && (
                        <p className="text-xs text-[var(--text-muted)] mt-1">
                            {t('vault.empty_hint', 'Entries appear here when a personal detail is replaced with a placeholder in a conversation.')}
                        </p>
                    )}
                </div>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-left text-xs text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                                <th scope="col" className="py-2 pr-3 font-medium">{t('vault.col_placeholder', 'Placeholder')}</th>
                                <th scope="col" className="py-2 pr-3 font-medium">{t('vault.col_value', 'Stands for')}</th>
                                <th scope="col" className="py-2 pr-3 font-medium">{t('vault.col_used', 'Used')}</th>
                                <th scope="col" className="py-2 pr-3 font-medium">{t('vault.col_last', 'Last used')}</th>
                                <th scope="col" className="py-2 w-10"><span className="sr-only">{t('common.actions', 'Actions')}</span></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                            {entries.map((e: VaultEntry) => (
                                <tr key={e.id} className="hover:bg-[var(--bg-tertiary)]">
                                    <td className="py-2 pr-3">
                                        <code className="text-xs px-1.5 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--accent-primary)]">{e.token}</code>
                                    </td>
                                    <td className="py-2 pr-3 text-[var(--text-primary)] break-all">
                                        {e.unreadable ? (
                                            /* The server holds this row but can no longer open it — usually a
                                               key change. Say so rather than rendering a blank cell. */
                                            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] italic">
                                                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                                                {t('vault.unreadable', 'Cannot be opened — you can delete it')}
                                            </span>
                                        ) : e.value}
                                    </td>
                                    <td className="py-2 pr-3 text-xs text-[var(--text-muted)] whitespace-nowrap">{e.useCount}×</td>
                                    <td className="py-2 pr-3 text-xs text-[var(--text-muted)] whitespace-nowrap">
                                        {e.lastUsedAt ? new Date(e.lastUsedAt).toLocaleDateString() : '—'}
                                    </td>
                                    <td className="py-2">
                                        <button
                                            onClick={() => forget(e)}
                                            disabled={pending}
                                            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 disabled:opacity-50"
                                            title={t('vault.delete', 'Forget this')}
                                            aria-label={`${t('vault.delete', 'Forget this')}: ${e.token}`}
                                        >
                                            {busyId === e.id
                                                ? <Loader2 className="w-4 h-4 animate-spin" />
                                                : <Trash2 className="w-4 h-4" />}
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>

                </div>
            )}

            {!loading && nextOffset !== null && (
                <button
                    disabled={pending}
                    onClick={() => load(nextOffset, search)}
                    className="mt-3 w-full py-2 rounded-lg text-xs font-medium text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-tertiary)]"
                >
                    {t('vault.load_more', 'Show more')}
                </button>
            )}

            {/* Destructive action, kept below the list and behind the confirm dialog. */}
            {total !== null && total > 0 && (
                <div className="pt-3 border-t border-[var(--border-subtle)]">
                    <button
                        type="button"
                        onClick={() => forget()}
                        disabled={pending}
                        className="text-xs font-medium text-[var(--error-ink)] hover:underline disabled:opacity-50"
                    >
                        {busyId === '__all__'
                            ? t('vault.clearing', 'Forgetting…')
                            : t('vault.clear', 'Forget everything in this vault')}
                    </button>
                </div>
            )}
            {confirmDialog}
        </div>
    );
};

export default TokenVaultSection;

function emptyMessage(t: Translator, search: string, nextOffset: number | null) {
    if (!search) return t('vault.empty', 'Nothing stored yet.');
    if (nextOffset !== null) return t('privacy_compliance.vault_search_more', 'No match in the entries checked so far. Show more to keep searching.');
    return t('vault.empty_search', 'Nothing matches that search.');
}

function VaultSearch({ search, setSearch, t, total, disabled }: {
    search: string; setSearch: React.Dispatch<React.SetStateAction<string>>; t: Translator; total: number | null; disabled: boolean;
}) {
    return <div className="flex items-center gap-3">
        <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
            <input
                type="text"
                value={search}
                disabled={disabled}
                maxLength={200}
                onChange={e => setSearch(e.target.value)}
                placeholder={t('vault.search_placeholder', 'Search a value or placeholder…')}
                aria-label={t('vault.search_placeholder', 'Search a value or placeholder…')}
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]" />
        </div>
        {total !== null && (
            <span className="text-xs text-[var(--text-muted)] shrink-0">
                {t('vault.count', '{{n}} stored').replace('{{n}}', String(total))}
            </span>
        )}
    </div>;
}

function VaultHeading({ t, refresh, disabled }: { t: Translator; refresh: () => void; disabled: boolean }) {
    return <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-2">
            <Vault className="w-5 h-5 text-[var(--accent-primary)]" />
            <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    {t('member_settings.vault_title', 'Placeholders for hidden details')}
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5 max-w-2xl leading-relaxed">
                    {t('member_settings.vault_desc', 'When a name or number is hidden from Bee, the same placeholder can be used again. Only you can see this list.')}
                </p>
            </div>
        </div>
        <button
            onClick={refresh}
            disabled={disabled}
            className="shrink-0 p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
            title={t('common.refresh', 'Refresh')}
            aria-label={t('common.refresh', 'Refresh')}
        >
            <RefreshCw className="w-4 h-4" />
        </button>
    </div>;
}
