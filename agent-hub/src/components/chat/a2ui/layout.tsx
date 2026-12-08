/**
 * The A2UI containers: Row, Column, List, Card, Tabs and Modal. Rows and columns add no padding of their own, only a
 * gap; a Card is a quiet outline (no fill), so a card inside a card still reads as one. The root Card is the surface's
 * own card (./A2uiSurface.tsx), so it draws no second outline.
 */
import { X } from 'lucide-react';
import { useId, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import { cx, FOCUS_RING } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { Child, ChildList } from './children';
import type { NodeProps } from './nodeProps';
import { evalText, InlineTextContext, PressOverrideContext, propString, useA2uiEnv } from './renderEnv';

const JUSTIFY: Record<string, string> = {
    start: 'justify-start',
    center: 'justify-center',
    end: 'justify-end',
    spaceBetween: 'justify-between',
    spaceAround: 'justify-around',
    spaceEvenly: 'justify-evenly',
    stretch: 'justify-stretch',
};

const ALIGN: Record<string, string> = {
    start: 'items-start',
    center: 'items-center',
    end: 'items-end',
    stretch: 'items-stretch',
    baseline: 'items-baseline',
};

function flexClasses(c: NodeProps['c'], align = 'stretch'): string {
    return cx(JUSTIFY[propString(c, 'justify', 'start')] ?? JUSTIFY.start, ALIGN[propString(c, 'align', align)] ?? ALIGN.stretch);
}

/** Whether a Row holds nothing but two or more Texts (a low and a high temperature, a label and its value). */
function textOnly(env: ReturnType<typeof useA2uiEnv>, children: unknown): boolean {
    if (!Array.isArray(children) || children.length < 2) return false;
    const { components } = env.surface;
    return children.every(id => typeof id === 'string' && Object.hasOwn(components, id) && components[id].component === 'Text');
}

/** A Row of Texts in different sizes lines up on their baseline, unless it asks for another alignment. */
export function A2uiRow({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const align = textOnly(env, c.children) ? 'baseline' : 'stretch';
    return (
        <div {...shell.aria} data-a2ui="Row" className={cx('flex w-full min-w-0 flex-row flex-wrap gap-x-4 gap-y-2', flexClasses(c, align), shell.className)}>
            <ChildList value={c.children} at={at} />
        </div>
    );
}

/**
 * Whether a Column is a list of rows of which at least one starts with an avatar picture (show_list with pictures).
 * Such a column keeps the picture's room free in the rows without one (a2ui.css, [data-picture-column]), so every
 * title starts at the same place; a row whose picture did not load keeps that room too.
 */
function pictureColumn(env: ReturnType<typeof useA2uiEnv>, children: unknown): boolean {
    if (!Array.isArray(children) || children.length < 2) return false;
    const { components } = env.surface;
    const get = (id: unknown) => (typeof id === 'string' && Object.hasOwn(components, id) ? components[id] : undefined);
    const rows = children.map(get);
    if (!rows.every((row) => row?.component === 'Row')) return false;
    return rows.some((row) => {
        const first = Array.isArray(row?.children) ? get(row.children[0]) : undefined;
        return first?.component === 'Image' && first.variant === 'avatar';
    });
}

export function A2uiColumn({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const pictures = pictureColumn(env, c.children);
    return (
        <div {...shell.aria} data-a2ui="Column" data-picture-column={pictures ? '' : undefined}
            className={cx('flex min-w-0 flex-col gap-3', flexClasses(c), shell.className)}>
            <ChildList value={c.children} at={at} />
        </div>
    );
}

export function A2uiList({ c, at, shell }: NodeProps) {
    const horizontal = propString(c, 'direction', 'vertical') === 'horizontal';
    const align = ALIGN[propString(c, 'align', 'stretch')] ?? ALIGN.stretch;
    return (
        <div
            {...shell.aria}
            data-a2ui="List"
            className={cx(
                'flex min-w-0',
                horizontal
                    ? 'flex-row gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:max-w-[18rem] [&>*]:shrink-0'
                    : 'flex-col gap-2',
                align,
                shell.className,
            )}
        >
            <ChildList value={c.children} at={at} />
        </div>
    );
}

export function A2uiCard({ c, at, shell }: NodeProps) {
    const outline = c.id === 'root' ? '' : 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4';
    return (
        <div {...shell.aria} data-a2ui="Card" className={cx('min-w-0', outline, shell.className)}>
            <Child id={c.child} at={at} />
        </div>
    );
}

interface TabEntry { title: unknown; child: unknown }

function tabEntries(value: unknown): TabEntry[] {
    if (!Array.isArray(value)) return [];
    return value.filter((t): t is TabEntry => !!t && typeof t === 'object' && 'child' in t);
}

export function A2uiTabs({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const { t } = useTranslation();
    const prefix = useId();
    const [selected, setSelected] = useState('0');
    const tabs = tabEntries(c.tabs);
    if (tabs.length === 0) return null;
    const items = tabs.map((tab, i) => ({ id: String(i), label: evalText(env, at, tab.title) || String(i + 1) }));
    const current = Number(selected) < tabs.length ? selected : '0';
    return (
        <div {...shell.aria} data-a2ui="Tabs" className={cx('flex min-w-0 flex-col gap-2', shell.className)}>
            <Tabs items={items} value={current} onChange={setSelected} label={shell.aria['aria-label'] || t('chat_a2ui.tabs', 'Sections')} idPrefix={prefix} />
            <div role="tabpanel" id={tabPanelId(prefix, current)} aria-labelledby={tabId(prefix, current)} className="min-w-0">
                <Child id={tabs[Number(current)].child} at={at} />
            </div>
        </div>
    );
}

/** A Modal shows its trigger; pressing it opens the content in a dialog. */
export function A2uiModal({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const triggerId = typeof c.trigger === 'string' ? c.trigger : '';
    const triggerIsButton = env.surface.components[triggerId]?.component === 'Button';
    const close = () => setOpen(false);
    return (
        <div {...shell.aria} data-a2ui="Modal" className={cx('min-w-0', shell.className)}>
            <PressOverrideContext.Provider value={() => setOpen(true)}>
                {triggerIsButton ? <Child id={triggerId} at={at} /> : (
                    <button type="button" onClick={() => setOpen(true)} className={cx('max-w-full cursor-pointer rounded-[var(--ui-radius-md)] text-left underline-offset-2 hover:underline', FOCUS_RING)}>
                        <InlineTextContext.Provider value={true}>
                            <Child id={triggerId} at={at} />
                        </InlineTextContext.Provider>
                    </button>
                )}
            </PressOverrideContext.Provider>
            <Modal
                open={open}
                onClose={close}
                size="md"
                label={shell.aria['aria-label'] || t('chat_a2ui.dialog', 'Details')}
                headerActions={<IconButton icon={X} label={t('chat_a2ui.close', 'Close')} onClick={close} />}
            >
                <PressOverrideContext.Provider value={null}>
                    <div className="flex min-w-0 flex-col gap-3 text-[var(--ui-text)]">
                        <Child id={c.content} at={at} />
                    </div>
                </PressOverrideContext.Provider>
            </Modal>
        </div>
    );
}
