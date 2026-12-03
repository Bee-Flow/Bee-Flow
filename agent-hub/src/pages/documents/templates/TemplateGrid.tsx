// The templates as cards, the way the Documents grid shows documents: the picture of each (TemplatePicture), the glyph
// of what it makes, its name on one line cut in the middle, one quiet line and its menu. The built-ins come last,
// under one quiet heading. A click shows the template on the right; the arrow keys move between the cards.

import { useRef } from 'react';
import { FileKindMark, MiddleName } from '@/components/files/fileParts';
import { rowTarget, useRowKeys } from '@/components/files/rowKeys';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Menu } from '@/ui/Menu';
import { kindOfFamily } from '../overview/families';
import { SectionTitle, type TemplateViewContext } from './TemplateList';
import TemplatePicture from './TemplatePicture';
import { FAMILY_OF_OUTPUT, type TemplateItem, type TemplateSection } from './templateOutputs';

/** The name's button covers the whole card, so a click anywhere on it shows the template. */
const WHOLE_CARD = cx(
    "block w-full min-w-0 text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-lg)] after:content-['']",
    'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]',
    TEXT_SM,
);

function Card({ item, ctx }: { item: TemplateItem; ctx: TemplateViewContext }) {
    const { t } = useTranslation();
    const menu = ctx.menu(item, { withMake: true });
    const line = ctx.words(item).narrow;
    return (
        <li className="relative flex min-w-0 flex-col gap-2" data-testid={`template-card-${item.id}`}>
            <span className="block overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)]">
                <TemplatePicture item={item} page={ctx.page(item)} />
            </span>
            <span className="flex min-w-0 items-start gap-2 px-1">
                <FileKindMark kind={kindOfFamily(FAMILY_OF_OUTPUT[item.output])} small inked />
                <span className="flex min-w-0 flex-1 flex-col">
                    <button type="button" {...rowTarget} title={item.name} onClick={() => ctx.onOpen(item)} className={WHOLE_CARD}><MiddleName name={item.name} /></button>
                    {line && <span className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{line}</span>}
                </span>
                {menu.length > 0 && (
                    <span data-row-menu className="relative z-10 shrink-0">
                        <Menu items={menu} label={t('documents_templates.actions', 'More actions for {name}', { name: item.name })} />
                    </span>
                )}
            </span>
        </li>
    );
}

export default function TemplateGrid({ sections, ctx }: { sections: TemplateSection[]; ctx: TemplateViewContext }) {
    const { t } = useTranslation();
    const rootRef = useRef<HTMLDivElement>(null);
    useRowKeys(rootRef, sections.length > 0);
    return (
        <div ref={rootRef} className="flex min-w-0 flex-col gap-2" data-testid="templates-grid">
            {sections.map((section) => (
                <section key={section.id} aria-label={section.id === 'builtin' ? t('documents_templates.who.standard', 'Standard in Bee Flow') : t('documents.library.templates', 'Templates')}>
                    <SectionTitle section={section} />
                    <ul className="m-0 grid list-none grid-cols-1 gap-x-5 gap-y-6 p-0 pt-2 min-[480px]:grid-cols-2 xl:grid-cols-3">
                        {section.items.map((item) => <Card key={item.id} item={item} ctx={ctx} />)}
                    </ul>
                </section>
            ))}
        </div>
    );
}
