// What a template says about itself, in the words of the Documents rows: what it is (a quote, a Word file, how much
// there is to fill in), who shared it when that is not the reader, where it lives and when it changed. A built-in says
// "Standard in Bee Flow" once, in its section's heading and on the right, not on every row.

import { fileWhen } from '@/components/chat/sources/fileRowParts';
import useTranslation from '@/hooks/useTranslation';
import type { People } from '../documentQueries';
import { useDocTypeLabel } from '../library/labels';
import { useNotedOrigin, useWhereLabel } from '../overview/overviewWords';
import { fieldCountOf, type TemplateItem } from './templateOutputs';

export interface TemplateWords {
    /** What it is, for the line under its name. */
    what: string;
    /** The line under the name on a wide list (with who shared it) and on a narrow one (with when). */
    wide: string;
    narrow: string;
    /** The Where and Changed columns. */
    where: string;
    when: string;
    /** The line over the template on the right. */
    panel: string;
}

const join = (...parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(' · ');

export function useTemplateWords({ me, people }: { me: string | null; people: People }) {
    const { t, locale } = useTranslation();
    const typeLabel = useDocTypeLabel();
    const where = useWhereLabel(me);
    const noted = useNotedOrigin(me, people);
    const toFill = (count: number | null): string | null => {
        if (!count) return null;
        return count === 1 ? t('documents_templates.to_fill_one', '1 to fill in') : t('documents_templates.to_fill', '{count} to fill in', { count });
    };
    const changed = (when: string) => when && t('documents_templates.changed', 'changed {when}', { when });
    return (item: TemplateItem): TemplateWords => {
        const when = fileWhen(item.updatedAt ?? undefined, t, locale);
        if (item.source === 'library') {
            const what = typeLabel(item.row.docType);
            const home = where(item.row);
            const origin = noted(item.row);
            return { what, wide: join(what, origin), narrow: join(what, when), where: home, when, panel: join(home, origin, changed(when)) };
        }
        if (item.source === 'word') {
            const what = join(item.template.description?.trim() || t('documents_templates.purpose.word', 'Word file'), toFill(fieldCountOf(item)));
            const home = t('documents_overview.where.private', 'Private');
            return { what, wide: what, narrow: join(what, when), where: home, when, panel: join(home, changed(when)) };
        }
        const type = typeLabel(item.starter.docType);
        const what = join(type === item.name ? null : type, toFill(fieldCountOf(item)));
        return { what, wide: what, narrow: what, where: '', when: '', panel: t('documents_templates.who.standard', 'Standard in Bee Flow') };
    };
}
