import useTranslation from '@/hooks/useTranslation';
import type { ModelTable } from '../tables/tablesManagerModel';
import { modeLabel, sourceIsWritable, sourceLabel, tableSourceOf } from '../tables/tablesManagerModel';

/** The source owns its writes. The app can show a link's access mode, never promise a joint rollback. */
export default function RuleScope({ tables }: { tables: ModelTable[] }) {
    const { t } = useTranslation();
    const others = tables.filter(table => table.layer || tableSourceOf(table));
    if (!others.length) return null;
    return <details className="studio-rule-scope">
        <summary>{t('studio_business_rules.outside', 'Tables outside these rules ({count})', { count: others.length })}</summary>
        <p>{t('studio_business_rules.external', 'Only tables stored in this app are available. Linked tables follow the rules of their source. Loaded and model tables are read-only here.')}</p>
        <ul>{others.map(table => {
            const source = tableSourceOf(table);
            const access = source ? [sourceLabel(t, source), modeLabel(t, source)].filter(Boolean).join(' · ')
                : t('studio_business_rules.read_only', 'Managed by a load or transformation · Read only');
            return <li key={table.id}><strong>{table.name || table.key}</strong>{' · '}{access}</li>;
        })}</ul>
        {others.some(table => sourceIsWritable(tableSourceOf(table))) && <p className="font-medium">
            {t('studio_business_rules.separate_write', 'Writes to a linked table run separately. If a change in this app fails, a write to the source cannot be rolled back with it.')}
        </p>}
    </details>;
}
