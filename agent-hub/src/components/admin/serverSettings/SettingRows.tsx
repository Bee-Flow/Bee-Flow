import { useState } from 'react';
import {
    ArrowUpRight, Boxes, Brain, ChartColumn, Check, ChevronRight, Clipboard, CodeXml,
    Database, FileText, Globe, LayoutGrid, MessageSquare, Mic, Play, Plug, RotateCw, Search,
    Server, Settings2, Table2, Workflow, type LucideIcon,
} from 'lucide-react';
import type { ServerSetting } from '@/api/queries/serverSettings';
import useCopyToClipboard from '@/hooks/useCopyToClipboard';
import { useTranslation } from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { type Item, sections } from './catalogue';
import { currentValue, formatValue, inherited, valueSource } from './values';

const icons: Record<string, LucideIcon> = {
    chat: MessageSquare, search: Globe, research: Search, knowledge: Brain, meetings: Mic,
    files: FileText, automations: Workflow, automationTables: Table2, integrations: Plug,
    operations: Server, apps: LayoutGrid, appRuns: Play, appCode: CodeXml, appData: Database,
    warehouse: Boxes, reports: ChartColumn, queries: Search,
};

const destinations: Record<string, string> = {
    providers: '/app/admin/ai-config/providers',
    retrieval: '/app/admin/ai-config/retrieval',
};

const code = 'min-w-0 select-all break-all font-mono text-[var(--ui-text-muted)]';

export function VariableName({ name }: { name: string }) {
    const { t } = useTranslation();
    const { copy, copied } = useCopyToClipboard();
    const [failed, setFailed] = useState(false);
    return (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <code className={cx(code, TEXT_XS, 'flex-1')}>{name}</code>
            {failed && <span role="alert" className={TEXT_XS}>{t('server_settings.copy_failed')}</span>}
            <IconButton icon={copied ? Check : Clipboard} size="sm"
                label={t(copied ? 'server_settings.copied' : 'server_settings.copy', { name })}
                onClick={async () => setFailed(!await copy(name))} />
        </div>
    );
}

function ReferenceIntro({ group }: { group: string }) {
    const { t } = useTranslation();
    return (
        <div className={cx('mb-2 flex flex-wrap items-baseline justify-between gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
            <span>{t('server_settings.reference.' + group)}</span>
            {destinations[group] && (
                <a className="flex items-center gap-1 font-medium text-[var(--ui-text)] underline underline-offset-2" href={destinations[group]}>
                    {t('server_settings.open_admin')}<ArrowUpRight aria-hidden="true" className="size-4" />
                </a>
            )}
        </div>
    );
}

function RowValue({ setting }: { setting: ServerSetting }) {
    const { t, resolvedLocale } = useTranslation();
    const display = (n: number | null) => formatValue(setting, n, t, resolvedLocale);
    return (
        <span className="flex min-w-0 max-w-[42%] flex-col items-end gap-0.5 text-right tabular-nums">
            <span className={cx('font-medium', TEXT_MD)}>{display(currentValue(setting))}</span>
            {setting.pending ? (
                <span className={cx('flex items-center gap-1 text-[var(--ui-warning)]', TEXT_XS)}>
                    <RotateCw aria-hidden="true" className="size-3 shrink-0" />
                    {t('server_settings.after_restart', { value: display(setting.override ?? inherited(setting)) })}
                </span>
            ) : (
                <span className={cx(setting.active === null ? 'text-[var(--ui-text-muted)]' : 'text-[var(--ui-accent-ink)]', TEXT_XS)}>
                    {valueSource(setting, t)}
                </span>
            )}
        </span>
    );
}

type RowsProps = { items: Item[]; edit: (item: Item) => void };

function Row({ item, edit }: Omit<RowsProps, 'items'> & { item: Item }) {
    const { t } = useTranslation();
    if (!item.setting) return (
        <li className="px-4 py-2">
            {item.title !== item.name && <span className={cx('font-medium', TEXT_SM)}>{item.title}</span>}
            <VariableName name={item.name} />
        </li>
    );
    return (
        <li>
            <button type="button" onClick={() => edit(item)} aria-haspopup="dialog"
                className={cx('flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-[var(--ui-bg-hover)] sm:px-4', FOCUS_RING_INSET)}>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={cx('font-medium [overflow-wrap:anywhere]', TEXT_MD)}>{item.title}</span>
                    {item.detail && <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{item.detail}</span>}
                </span>
                <RowValue setting={item.setting} />
                <ChevronRight className="size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                <span className="sr-only">{t('server_settings.edit')}</span>
            </button>
        </li>
    );
}

export function TopicPicker({ items, select }: { items: Item[]; select: (group: string) => void }) {
    const { t, resolvedLocale } = useTranslation();
    const groups = sections(items).map(([id]) => ({ id, label: t('server_settings.group.' + id, id) }));
    groups.sort((a, b) => a.label.localeCompare(b.label, resolvedLocale));
    return (
        <div className="@container">
            <h2 className={cx('mb-2.5 font-semibold', TEXT_MD)}>{t('server_settings.pick_topic')}</h2>
            <div className="grid gap-x-6 @[36rem]:grid-cols-2">
                {groups.map(({ id, label }) => {
                    const Icon = icons[id] ?? Server;
                    return (
                        <button key={id} type="button" onClick={() => select(id)}
                            className={cx('flex items-center gap-3 border-b border-[var(--ui-border)] px-2 py-3 text-left hover:bg-[var(--ui-bg-hover)]',
                                TEXT_MD, FOCUS_RING_INSET)}>
                            <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-muted)]" />
                            <span className="flex-1">{label}</span>
                            <ChevronRight className="size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

export function SettingRows({ items, edit }: RowsProps) {
    const { t } = useTranslation();
    return sections(items).map(([group, rows]) => {
        const Icon = icons[group] ?? Settings2;
        return (
            <section key={group} aria-labelledby={'server-settings-' + group}>
                <h2 id={'server-settings-' + group} className={cx('mb-2.5 flex items-center gap-2 font-semibold', TEXT_MD)}>
                    <Icon aria-hidden="true" className="size-4 text-[var(--ui-text-muted)]" />
                    {t('server_settings.group.' + group, group)}
                </h2>
                {!rows[0].setting && <ReferenceIntro group={group} />}
                <ul className="m-0 list-none divide-y divide-[var(--ui-border)] overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0">
                    {rows.map(item => <Row key={item.name} item={item} edit={edit} />)}
                </ul>
            </section>
        );
    });
}
