/**
 * The first step of "Add a source": the kind and where the rows come from. A web address with its
 * saved connection and pages; an integration picked from the ones the person has connected, with
 * one of its actions that list rows, by name (never a tool id to type); or a file uploaded here.
 */
import useTranslation from '@/hooks/useTranslation';
import { Checkbox, Select, TextField } from '@/ui/fields';
import { useId } from 'react';
import { UploadCloud } from 'lucide-react';
import { chooseSource } from './sourceWizardModel';
import { sourceChoices } from './ConnectionLibrary';
import { refusalText } from './sourcesModel';
import type { WarehouseApi } from '@/api/studioWarehouse';
import Labeled from './Labeled';
import type { PagingKind, WizardState } from './sourceWizardModel';
import { DatabaseFields, PushFields } from './SourceWizardDatabase';
import { useWarehouseConnections, useWarehouseIntegrations } from './warehouseQueries';

type T = ReturnType<typeof useTranslation>['t'];
type Set = (fn: (s: WizardState) => WizardState) => void;

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const FILE_ACCEPT = '.csv,.xlsx,.xls,.ods,.json';

interface KindProps { api: WarehouseApi; appId: string; state: WizardState; set: Set; onFile: (f: File) => Promise<void>; busy: boolean; t: T }

export default function KindStep({ api, appId, state: s, set, onFile, busy, t }: KindProps) {
    const group = useId();
    const choices = sourceChoices(t);
    return (
        <>
            <fieldset disabled={busy} className="studio-wizard-kinds">
                <legend className="sr-only">{t('studio_warehouse.wizard.kind.label', 'Kind of source')}</legend>
                {choices.map(({ id, title, icon: Icon }) => (
                    <label key={id} data-selected={id === s.kind}>
                        <input type="radio" name={group} value={id} aria-label={title} className="sr-only"
                            checked={id === s.kind} onChange={() => set((x) => chooseSource(x, id))} />
                        <Icon size={20} aria-hidden />
                        <span>{title}</span>
                    </label>
                ))}
            </fieldset>
            <p className="text-sm text-[var(--text-secondary)]">{choices.find((c) => c.id === s.kind)?.note}</p>
            <Labeled label={t('studio_warehouse.wizard.name', 'Name')}>{(id) => <TextField id={id} value={s.name} onChange={(e) => { const name = e.target.value; set((x) => ({ ...x, name })); }} />}</Labeled>
            {s.kind === 'rest' ? <RestFields api={api} appId={appId} state={s} set={set} t={t} /> : null}
            {s.kind === 'integration_tool' ? <IntegrationFields api={api} appId={appId} state={s} set={set} t={t} /> : null}
            {s.kind === 'file' ? <FileFields state={s} set={set} onFile={onFile} busy={busy} t={t} /> : null}
            {s.kind === 'database' ? <DatabaseFields api={api} appId={appId} state={s} set={set} t={t} /> : null}
            {s.kind === 'push' ? <PushFields state={s} set={set} t={t} /> : null}
        </>
    );
}

