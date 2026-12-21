import useTranslation from '@/hooks/useTranslation';
import { StatusPill } from '@/ui/StatusPill';
import type { Change, Item, Rule } from './rules';
import { describeRule, kindName } from './ruleText';
import type { Context } from './ruleValidation';

export function State({ change }: { change: Change }) {
    const { t } = useTranslation();
    switch (change) {
        case 'active': return <StatusPill status="done" label={t('studio_business_rules.active', 'Active')} />;
        case 'change': return <StatusPill status="waiting" label={t('studio_business_rules.changed', 'Draft changes')} />;
        case 'remove': return <StatusPill status="paused" label={t('studio_business_rules.removed', 'Pending removal')} />;
        case 'add': return <StatusPill status="draft" label={t('studio_business_rules.new_draft', 'New draft')} />;
    }
}

function Details({ rule, ctx }: { rule: Rule; ctx: Context }) {
    const { t, resolvedLocale } = useTranslation();
    const table = ctx.tables.find(entry => entry.id === rule.tableId);
    return <>
        <p className="studio-rule-meta">{t('studio_business_rules.metadata', '{table} · {kind} · Examples {count}', {
            table: table?.name || table?.key || rule.tableId, kind: kindName(rule.kind, t), count: rule.examples?.length ?? 0,
        })}</p>
        <p>{describeRule(rule, { ...ctx, locale: resolvedLocale })}</p>
        <p className="studio-rule-message">{rule.message}</p>
    </>;
}

export function RuleSummary({ item, ctx }: { item: Item; ctx: Context }) {
    const { t } = ctx;
    const { change, rule, current } = item;
    return <>
        <Details rule={rule} ctx={ctx} />
        {current && change === 'change' && <details>
            <summary>{t('studio_business_rules.show_current', 'Show active version')}</summary>
            {current.name !== rule.name && <strong>{current.name}</strong>}
            <Details rule={current} ctx={ctx} />
        </details>}
    </>;
}
