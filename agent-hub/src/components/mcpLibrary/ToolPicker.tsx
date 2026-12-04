import { Eye, PencilLine, ShieldAlert, X } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { McpTool } from '../../api/queries/mcpLibrary';
import { useTranslation } from '../../hooks/useTranslation';
import { nOf } from '../admin/Studio/KnowledgeStudio/plural';
import { CHIP, CHIP_ERROR, CHIP_INFO } from './ui';
import { Button } from '@/ui/Button';
import { Checkbox, SearchField } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

interface ToolPickerProps {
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
 * server's own claim, so the picker shows them and never decides on them.
 */
export default function ToolPicker({ tools, selected, onChange, disabled = false, newTools = [] }: ToolPickerProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const listId = useId();
    const chosen = useMemo(() => new Set(selected), [selected]);
    const fresh = useMemo(() => new Set(newTools), [newTools]);
    const readOnlyNames = tools.filter(tl => tl.readOnly === true).map(tl => tl.name);

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return tools;
        return tools.filter(tl => tl.name.toLowerCase().includes(q) || tl.description.toLowerCase().includes(q));
    }, [tools, query]);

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
                <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onChange(tools.map(tl => tl.name))}>
                    {t('mcp_library.tools.all', 'All')}
                </Button>
                {readOnlyNames.length > 0 && (
                    <Button variant="ghost" size="sm" icon={Eye} disabled={disabled} onClick={() => onChange(readOnlyNames)}>
                        {t('mcp_library.tools.read_only_only', 'Only read-only')}
                    </Button>
                )}
                <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onChange([])}>
                    {t('mcp_library.tools.none', 'None')}
                </Button>
            </div>

            {tools.length > 8 && (
                <div className="flex items-center gap-1">
                    <SearchField
                        value={query}
                        onChange={setQuery}
                        label={t('mcp_library.tools.search_label', 'Search tools')}
                        placeholder={t('mcp_library.tools.search', 'Search tools…')}
                        aria-controls={listId}
                        wrapperClassName="flex-1"
                    />
                    {query && <IconButton icon={X} label={t('mcp_library.tools.clear_search', 'Clear the search')} onClick={() => setQuery('')} />}
                </div>
            )}

            <ul id={listId} className="custom-scrollbar m-0 flex max-h-[22rem] list-none flex-col divide-y divide-[var(--ui-border)] overflow-y-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0">
                {shown.map((tl, i) => {
                    const on = chosen.has(tl.name);
                    return (
                        <li key={tl.name}>
                            <label className={cx('flex items-start gap-3 px-3 py-2.5 transition-colors', disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:bg-[var(--ui-bg-hover)]')}>
                                <Checkbox
                                    aria-label={tl.name}
                                    aria-describedby={tl.description ? `${listId}-d${i}` : undefined}
                                    className="mt-0.5"
                                    checked={on}
                                    disabled={disabled}
                                    onChange={() => toggle(tl.name)}
                                />
                                <span className="flex-1 min-w-0">
                                    <span className="flex flex-wrap items-center gap-1.5">
                                        <code className={cx('break-all font-semibold text-[var(--ui-text)]', TEXT_SM)}>{tl.name}</code>
                                        {fresh.has(tl.name) && <span className={CHIP_INFO}>{t('mcp_library.tools.new', 'New')}</span>}
                                        {tl.destructive === true ? (
                                            <span className={CHIP_ERROR}><ShieldAlert size={11} aria-hidden="true" />{t('mcp_library.tools.destructive', 'Can delete data')}</span>
                                        ) : tl.readOnly === true ? (
                                            <span className={CHIP}><Eye size={11} aria-hidden="true" />{t('mcp_library.tools.read_only', 'Read-only')}</span>
                                        ) : tl.readOnly === false ? (
                                            <span className={CHIP}><PencilLine size={11} aria-hidden="true" />{t('mcp_library.tools.changes', 'Can change data')}</span>
                                        ) : null}
                                    </span>
                                    {tl.description && (
                                        <span id={`${listId}-d${i}`} className={cx('mt-0.5 line-clamp-2 block text-[var(--ui-text-muted)]', TEXT_SM)}>{tl.description}</span>
                                    )}
                                </span>
                            </label>
                        </li>
                    );
                })}
                {shown.length === 0 && (
                    <li className={cx('flex flex-wrap items-center gap-2 px-3 py-3 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('mcp_library.tools.no_match', 'No tool matches.')}
                        <Button variant="ghost" size="sm" onClick={() => setQuery('')}>
                            {t('mcp_library.tools.clear_search', 'Clear the search')}
                        </Button>
                    </li>
                )}
            </ul>
            {tools.some(tl => tl.readOnly === null) && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {nOf(t, 'mcp_library.tools.unlabelled', tools.filter(tl => tl.readOnly === null).length,
                        '{count} tool does not say whether it changes data. Leave it off if you are unsure.',
                        '{count} tools do not say whether they change data. Leave them off if you are unsure.')}
                </p>
            )}
        </div>
    );
}
