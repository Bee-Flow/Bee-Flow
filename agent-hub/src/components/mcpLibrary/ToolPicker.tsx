import { Eye, PencilLine, ShieldAlert, X } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { McpTool } from '../../api/queries/mcpLibrary';
import { useTranslation } from '../../hooks/useTranslation';
import { nOf } from '../admin/Studio/KnowledgeStudio/plural';
import { CHIP, CHIP_ERROR, CHIP_INFO, CHIP_WARNING } from './ui';
import { isReadOnly } from './libraryText';
import { actionTitle } from './actionTitle';
import { AppBadge } from './AppSupport';
import { FilterChip } from '@/ui/FilterChip';
import { Button } from '@/ui/Button';
import { Checkbox, SearchField } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

interface ToolPickerProps {
    catalogId?: string | null;
    tools: McpTool[];
    selected: string[];
    onChange: (next: string[]) => void;
    disabled?: boolean;
    /** Tools the server added since the last look — marked "New". */
    newTools?: string[];
}

/**
 * Which tools agents get. Every tool is a checkbox with what the server says
 * it does, and whether the server says it only reads. Those hints are the
 * server's own claim. The administrator reviews the selection before saving.
 */
export default function ToolPicker({ catalogId, tools, selected, onChange, disabled = false, newTools = [] }: ToolPickerProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [apps, setApps] = useState(false);
    const listId = useId();
    const chosen = useMemo(() => new Set(selected), [selected]);
    const fresh = useMemo(() => new Set(newTools), [newTools]);
    const readOnlyNames = tools.filter(isReadOnly).map(tl => tl.name);

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return tools.filter(tl => (!apps || tl.hasApp) && (!q || tl.name.toLowerCase().includes(q)
            || actionTitle(t, catalogId, tl)?.toLowerCase().includes(q) || tl.description.toLowerCase().includes(q)));
    }, [tools, query, apps, t, catalogId]);

    // Applying a filter must never select an invisible action. Keep the
    // existing state of anything outside the current view.
    const filtered = shown.length !== tools.length;
    const applyShown = (include: (tool: McpTool) => boolean) => {
        const visible = new Set(shown.map(tl => tl.name));
        onChange(tools.filter(tl => visible.has(tl.name) ? include(tl) : chosen.has(tl.name)).map(tl => tl.name));
    };

    const toggle = (name: string) => {
        const next = new Set(chosen);
        if (next.has(name)) next.delete(name); else next.add(name);
        onChange(tools.map(tl => tl.name).filter(n => next.has(n)));
    };

    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
                <span className={cx('tabular-nums text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('mcp_library.tools.selected', '{selected} of {total} switched on', { selected: chosen.size, total: tools.length })}
                </span>
                <span className="flex-1" />
                {tools.some(tool => tool.hasApp) && (
                    <FilterChip label={t('mcp_setup.filter.apps', 'MCP Apps')} selected={apps} onChange={() => setApps(!apps)} />
                )}
                <BulkButtons filtered={filtered} disabled={disabled || !shown.length} hasRead={shown.some(isReadOnly)} applyShown={applyShown} />
            </div>

            {chosen.size === 0 && readOnlyNames.length === 0 && tools.length > 0 && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_setup.check.unknown', 'The provider has not marked any action as read-only. Check the descriptions and choose what you need.')}</p>
            )}
            {tools.length > 8 && (
                <div className="flex items-center gap-1">
                    <SearchField
                        value={query}
                        onChange={setQuery}
                        label={t('mcp_setup.tools.search_label', 'Search actions')}
                        placeholder={t('mcp_setup.tools.search', 'Search actions…')}
                        aria-controls={listId}
                        wrapperClassName="flex-1"
                    />
                    {query && <IconButton icon={X} label={t('mcp_library.tools.clear_search', 'Clear the search')} onClick={() => setQuery('')} />}
                </div>
            )}

            <ul id={listId} className="custom-scrollbar m-0 flex max-h-[22rem] list-none flex-col divide-y divide-[var(--ui-border)] overflow-y-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0">
                {shown.map((tl, i) => {
                    const on = chosen.has(tl.name);
                    const title = actionTitle(t, catalogId, tl);
                    return (
                        <li key={tl.name}>
                            <label className={cx('flex items-start gap-3 px-3 py-2.5 transition-colors', disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:bg-[var(--ui-bg-hover)]')}>
                                <Checkbox
                                    aria-label={title || tl.name}
                                    aria-describedby={tl.description ? `${listId}-d${i}` : undefined}
                                    className="mt-0.5"
                                    checked={on}
                                    disabled={disabled}
                                    onChange={() => toggle(tl.name)}
                                />
                                <span className="flex-1 min-w-0">
                                    <span className="flex flex-wrap items-center gap-1.5">
                                        {title && <strong className={cx('break-words text-[var(--ui-text)]', TEXT_MD)}>{title}</strong>}
                                        <code className={cx('break-all', title ? 'text-[var(--ui-text-muted)]' : 'font-semibold text-[var(--ui-text)]', TEXT_SM)}>{tl.name}</code>
                                        {fresh.has(tl.name) && <span className={CHIP_INFO}>{t('mcp_library.tools.new', 'New')}</span>}
                                        {tl.hasApp && <AppBadge detected="tool" />}
                                        {tl.destructive === true ? (
                                            <span className={CHIP_ERROR}><ShieldAlert size={11} aria-hidden="true" />{t('mcp_library.tools.destructive', 'Can delete data')}</span>
                                        ) : tl.readOnly === true ? (
                                            <span className={CHIP}><Eye size={11} aria-hidden="true" />{t('mcp_library.tools.read_only', 'Read-only')}</span>
                                        ) : tl.readOnly === false ? (
                                            <span className={CHIP}><PencilLine size={11} aria-hidden="true" />{t('mcp_library.tools.changes', 'Can change data')}</span>
                                        ) : <span className={CHIP_WARNING}>{t('mcp_setup.tools.unknown', 'Permissions unknown')}</span>}
                                    </span>
                                    {tl.description && (
                                        <span id={`${listId}-d${i}`} className={cx('mt-0.5 block break-words text-[var(--ui-text-muted)]', TEXT_SM)}>{tl.description}</span>
                                    )}
                                </span>
                            </label>
                        </li>
                    );
                })}
                {shown.length === 0 && (
                    <li className={cx('flex flex-wrap items-center gap-2 px-3 py-3 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('mcp_setup.tools.no_match', 'No action matches.')}
                        <Button variant="ghost" size="sm" onClick={() => { setQuery(''); setApps(false); }}>
                            {t('mcp_library.tools.clear_search', 'Clear the search')}
                        </Button>
                    </li>
                )}
            </ul>
            {tools.some(tl => tl.readOnly === null) && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {nOf(t, 'mcp_setup.tools.unlabelled', tools.filter(tl => tl.readOnly === null).length,
                        '{count} action does not say whether it changes data. Leave it off if you are unsure.',
                        '{count} actions do not say whether they change data. Leave them off if you are unsure.')}
                </p>
            )}
        </div>
    );
}


interface BulkProps {
    filtered: boolean;
    disabled: boolean;
    hasRead: boolean;
    applyShown: (include: (tool: McpTool) => boolean) => void;
}

function BulkButtons({ filtered, disabled, hasRead, applyShown }: BulkProps) {
    const { t } = useTranslation();
    return (
        <>
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => applyShown(() => true)}>
                {filtered ? t('mcp_setup.tools.all', 'All shown') : t('mcp_library.tools.all', 'All')}
            </Button>
            {hasRead && (
                <Button variant="ghost" size="sm" icon={Eye} disabled={disabled} onClick={() => applyShown(isReadOnly)}>
                    {filtered ? t('mcp_setup.tools.read', 'Read-only in this list') : t('mcp_setup.tools.select_read', 'Select read-only')}
                </Button>
            )}
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => applyShown(() => false)}>
                {filtered ? t('mcp_setup.tools.clear', 'Clear shown') : t('mcp_library.tools.none', 'None')}
            </Button>
        </>
    );
}