/** An integration the person has connected, and one of its actions that list rows; the rows' place in the answer comes with the action. */
function IntegrationFields({ api, appId, state: s, set, t }: { api: WarehouseApi; appId: string; state: WizardState; set: Set; t: T }) {
    const q = useWarehouseIntegrations(api, appId, true);
    const integrations = q.data?.integrations ?? [];
    const chosen = integrations.find((i) => i.id === s.integration.integrationId);
    const setIntegration = (integrationId: string) => set((x) => ({ ...x, integration: { integrationId, tool: '', rowsPath: '' } }));
    const setTool = (tool: string) => {
        const rowsPath = chosen?.tools.find((x) => x.name === tool)?.rowsPath ?? '';
        set((x) => ({ ...x, integration: { ...x.integration, tool, rowsPath } }));
    };
    if (q.isError) return <p className={MUTED} role="alert">{refusalText(q.error, t)}</p>;
    if (q.isSuccess && !integrations.length) return <p className={MUTED} role="status">{t('studio_warehouse.wizard.no_integrations', 'You have no integration connected yet. Connect one in Settings → Integrations, then come back here.')}</p>;
    return (
        <>
            <Labeled label={t('studio_warehouse.wizard.integration', 'Integration')}>{(id) => (
                <Select id={id} value={s.integration.integrationId} onChange={(e) => setIntegration(e.target.value)}>
                    <option value="">{t('studio_warehouse.wizard.choose', 'Choose…')}</option>
                    {integrations.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                </Select>
            )}</Labeled>
            {chosen && !chosen.tools.length ? <p className={MUTED} role="status">{t('studio_warehouse.wizard.no_list_tool', '{name} has no action that lists rows, so it cannot be a source.', { name: chosen.label })}</p> : null}
            {chosen?.tools.length ? (
                <Labeled label={t('studio_warehouse.wizard.tool', 'Action that lists the rows')}>{(id) => (
                    <Select id={id} value={s.integration.tool} onChange={(e) => setTool(e.target.value)}>
                        <option value="">{t('studio_warehouse.wizard.choose', 'Choose…')}</option>
                        {chosen.tools.map((x) => <option key={x.name} value={x.name}>{x.label}</option>)}
                    </Select>
                )}</Labeled>
            ) : null}
        </>
    );
}

/** A web address: where the rows are, the saved connection, and how it answers in pages. */
function RestFields({ api, appId, state: s, set, t }: { api: WarehouseApi; appId: string; state: WizardState; set: Set; t: T }) {
    const conns = useWarehouseConnections(api, appId, true);
    const setRest = (patch: Partial<WizardState['rest']>) => set((x) => ({ ...x, rest: { ...x.rest, ...patch } }));
    return (
        <>
            <Labeled label={t('studio_warehouse.wizard.url', 'Address of the rows')}>{(id) => <TextField id={id} value={s.rest.url} placeholder="https://" onChange={(e) => setRest({ url: e.target.value })} />}</Labeled>
            <Labeled label={t('studio_warehouse.wizard.rows_path', 'Where the rows are in the answer (optional)')}>{(id) => <TextField id={id} value={s.rest.rowsPath} placeholder="data.items" onChange={(e) => setRest({ rowsPath: e.target.value })} />}</Labeled>
            <Labeled label={t('studio_warehouse.wizard.connection', 'Saved connection')}>{(id) => (
                <Select id={id} value={s.rest.credentialProvider} onChange={(e) => setRest({ credentialProvider: e.target.value })}>
                    <option value="">{t('studio_warehouse.wizard.no_connection', 'None (a public address)')}</option>
                    {(conns.data?.connections ?? []).map((c) => <option key={c.provider} value={c.provider}>{c.provider}</option>)}
                </Select>
            )}</Labeled>
            {conns.isError ? <p role="alert" className={MUTED}>{refusalText(conns.error, t)}</p> : null}
            <p className={MUTED}>{t('studio_warehouse.wizard.credentials_note', 'Passwords and keys stay in Settings → Connections; the source only names the connection.')}</p>
            <PagingFields state={s} set={set} t={t} />
        </>
    );
}

function PagingFields({ state: s, set, t }: { state: WizardState; set: Set; t: T }) {
    const pagings = [
        { id: '' as const, label: t('studio_warehouse.wizard.paging.none', 'Everything on one page') },
        { id: 'offset' as const, label: t('studio_warehouse.wizard.paging.offset', 'Number of rows to skip') },
        { id: 'page' as const, label: t('studio_warehouse.wizard.paging.page', 'Page number') },
        { id: 'cursor' as const, label: t('studio_warehouse.wizard.paging.cursor', 'A code for the next page') },
        { id: 'link' as const, label: t('studio_warehouse.wizard.paging.link', 'A link to the next page') },
    ];
    const setPaging = (patch: Partial<WizardState['paging']>) => set((x) => ({ ...x, paging: { ...x.paging, ...patch } }));
    const param = s.paging.param || 'page';
    return (
        <>
            <Labeled label={t('studio_warehouse.wizard.paging.label', 'Pages')}>{(id) => (
                <Select id={id} value={s.paging.kind} onChange={(e) => setPaging({ kind: e.target.value as PagingKind })}>
                    {pagings.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </Select>
            )}</Labeled>
            {s.paging.kind ? (
                <>
                    <Labeled label={t('studio_warehouse.wizard.paging.param', 'Name of the part of the address that holds the page')}>{(id) => <TextField id={id} value={s.paging.param} placeholder="page" onChange={(e) => setPaging({ param: e.target.value })} />}</Labeled>
                    <p className={MUTED}>{t('studio_warehouse.wizard.paging.param_note', 'Put it in braces in the address where the page goes, for example {example}.', { example: `?${param}={${param}}` })}</p>
                    {s.paging.kind === 'cursor' || s.paging.kind === 'link'
                        ? <Labeled label={t('studio_warehouse.wizard.paging.path', 'Where the next page is in the answer')}>{(id) => <TextField id={id} value={s.paging.path} placeholder="meta.next" onChange={(e) => setPaging({ path: e.target.value })} />}</Labeled>
                        : <Labeled label={t('studio_warehouse.wizard.paging.size', 'Rows per page (optional)')}>{(id) => <TextField id={id} value={s.paging.pageSize} inputMode="numeric" onChange={(e) => setPaging({ pageSize: e.target.value })} />}</Labeled>}
                </>
            ) : null}
        </>
    );
}

/** A file: upload it here, and say where its table starts. */
function FileFields({ state: s, set, onFile, busy, t }: { state: WizardState; set: Set; onFile: (f: File) => Promise<void>; busy: boolean; t: T }) {
    const setFile = (patch: Partial<WizardState['file']>) => set((x) => ({ ...x, file: { ...x.file, ...patch } }));
    const spreadsheet = s.file.format === 'xlsx' || s.file.format === 'xls' || s.file.format === 'ods';
    return (
        <>
            <Labeled label={t('studio_warehouse.wizard.file', 'File (CSV, Excel, OpenDocument or JSON)')}>{(id) => (
                <div className="studio-wizard-file">
                    <UploadCloud size={25} aria-hidden />
                    <strong>{t('studio_workspace.drop_file', 'Drop a file here or choose a file')}</strong>
                    <input id={id} type="file" accept={FILE_ACCEPT} disabled={busy} onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void onFile(file);
                        e.target.value = '';
                    }} />
                </div>
            )}</Labeled>
            {s.file.fileName ? <p className={MUTED}>{t('studio_warehouse.wizard.file_stored', 'Uploaded: {name}', { name: s.file.fileName })}</p> : null}
            <Labeled label={t('studio_warehouse.wizard.skip_rows', 'Rows to skip above the table')}>{(id) => (
                <TextField id={id} value={String(s.file.skipRows)} inputMode="numeric" onChange={(e) => { const n = Number(e.target.value); setFile({ skipRows: Number.isInteger(n) && n >= 0 ? Math.min(n, 1000) : 0 }); }} />
            )}</Labeled>
            {spreadsheet ? <Labeled label={t('studio_warehouse.wizard.sheet', 'Sheet (name or number; the first when empty)')}>{(id) => <TextField id={id} value={s.file.sheet} onChange={(e) => setFile({ sheet: e.target.value })} />}</Labeled> : null}
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <Checkbox checked={s.file.headerRow === 1} onChange={(e) => setFile({ headerRow: e.target.checked ? 1 : 0 })} />
                {t('studio_warehouse.wizard.header_row', 'The first row names the columns')}
            </label>
        </>
    );
}
