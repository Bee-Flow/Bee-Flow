import { useState } from 'react';
import { Table2 } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Checkbox, SearchField } from '@/ui/fields';
import useAppTables, { type AppTable } from '../bi/useAppTables';
import { useEditorChrome } from '../editor/EditorChromeContext';

// The same limit the runtime and publisher apply (componentSpecs/aiLookupTablesField.js).
const MAX_TABLES = 4;
interface Props {
    selected: string[] | undefined;
    onChange: (ids: string[] | undefined) => void;
    disabled: boolean;
}

interface Options extends Props {
    tables: AppTable[];
    pending?: boolean;
    failed?: boolean;
}

/** The server names the eligible tables. Preserve unknown references until explicitly removed. */
export function TableOptions({ tables, pending, failed, disabled, selected = [], onChange }: Options) {
    const { t } = useTranslation();
    const [query, search] = useState('');
    const eligible = tables.filter((table) => table.aiLookupEligible === true);
    const match = eligible.length > 6 ? query.trim().toLocaleLowerCase() : '';
    const included = new Set(selected);
    const available = eligible.filter((table) => !included.has(table.id) && !included.has(table.key) &&
        (!match || [table.name, table.key].some((s) => s?.toLocaleLowerCase().includes(match))));
    const choices = [
        ...Array.from(included, (id) => ({ id, table: eligible.find((row) => row.id === id || row.key === id) })),
        ...available.map((table) => ({ id: table.id, table })),
    ];
    const toggle = (id: string) => {
        if (!included.has(id) && selected.length >= MAX_TABLES) return;
        const next = included.has(id) ? selected.filter((value) => value !== id) : [...selected, id];
        onChange(next.length > 0 ? next : undefined);
    };
    return (
        <fieldset className="min-w-0 space-y-2" disabled={disabled} data-testid="ai-lookup-tables">
            <legend className="text-sm font-medium">{t('studio_workspace.lookup_title', 'Tables this AI action can search')}</legend>
            <p className="text-xs leading-5 text-[var(--text-secondary)]">
                {t('studio_workspace.lookup_hint', 'The model can receive matching rows within the viewer’s access. Raw and model tables are excluded.')}
            </p>
            {eligible.length > 6 && <SearchField value={query} onChange={search} label={t('studio_workspace.lookup_find', 'Find an app table')} />}
            <div className="flex items-center justify-between gap-1 text-xs text-[var(--text-secondary)]" role="status">
                <span>{t('studio_workspace.lookup_count', '{n} of {total} tables selected', { n: selected.length, total: MAX_TABLES })}</span>
                <Table2 size={14} aria-hidden />
            </div>
            {pending ? <p className="text-xs">{t('studio_workspace.lookup_loading', 'Loading tables…')}</p> : null}
            {failed ? <p className="text-xs" role="alert">{t('studio_workspace.lookup_failed', 'Could not load eligible tables. Existing choices are preserved.')}</p> : null}
            {!failed && !pending && !choices.length && <p className="text-xs">{t('studio_workspace.lookup_empty', 'No eligible app tables found.')}</p>}
            {choices.length > 0 && <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border border-[var(--ui-border)] p-1">
                {choices.map(({ id, table }) => (
                    <label className="flex min-w-0 items-center gap-2 rounded-md p-1.5 text-xs hover:bg-[var(--bg-tertiary)]" key={id}>
                        <Checkbox checked={included.has(id)} disabled={disabled || (!included.has(id) && selected.length >= MAX_TABLES)} onChange={() => toggle(id)} />
                        <span className="min-w-0 break-all">{table?.name || table?.key || id}</span>
                        {!table && !pending && !failed && <span className="text-[var(--text-secondary)]">{t('studio_workspace.lookup_invalid', 'Unavailable · remove')}</span>}
                    </label>
                ))}
            </div>}
        </fieldset>
    );
}

function TableQuery({ appId, ...props }: Props & { appId: string }) {
    const { tables, isLoading, isError } = useAppTables(appId);
    return <TableOptions {...props} tables={tables} pending={isLoading} failed={isError} />;
}

export default function AiLookupTables(props: Props) {
    const appId = useEditorChrome()?.appId;
    if (!appId) return props.selected?.length ? <TableOptions tables={[]} {...props} failed /> : null;
    return <TableQuery appId={appId} {...props} />;
}
