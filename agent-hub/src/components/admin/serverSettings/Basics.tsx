import {
    Cable, Globe, PanelsTopLeft, Workflow,
    FileText, Files, Images, LayoutTemplate, MessageSquare, Mic, RotateCcw, RotateCw, SlidersHorizontal, Undo2,
} from 'lucide-react';
import { type TranslateFn, useTranslation } from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { Switch } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { type BasicChoice, type BasicId } from './basicChoices';
import type { BasicState } from './useBasicSettings';
import { formatValue } from './values';
import { ReviewBar } from './ReviewBar';

const symbols = {
    mcpIntegrations: Cable, mcpStudio: PanelsTopLeft, mcpAutomations: Workflow, mcpCms: Globe,
    notes: Mic, templates: LayoutTemplate, paper: FileText, files: Files, chat: MessageSquare, search: Images,
};

interface Props {
    state: BasicState;
    details?: (choice: BasicChoice) => void;
}

function summary(choice: BasicChoice, active: boolean, t: TranslateFn, locale: string) {
    const values = active ? choice.active : choice.values;
    if (values.includes(null)) return t('server_settings.basic.unknown');
    const [a, b, c] = values.map((value, i) => formatValue(choice.rows[i], value, t, locale));
    if (choice.rows.length === 1) return active ? a : t('server_settings.basic.hint.' + choice.id);
    if (choice.id === 'search') {
        if (values[0] === 0) return t(values[1] ? 'server_settings.basic.icons_only' : 'server_settings.basic.text_only');
        return t(values[1] ? 'server_settings.basic.with_icons' : 'server_settings.basic.no_icons', { count: a });
    }
    return t('server_settings.basic.hint.' + choice.id, { a, b, c });
}

function Choose({ choice, name, state }: { choice: BasicChoice; name: string; state: BasicState }) {
    const { t } = useTranslation();
    const update = (id: string) => state.choose(choice.id, id);
    if (choice.rows[0].kind === 'switch' && choice.selected) return (
        <Switch label={name} checked={choice.selected === 'on'} onChange={on => update(on ? 'on' : 'off')} disabled={state.busy} />
    );
    return <SegmentedControl label={name} value={choice.selected ?? ''} onChange={update} disabled={state.busy}
        options={choice.options.map(({ id }) => ({ id, label: t('server_settings.option.' + id) }))} />;
}

function BasicRow({ choice, state, details }: Props & { choice: BasicChoice }) {
    const { t, resolvedLocale } = useTranslation();
    const { id, rows, changes } = choice;
    const Icon = symbols[id];
    const name = t('server_settings.basic.name.' + id);
    const changed = changes.length > 0;
    const reset = rows.some(row => row.override !== null);
    const pending = rows.some(row => row.pending);
    const stacked = rows.length > 1 || id === 'paper';
    return (
        <li className={cx('flex items-center justify-between gap-3 px-4 py-3.5',
            stacked && 'flex-col items-stretch @[38rem]:flex-row @[38rem]:items-center',
            changed && 'bg-[var(--ui-bg-selected)]')}>
            <div className="flex min-w-0 flex-1 items-start gap-3">
                <Icon className="mt-0.5 size-[18px] shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className={cx('font-medium', TEXT_MD)}>{name}</span>
                        {!choice.selected && <span className={cx('text-[var(--ui-accent-ink)]', TEXT_XS)}>
                            {t('server_settings.basic.custom')}
                        </span>}
                        {choice.restoring && <span className={cx('text-[var(--ui-accent-ink)]', TEXT_XS)}>
                            {t('server_settings.basic.restoring')}
                        </span>}
                    </div>
                    <p className={cx('text-[var(--ui-text-muted)] tabular-nums', TEXT_SM)} aria-live="polite">
                        {summary(choice, false, t, resolvedLocale)}
                    </p>
                    {pending && !changed && <p className={cx('flex items-start gap-1 text-[var(--ui-warning)]', TEXT_SM)}>
                        <RotateCw aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                        {t('server_settings.basic.active', { value: summary(choice, true, t, resolvedLocale) })}
                    </p>}
                </div>
            </div>
            <div className={cx('flex min-w-0 items-center gap-2', stacked && 'flex-wrap @[38rem]:justify-end')}>
                {(changed || reset) && <IconButton size="sm" icon={changed ? Undo2 : RotateCcw} disabled={state.busy}
                    label={t(changed ? 'server_settings.basic.undo' : 'server_settings.basic.restore', { name })}
                    onClick={() => state.choose(id, changed ? 'undo' : 'reset')} />}
                <Choose choice={choice} state={state} name={name} />
                {rows.length > 1 && details && <IconButton size="sm" label={t('server_settings.basic.details', { name })}
                    icon={SlidersHorizontal} disabled={state.busy} onClick={() => details(choice)} />}
            </div>
        </li>
    );
}

export function ChoiceList({ controls, ...props }: Props & { controls: BasicChoice[] }) {
    return (
        <ul className="m-0 list-none divide-y divide-[var(--ui-border)] overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0">
            {controls.map(c => <BasicRow key={c.id} choice={c} {...props} />)}
        </ul>
    );
}

const sections: { name: string; ids: BasicId[] }[] = [
    { name: 'workspace', ids: ['notes', 'templates', 'paper'] },
    { name: 'usage', ids: ['files', 'chat', 'search'] },
];

export function Basics(props: Props) {
    const { t } = useTranslation();
    return (
        <div className="@container flex min-w-0 flex-col gap-6">
            {sections.map(({ name, ids }) => {
                const controls = props.state.choices.filter(c => ids.includes(c.id));
                if (!controls.length) return null;
                return (
                    <section key={name} aria-labelledby={'basic-' + name}>
                        <h2 className={cx('mb-2.5 font-semibold', TEXT_MD)} id={'basic-' + name}>
                            {t('server_settings.basic.' + name)}
                        </h2>
                        <ChoiceList controls={controls} {...props} />
                    </section>
                );
            })}
            {props.state.changes.length > 0 && <ReviewBar state={props.state} />}
        </div>
    );
}
