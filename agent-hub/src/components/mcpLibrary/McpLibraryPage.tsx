import { CloudOff, Lock, Plug, ShieldCheck, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useMcpLibraryQuery } from '../../api/queries/mcpLibrary';
import type { CatalogEntry, InstalledServer, McpLibrary, ServerWideServer } from '../../api/queries/mcpLibrary';
import { useTranslation, type TranslateFn } from '../../hooks/useTranslation';
import InstallWizard from './InstallWizard';
import { CatalogCard, CustomServerCard, InstalledCard, ServerWideCard } from './LibraryCards';
import { catalogText, categoryLabel, errorText, policyDescription, policyLabel } from './libraryText';
import { AppHelp } from './AppSupport';
import SetupGuide from './SetupGuide';
import ServerDrawer from './ServerDrawer';
import ServerWideDrawer from './ServerWideDrawer';
import ServerMcpPanel from './server/ServerMcpPanel';
import { useShellProps } from '@/authedApp/useShellProps';
import { DASHED, SECTION_TITLE } from './ui';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { SearchField } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { FilterChip } from '@/ui/FilterChip';

const GRID = 'grid grid-cols-1 @[34rem]/mcplib:grid-cols-2 @[60rem]/mcplib:grid-cols-3 gap-3';

type Wizard = { entry: CatalogEntry | null } | null;
type Open = { kind: 'org'; id: string } | { kind: 'server'; id: string } | null;

function matches(q: string, ...fields: Array<string | null | undefined>) {
    if (!q) return true;
    return fields.some(f => (f || '').toLowerCase().includes(q));
}

/**
 * Settings → Organisation → MCP library.
 *
 * One page for the three things an organisation does with MCP servers: see
 * what its agents can reach, add a server from the library (or by address
 * where the server policy allows it), and decide who uses the servers the
 * server administrator installed for everyone. A server administrator also
 * gets the "Server-wide" tab: those servers and the policy itself.
 *
 * `view` shows one of the two without the tabs and without the page header
 * (the admin dashboard frame draws it): the dashboard's organisation row
 * ('org', where "Change policy" opens the whole-server MCP servers row) and
 * that whole-server row ('server'). Left out: both, as tabs, under the header.
 */
interface McpLibraryPageProps {
    isServerAdmin?: boolean;
    view?: 'org' | 'server';
}

export default function McpLibraryPage({ isServerAdmin: sessionServerAdmin = false, view }: McpLibraryPageProps) {
    const { t } = useTranslation();
    const query = useMcpLibraryQuery({ enabled: view !== 'server' });
    const [tabState, setTab] = useState<'org' | 'server'>('org');
    const tab = view ?? tabState;
    const { onNavigate } = useShellProps({});
    const idPrefix = useId();
    // From the session as well as from the library: a server administrator
    // without an organisation of their own gets no library (the org routes
    // answer 400) but must still reach the policy and the server-wide servers.
    // The server enforces both; this only decides what is shown.
    const isServerAdmin = sessionServerAdmin || !!query.data?.isServerAdmin;

    return (
        <div className="@container/mcplib flex flex-col gap-6">
            {/* In the admin dashboard (a `view`) the page frame draws the title from the rail label. */}
            {!view && <header className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]">
                    <Plug className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <div className="flex-1 min-w-0">
                    <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('mcp_library.title', 'MCP library')}</h2>
                    <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('mcp_setup.library.intro', 'Connect the services your team uses. You choose which actions are available and who can use them.')}
                    </p>
                </div>
            </header>}

            {isServerAdmin && !view && (
                <Tabs
                    value={tab}
                    onChange={setTab}
                    idPrefix={idPrefix}
                    label={t('mcp_library.title', 'MCP library')}
                    items={[
                        { id: 'org', label: t('mcp_library.tab.org', 'Organisation') },
                        { id: 'server', label: t('mcp_library.tab.server', 'Server-wide') },
                    ]}
                />
            )}

            {isServerAdmin && !view ? (
                <div role="tabpanel" id={tabPanelId(idPrefix, tab)} aria-labelledby={tabId(idPrefix, tab)} className="flex flex-col gap-6">
                    {tab === 'server'
                        ? <ServerMcpPanel />
                        : <OrgLibrary query={query} onOpenPolicy={policyOpener(isServerAdmin, view, setTab, onNavigate)} />}
                </div>
            ) : tab === 'server' && view === 'server'
                ? <ServerMcpPanel />
                : <OrgLibrary query={query} onOpenPolicy={policyOpener(isServerAdmin, view, setTab, onNavigate)} />}
        </div>
    );
}

