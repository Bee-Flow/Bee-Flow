import { useInfiniteQuery } from '@tanstack/react-query';
import { ShieldAlert, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import Modal from '../../shared/Modal';
import toast from '../../shared/Toast';
import useConfirm from '../../shared/useConfirm';
import { searchMcpRegistry, serverMcpKeys, useInstallServerMcp } from '@/api/queries/serverMcp';
import type { ServerMcpCandidate, ServerMcpInstall, ServerMcpServer } from '@/api/queries/serverMcp';
import { CATEGORIES, MCP_REGISTRY } from '@/config/mcpCatalog';
import { useTranslation } from '@/hooks/useTranslation';
import { bestLogoUrl } from '@/utils/mcpLogos';
import { catalogText, categoryLabel, errorText } from '../libraryText';
import { appEvidence } from '@/shared/mcp/apps.mts';
import { AppHelp } from '../AppSupport';
import { ALERT_ERROR, ALERT_WARNING } from '../ui';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import CandidateRow from './CandidateRow';
import CustomServerForm from './CustomServerForm';
import { Button } from '@/ui/Button';
import { FilterChip } from '@/ui/FilterChip';
import { IconButton } from '@/ui/IconButton';
import { SearchField } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

// Same derivation as the server (routes/ai/config/integrations.js: name → id),
// so a card can be matched against what is installed before it has an id.
const slugify = (name: string) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

type Source = 'library' | 'registry' | 'custom';
const LIST = 'm-0 list-none divide-y divide-[var(--ui-border)] rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0';

/** Install a server for every organisation: from the curated library, the open MCP registry, or by hand. */
export default function ServerInstallModal({ installed, onClose }: { installed: ServerMcpServer[]; onClose: () => void }) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const install = useInstallServerMcp();
    const [source, setSource] = useState<Source>('library');
    const [search, setSearch] = useState('');
    const [debounced, setDebounced] = useState('');
    const [category, setCategory] = useState('all');
    const [apps, setApps] = useState(false);
    const [noKey, setNoKey] = useState(false);
    const [busyKey, setBusyKey] = useState<string | null>(null);
    const idPrefix = useId();
    const installedIds = useMemo(() => new Set(installed.map(s => s.id)), [installed]);

    useEffect(() => {
        const h = setTimeout(() => setDebounced(search.trim()), 350);
        return () => clearTimeout(h);
    }, [search]);

    const registry = useInfiniteQuery({
        queryKey: serverMcpKeys.registry(debounced),
        queryFn: ({ pageParam, signal }) => searchMcpRegistry(debounced, pageParam, signal),
        initialPageParam: null as string | null,
        getNextPageParam: (last) => last.nextCursor,
        enabled: source === 'registry',
        retry: false,
    });

    const library = useMemo(() => {
        const q = search.trim().toLowerCase();
        return MCP_REGISTRY.filter(s => (category === 'all' || s.category === category)
            && (!apps || appEvidence(s.id)) && (!noKey || !s.required_credentials?.length)
            && (!q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)
                || catalogText(t, s.id, 'description', s.description).toLowerCase().includes(q)));
    }, [search, category, t, apps, noKey]);

    const isInstalled = (c: ServerMcpCandidate) => installedIds.has(c.id || slugify(c.name)) || installedIds.has(slugify(c.name));

    const doInstall = async (c: ServerMcpCandidate, url?: string, trusted = true) => {
        const key = c.id || slugify(c.name);
        const local = c.transport !== 'http';
        if (local && !(trusted && c.bundled)) {
            const ok = await confirm({
                title: t('mcp_library.server.run_confirm_title', 'Run this program on your server?'),
                description: t('mcp_library.server.run_confirm_desc', 'Installing downloads and starts "{command}" on this Bee Flow server, with network access. Only install software you trust.', { command: [c.command, ...(c.args || [])].filter(Boolean).join(' ') }),
                confirmLabel: t('mcp_library.server.run_confirm', 'Install and run'),
                destructive: true,
            });
            if (!ok) return;
        }
        if (!c.id && installedIds.has(key)) {
            const ok = await confirm({
                title: t('mcp_library.server.overwrite_title', 'A server named "{name}" is already installed', { name: c.name }),
                description: t('mcp_library.server.overwrite_desc', 'Replace its configuration?'),
                confirmLabel: t('mcp_library.server.overwrite', 'Replace'),
                destructive: true,
            });
            if (!ok) return;
        }
        const input: ServerMcpInstall = {
            name: c.name,
            command: c.command || undefined,
            args: c.args || [],
            transport: c.transport === 'http' ? 'http' : 'stdio',
            url: url ?? (c.url || null),
            category: c.category,
            description: c.description,
            icon: trusted ? bestLogoUrl(c) || undefined : undefined,
            required_credentials: c.required_credentials || [],
            source: c.source || (source === 'registry' ? 'registry' : 'manual'),
        };
        setBusyKey(key);
        install.mutate(input, {
            onSuccess: (srv) => toast.success(t('mcp_library.server.installed_toast', '{name} installed for every organisation', { name: srv.name || c.name })),
            onSettled: () => setBusyKey(null),
        });
    };

    const registryRows = registry.data?.pages.flatMap(p => p.servers) ?? [];

    return (
        <Modal open onClose={onClose} size="xl" title={t('mcp_library.server.install_title', 'Install a server for every organisation')}
            description={t('mcp_library.server.install_desc', 'Organisations decide in their own library who uses it.')}>
            <div className="flex flex-col gap-3">
                <div className={ALERT_WARNING}>
                    <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{t('mcp_library.server.local_warning', 'A server that runs on this server is a program Bee Flow downloads and starts here. It gets no secrets beyond its own keys, but it does get network access. Prefer remote servers, and pinned versions of software you trust.')}</span>
                </div>
                <Tabs
                    value={source}
                    onChange={setSource}
                    idPrefix={idPrefix}
                    label={t('mcp_library.server.source', 'Source')}
                    items={[
                        { id: 'library', label: t('mcp_library.server.source_library', 'Library') },
                        { id: 'registry', label: t('mcp_library.server.source_registry', 'MCP registry') },
                        { id: 'custom', label: t('mcp_library.server.source_custom', 'Custom') },
                    ]}
                />
                <div role="tabpanel" id={tabPanelId(idPrefix, source)} aria-labelledby={tabId(idPrefix, source)} className="flex flex-col gap-3">
                {source !== 'custom' && (
                    <div className="flex items-center gap-1">
                        <SearchField value={search} onChange={setSearch}
                            placeholder={source === 'registry' ? t('mcp_library.server.search_registry', 'Search the open MCP registry…') : t('mcp_library.search', 'Search servers…')}
                            label={t('mcp_library.search_label', 'Search servers')}
                            wrapperClassName="flex-1" />
                        {search && <IconButton icon={X} label={t('mcp_library.tools.clear_search', 'Clear the search')} onClick={() => setSearch('')} />}
                    </div>
                )}
                {install.isError && <div role="alert" className={ALERT_ERROR}>{errorText(t, install.error)}</div>}

                {source === 'library' && (
                    <>
                        <div role="group" aria-label={t('mcp_library.categories', 'Categories')} className="flex flex-wrap gap-1">
                            <FilterChip label={t('mcp_setup.filter.apps', 'MCP Apps')} selected={apps} onChange={() => setApps(!apps)} />
                            <FilterChip label={t('mcp_setup.filter.no_key', 'Without a key')} selected={noKey} onChange={() => setNoKey(!noKey)} />
                            {CATEGORIES.map((c: { id: string; label: string }) => (
                                <FilterChip key={c.id} label={c.id === 'all' ? t('mcp_library.category.all', 'All') : categoryLabel(t, c.id)} selected={category === c.id} onChange={() => setCategory(c.id)} />
                            ))}
                        </div>
                        {apps && <AppHelp />}
                        <ul className={LIST}>
                            {library.map(c => (
                                <CandidateRow key={c.id || c.name} curated candidate={c} installed={isInstalled(c)} busy={busyKey === (c.id || slugify(c.name))}
                                    disabled={!!busyKey} onInstall={(cand, url) => doInstall(cand, url, true)} />
                            ))}
                        </ul>
                        {library.length === 0 && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>{t('mcp_library.no_match', 'No server matches.')}</p>}
                    </>
                )}

                {source === 'registry' && (
                    <>
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_library.server.registry_hint', 'Live from registry.modelcontextprotocol.io, active and latest versions only. These are not reviewed by Bee Flow.')}</p>
                        {registry.isError && <div role="alert" className={ALERT_ERROR}>{errorText(t, registry.error)}</div>}
                        {registryRows.length > 0 && (
                            <ul className={LIST}>
                                {registryRows.map((c, i) => (
                                    <CandidateRow key={`${c.name}-${i}`} candidate={c} installed={isInstalled(c)} busy={busyKey === slugify(c.name)}
                                        disabled={!!busyKey} onInstall={(cand, url) => doInstall(cand, url, false)} />
                                ))}
                            </ul>
                        )}
                        {registry.isFetching && <p role="status" className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_library.server.searching', 'Searching…')}</p>}
                        {registry.isSuccess && registryRows.length === 0 && !registry.isFetching && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>{t('mcp_library.no_match', 'No server matches.')}</p>}
                        {registry.hasNextPage && !registry.isFetching && (
                            <div><Button variant="secondary" onClick={() => registry.fetchNextPage()}>{t('mcp_library.server.load_more', 'Load more')}</Button></div>
                        )}
                    </>
                )}

                {source === 'custom' && <CustomServerForm busy={install.isPending} onInstall={(input) => doInstall({ ...input }, undefined, false)} />}
                </div>
            </div>
            {confirmDialog}
        </Modal>
    );
}
