import { Pencil, RefreshCw, ShieldCheck } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import { Button } from '@/ui/Button';
import { Banner } from '@/ui/Banner';
import { StatusPill } from '@/ui/StatusPill';
import type { AppDefinition } from '../inspector/appDefinition';
import { previewFailure, useRulePreview } from './useBusinessRules';
import { allowedExample, ruleItems, verified } from './rules';
import type { Item, Rule, RulePreview, Snapshot } from './rules';
import { RuleSummary, State } from './RuleSummary';
import type { Context } from './ruleValidation';
import { impact } from './ruleImpact';

interface Props {
    ctx: Context;
    appId: string;
    source: Snapshot;
    definition: AppDefinition | null;
    saving: boolean;
    disabled: boolean;
    problem: string;
    close: () => void;
    clearError: () => void;
    edit: (rule: Rule) => void;
    activate: () => void;
}

function TestResults({ report, rule }: { report: RulePreview; rule: Rule }) {
    const { t } = useTranslation();
    const examples = rule.examples || [];
    const result = (allowed: boolean) => allowed ? t('studio_business_rules.allow', 'Allow') : t('studio_business_rules.refuse', 'Refuse');
    const enough = examples.some(e => e.expected) && examples.some(e => !e.expected);
    return <>
        {!enough && <p className="studio-rule-warning">
            {t('studio_business_rules.missing_tests', 'Add both an allowed example and a refused example in Edit rule before activation.')}
        </p>}
        {enough && !allowedExample(rule) && <p className="studio-rule-warning">
            {t('studio_business_rules.missing_transition', 'The allowed example must show the protected status change on the same record. Check the before and after values.')}
        </p>}
        {!!examples.length && <table className="studio-rule-results" aria-label={rule.name}>
            <thead><tr>
                <th scope="col">{t('studio_business_rules.example', 'Example')}</th>
                <th scope="col">{t('studio_business_rules.expected', 'Expected result')}</th>
                <th scope="col">{t('studio_business_rules.actual', 'Actual result')}</th>
            </tr></thead>
            <tbody>{examples.map((example, index) => {
                const test = report.tests.find(row => row.ruleId === rule.id && row.index === index);
                const pass = test && test.allowed === example.expected && test.expected === example.expected;
                return <tr key={index}>
                    <th scope="row">{example.name}</th>
                    <td>{result(example.expected)}</td>
                    <td>
                        <StatusPill status={pass ? 'done' : 'failed'} label={test ? result(test.allowed) : t('studio_business_rules.not_run', 'Not run')} />
                        {!pass && <span className="studio-rule-warning">{t('studio_business_rules.failed_test', 'Failed')}</span>}
                    </td>
                </tr>;
            })}</tbody>
        </table>}
    </>;
}

interface Feedback { report: RulePreview; ctx: Context; edit?: Props['edit'] }

function Result({ report, item, ctx, edit }: Feedback & { item: Item }) {
    const { t } = useTranslation();
    const { rule } = item;
    const conflict = report.conflicts.some(row => row.ruleId === rule.id);
    return <section className="studio-rule-result">
        <div className="studio-rule-row">
            <h3>{rule.name}</h3><State change={item.change} />
            {edit && item.change !== 'remove' && <Button size="sm" icon={Pencil} onClick={() => edit(rule)}
                aria-label={t('studio_business_rules.review_edit', 'Edit {name} and its examples', { name: rule.name })}>
                {t('studio_business_rules.edit', 'Edit rule')}
            </Button>}
        </div>
        <RuleSummary item={item} ctx={ctx} />
        {item.change === 'remove' ? <p className="studio-rule-warning">
            {t('studio_business_rules.will_remove', 'This rule will stop applying after activation.')}
        </p> : <>
            {conflict && <Banner tone="danger" message={t('studio_business_rules.existing_conflict', 'Existing records would fail this rule. {message}', { message: rule.message })} />}
            <TestResults report={report} rule={rule} />
        </>}
    </section>;
}

function Overview({ ctx, items, definition, draft }: Pick<Props, 'ctx' | 'definition'> & { items: Item[]; draft: boolean }) {
    const { t } = ctx;
    const used = impact(items, ctx.tables, definition);
    return <div className="studio-rule-summary">
        <p>{t('studio_business_rules.impact_tables', 'Tables in scope · {tables}', { tables: used.tables.join(', ') })}</p>
        {used.screens.length > 0 && <p>{t('studio_business_rules.impact_screens', 'Screens linked to these tables · {screens}', { screens: used.screens.join(', ') })}</p>}
        {draft && <p>{t('studio_business_rules.impact_body', 'Activation applies the entire draft immediately, including to open screens, actions and direct writes. Publishing or restoring a screen does not change these rules.')}</p>}
    </div>;
}

function Report({ ctx, report, items, ready, edit }: Feedback & { items: Item[]; ready: boolean }) {
    const { t } = ctx;
    return <>
        {ready ? <Banner tone="success" message={t('studio_business_rules.passed', 'All checks passed. No conflicts found.')} />
            : <Banner tone="warning" message={t('studio_business_rules.review_issues', 'Review the affected rules and examples below, then check again.')} />}
        {items.map(item => <Result key={item.rule.id} item={item} report={report} ctx={ctx} edit={edit} />)}
    </>;
}

function useReview(appId: string, source: Snapshot, problem: string) {
    const preview = useRulePreview(appId, source);
    const set = source.model.businessRules || { active: [] };
    const items = ruleItems(set);
    const report = preview.isError || preview.isFetching || problem ? undefined : preview.data;
    const ready = !!report && verified(set.draft ?? set.active, report);
    return { preview, items, report, ready, draft: !!set.draft };
}

export default function RuleReview({ appId, ctx, source, saving, disabled, close, activate, edit, problem, clearError, definition }: Props) {
    const { t } = ctx;
    const { preview, items, report, ready, draft } = useReview(appId, source, problem);
    const footer = <div className="studio-rule-footer">
        {problem && <Banner tone="danger" message={problem} />}
        <div className="studio-rule-row">
            <Button disabled={saving} onClick={close}>{t('studio_business_rules.close', 'Close')}</Button>
            <Button disabled={saving || disabled} busy={preview.isFetching} icon={RefreshCw} onClick={() => { clearError(); void preview.refetch(); }}>
                {t('studio_business_rules.rerun', 'Run again')}
            </Button>
            {draft && <Button variant="primary" icon={ShieldCheck} disabled={!ready || disabled} busy={saving} onClick={activate}>
                {t('studio_business_rules.activate', 'Activate changes')}
            </Button>}
        </div>
    </div>;
    return <Modal open onClose={close} title={draft ? t('studio_business_rules.review_title', 'Review draft rules') : t('studio_business_rules.active_tests', 'Test active rules')}
        disableBackdropClose={saving} disableEscapeClose={saving} size="lg" footer={footer}
        description={t('studio_business_rules.preview_info', 'Each example tests one rule in isolation. The server also checks existing records. No records are written.')}>
        <div className="studio-rule-stack">
            <Overview ctx={ctx} items={items} draft={draft} definition={definition} />
            {preview.isFetching && <p role="status">{t('studio_business_rules.testing', 'Checking examples and existing records…')}</p>}
            {preview.isError && <Banner tone="danger" message={previewFailure(preview.error, t)} />}
            {report && <Report ctx={ctx} report={report} items={items} ready={ready} edit={disabled || saving ? undefined : edit} />}
        </div>
    </Modal>;
}