/** "Change policy": the Server-wide tab, or in the dashboard's organisation row the whole-server MCP servers row. */
function policyOpener(isServerAdmin: boolean, view: McpLibraryPageProps['view'], setTab: (tab: 'server') => void, go: ((page: string) => void) | undefined): (() => void) | null {
    if (!isServerAdmin) return null;
    if (!view) return () => setTab('server');
    return go ? () => go('admin/mcp-servers') : null;
}

function OrgLibrary({ query, onOpenPolicy }: { query: ReturnType<typeof useMcpLibraryQuery>; onOpenPolicy: (() => void) | null }) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState<string>('all');
    const [auth, setAuth] = useState<Filters['auth']>('all');
    const [apps, setApps] = useState(false);
    const [wizard, setWizard] = useState<Wizard>(null);
    const [open, setOpen] = useState<Open>(null);

    if (query.isLoading) {
        return (
            <div role="status" className={GRID}>
                {[0, 1, 2].map(i => (
                    <div key={i} className="h-[7.5rem] rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] motion-safe:animate-pulse" />
                ))}
                <span className="sr-only">{t('mcp_library.loading', 'Loading the MCP library…')}</span>
            </div>
        );
    }
    if (query.isError || !query.data) {
        const locked = query.error?.code === 'feature_locked';
        return (
            <div role="alert" className={DASHED}>
                {locked ? <Lock className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" /> : <CloudOff className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />}
                <div className="min-w-0">
                    <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        {locked ? t('mcp_library.locked_title', 'The MCP library is not part of your plan') : t('mcp_library.load_failed', 'The MCP library could not be loaded')}
                    </div>
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {locked ? t('mcp_library.locked_desc', 'Ask your administrator about the Enterprise plan.') : errorText(t, query.error)}
                    </p>
                    {!locked && (
                        <Button variant="secondary" size="sm" className="mt-2" onClick={() => query.refetch()} disabled={query.isFetching}>
                            {t('mcp_library.retry', 'Try again')}
                        </Button>
                    )}
                </div>
            </div>
        );
    }

    const data = query.data;
    const q = search.trim().toLowerCase();
    const { catalogById, installed, serverWideInUse, serverWideIdle, categories, catalog } = services(data, t, { q, category, auth, apps });
    const { policy } = data;
    function lockedReason(e: CatalogEntry): string | null {
        if (e.allowed) return null;
        if (policy.remote === 'off') return t('mcp_library.locked.off', 'Your server administrator has switched off adding MCP servers.');
        if (e.signInAvailable === false) return t('mcp_setup.signin.unavailable', 'Ask your server administrator to set up a public HTTPS address for Bee Flow to enable sign-in.');
        return t('mcp_library.locked.self_hosted', 'Your own instances need your server administrator to allow custom addresses.');
    }

    const openOrg = open?.kind === 'org' ? data.installed.find(s => s.id === open.id) || null : null;
    const openServer = open?.kind === 'server' ? data.serverWide.find(s => s.id === open.id) || null : null;
    const nothingInUse = data.installed.length === 0 && data.serverWide.every(s => s.access.mode === 'nobody');

    return (
        <>
            <div className="flex flex-wrap items-start gap-3 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] px-4 py-3">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[var(--ui-success)]" aria-hidden="true" />
                <div className="flex-1 min-w-[12rem]">
                    <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        {t('mcp_library.policy.line', 'Server policy: {policy}', { policy: policyLabel(t, policy.remote) })}
                    </div>
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{policyDescription(t, policy.remote)}</p>
                </div>
                {onOpenPolicy && (
                    <Button variant="secondary" size="sm" onClick={onOpenPolicy}>{t('mcp_library.policy.change', 'Change policy')}</Button>
                )}
            </div>

            {policy.remote !== 'off' && <SetupGuide topic="choose" choices={data.catalog} onPick={entry => setWizard({ entry })} />}
            <div className="flex items-center gap-1 @[56rem]/mcplib:w-96">
                <SearchField
                    value={search}
                    onChange={setSearch}
                    label={t('mcp_library.search_label', 'Search servers')}
                    placeholder={t('mcp_library.search', 'Search servers…')}
                    wrapperClassName="flex-1"
                />
                {search && <IconButton icon={X} label={t('mcp_library.tools.clear_search', 'Clear the search')} onClick={() => setSearch('')} />}
            </div>

            <section className="flex flex-col gap-3" aria-labelledby="mcplib-in-use">
                <h3 id="mcplib-in-use" className={SECTION_TITLE}>
                    <span>{t('mcp_library.section.in_use', 'In your organisation')}</span>
                </h3>
                {nothingInUse ? (
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        <span>{t('mcp_library.empty_title', 'No MCP servers yet')}</span>
                        {policy.remote !== 'off' && <> · {t('mcp_setup.library.empty', 'Choose a service below. We will guide you through each step.')}</>}
                    </p>
                ) : (installed.length + serverWideInUse.length === 0 ? (
                    <NoMatch onClear={() => setSearch('')} />
                ) : (
                    <div className={GRID}>
                        {installed.map((s: InstalledServer) => (
                            <InstalledCard key={s.id} server={s} catalog={s.catalogId ? catalogById.get(s.catalogId) : null} onOpen={() => setOpen({ kind: 'org', id: s.id })} />
                        ))}
                        {serverWideInUse.map((s: ServerWideServer) => (
                            <ServerWideCard key={s.id} server={s} onOpen={() => setOpen({ kind: 'server', id: s.id })} />
                        ))}
                    </div>
                ))}
            </section>

            {serverWideIdle.length > 0 && (
                <section className="flex flex-col gap-3" aria-labelledby="mcplib-server-wide">
                    <h3 id="mcplib-server-wide" className={SECTION_TITLE}>
                        <span>{t('mcp_library.section.server_wide', 'From your server administrator')}</span>
                        <span className={cx('font-normal text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_library.section.server_wide_hint', 'Switch them on for your organisation')}</span>
                    </h3>
                    <div className={GRID}>
                        {serverWideIdle.map(s => (
                            <ServerWideCard key={s.id} server={s} onOpen={() => setOpen({ kind: 'server', id: s.id })} />
                        ))}
                    </div>
                </section>
            )}

            <section className="flex flex-col gap-3" aria-labelledby="mcplib-add">
                <h3 id="mcplib-add" className={SECTION_TITLE}>
                    <span>{t('mcp_library.section.add', 'Add a server')}</span>
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                    <FilterChip label={t('mcp_setup.filter.apps', 'MCP Apps')} selected={apps} onChange={() => setApps(!apps)} />
                    <FilterChip label={t('mcp_setup.filter.no_key', 'Without a key')} selected={auth === 'none'} onChange={v => setAuth(v ? 'none' : 'all')} />
                    <FilterChip label={t('mcp_setup.filter.signin', 'Sign in with an account')} selected={auth === 'account'} onChange={v => setAuth(v ? 'account' : 'all')} />
                    <span aria-live="polite" className={cx('ml-auto tabular-nums text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('mcp_setup.filter.count', '{shown} of {total}', { shown: catalog.length, total: data.catalog.length })}
                    </span>
                </div>
                {apps && <AppHelp richVisuals={data.richVisuals} />}
                {categories.length > 1 && (
                    <div role="group" aria-label={t('mcp_library.categories', 'Categories')} className="flex flex-wrap gap-1">
                        <FilterChip label={t('mcp_library.category.all', 'All')} selected={category === 'all'} onChange={() => setCategory('all')} />
                        {categories.map(c => (
                            <FilterChip key={c} label={categoryLabel(t, c)} selected={category === c} onChange={() => setCategory(c)} />
                        ))}
                    </div>
                )}
                {catalog.length === 0 && (q || category !== 'all' || apps || auth !== 'all') ? (
                    <NoMatch onClear={() => { setSearch(''); setCategory('all'); setApps(false); setAuth('all'); }} />
                ) : (
                    <div className={GRID}>
                        {catalog.map(e => (
                            <CatalogCard key={e.id} entry={e} lockedReason={lockedReason(e)} onAdd={() => setWizard({ entry: e })} />
                        ))}
                        {policy.allowsCustomUrls && !apps && auth === 'all' && !q && category === 'all' && <CustomServerCard onAdd={() => setWizard({ entry: null })} />}
                    </div>
                )}
                {!policy.allowsCustomUrls && policy.remote !== 'off' && (
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('mcp_library.custom.not_allowed', 'Need a server that is not listed? Your server administrator can allow other addresses.')}
                    </p>
                )}
            </section>

            {wizard && (
                <InstallWizard
                    entry={wizard.entry}
                    richVisuals={data.richVisuals}
                    groups={data.groups}
                    onClose={() => setWizard(null)}
                    onOpenInstalled={(server) => { setWizard(null); setOpen({ kind: 'org', id: server.id }); }}
                />
            )}
            {openOrg && (
                <ServerDrawer
                    key={openOrg.id}
                    server={openOrg}
                    catalog={openOrg.catalogId ? catalogById.get(openOrg.catalogId) || null : null}
                    groups={data.groups}
                    onClose={() => setOpen(null)}
                />
            )}
            {openServer && (
                <ServerWideDrawer key={openServer.id} server={openServer} groups={data.groups} onClose={() => setOpen(null)} />
            )}
        </>
    );
}

function NoMatch({ onClear }: { onClear: () => void }) {
    const { t } = useTranslation();
    return (
        <p className={cx('m-0 flex flex-wrap items-center gap-2 text-[var(--ui-text-muted)]', TEXT_MD)}>
            {t('mcp_library.no_match', 'No server matches.')}
            <Button variant="ghost" size="sm" onClick={onClear}>
                {t('mcp_library.clear_filters', 'Clear the filters')}
            </Button>
        </p>
    );
}

interface Filters {
    q: string;
    category: string;
    auth: 'all' | 'none' | 'account';
    apps: boolean;
}

function viewRank(entry: CatalogEntry) {
    if (entry.appSupport?.kind === 'linked') return 0;
    if (entry.appSupport?.kind === 'documented') return 1;
    return 2;
}

function services(data: McpLibrary, t: TranslateFn, { q, category, auth, apps }: Filters) {
    const catalogById = new Map(data.catalog.map(e => [e.id, e]));
    const installed = data.installed.filter(s => matches(q, s.name, s.host, s.description,
        catalogText(t, s.catalogId, 'description', s.description), (s.hasAppResources || s.tools.some(tl => tl.hasApp)) ? 'MCP Apps' : undefined));
    const serverWideInUse = data.serverWide.filter(s => s.access.mode !== 'nobody' && matches(q, s.name, s.description, s.hasApps ? 'MCP Apps' : undefined));
    const serverWideIdle = data.serverWide.filter(s => s.access.mode === 'nobody' && matches(q, s.name, s.description, s.hasApps ? 'MCP Apps' : undefined));
    const categories = [...new Set(data.catalog.map(e => e.category))];
    const catalog = data.catalog.filter(e => (category === 'all' || e.category === category)
        && (auth === 'all' || (auth === 'none' ? e.authStyle === 'none' : e.signIn)) && (!apps || e.appSupport)
        && matches(q, e.name, e.description, e.host, categoryLabel(t, e.category), catalogText(t, e.id, 'description', e.description), e.appSupport ? 'MCP Apps' : undefined));
    // Start with services for which the linked view itself has been checked.
    if (apps) catalog.sort((a, b) => viewRank(a) - viewRank(b));
    return { catalogById, installed, serverWideInUse, serverWideIdle, categories, catalog };
}
