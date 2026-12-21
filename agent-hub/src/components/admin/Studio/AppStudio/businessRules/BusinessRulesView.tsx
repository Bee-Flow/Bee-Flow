import { useState } from 'react';
import { ArrowRight, FlaskConical, ListChecks, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { deepEqual } from '@/utils/deepEqual';
import useTranslation from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { IconButton } from '@/ui/IconButton';
import { useMayDo } from '../collab/buildRights';
import type { AppDefinition } from '../inspector/appDefinition';
import { GoLiveSaveDialog } from '../tables/MigrationPreviewDialog';
import { useRuleModel, useRuleSave } from './useBusinessRules';
import RuleEditor from './RuleEditor';
import RuleReview from './RuleReview';
import RuleScope from './RuleScope';
import { appRoles, MAX_RULES, newRule, ownedTables, replaceRule, ruleItems, withDraft } from './rules';
import type { Item, Rule, RuleSet, Snapshot } from './rules';
import type { Context } from './ruleValidation';
import { RuleSummary, State } from './RuleSummary';
import './businessRules.css';

interface Props {
    appId: string;
    definition: AppDefinition | null;
    disabled: boolean;
    onTables: () => void;
}
type Action = { mode: 'edit'; rule: Rule } | { mode: 'review' } | { mode: 'remove' | 'undo'; item: Item };
type Opened = Action & { source: Snapshot };
type Workspace = Props & { data: Snapshot };
interface Controls {
    ctx: Context;
    open: (action: Action) => void;
    disabled: boolean;
}

function RuleCard({ ctx, item, open, disabled }: Controls & { item: Item }) {
    const { t } = useTranslation();
    const { change, rule } = item;
    return <li className="studio-rule-card">
        <div className="studio-rule-row">
            <h3>{rule.name}</h3>
            <State change={change} />
            <div className="studio-rule-tools">
                {change !== 'remove' && <Button size="sm" icon={Pencil} disabled={disabled}
                    aria-label={t('studio_business_rules.edit_name', 'Edit {name}', { name: rule.name })}
                    onClick={() => open({ mode: 'edit', rule })}>{t('studio_business_rules.edit_short', 'Edit')}</Button>}
                {(change === 'remove' || change === 'change') && <IconButton icon={RotateCcw} size="sm" disabled={disabled}
                    label={t('studio_business_rules.revert_name', 'Revert changes to {name}', { name: rule.name })}
                    onClick={() => open({ mode: 'undo', item })} />}
                {change !== 'remove' && <IconButton icon={Trash2} size="sm" disabled={disabled}
                    label={t('studio_business_rules.remove_name', 'Remove {name}', { name: rule.name })}
                    onClick={() => open({ mode: 'remove', item })} />}
            </div>
        </div>
        <RuleSummary item={item} ctx={ctx} />
    </li>;
}

function ActionBar({ ctx, set, open, disabled, onTables }: Controls & { set: RuleSet; onTables: () => void }) {
    const { t, resolvedLocale } = useTranslation();
    const rules = set.draft ?? set.active;
    const atLimit = rules.length >= MAX_RULES;
    return <div className="studio-command">
        <div>
            <h2>{t('studio_business_rules.title', 'Business rules')}</h2>
            <p>{t('studio_business_rules.intro', 'Check changes before saving a record, wherever the change starts. Drafts have no effect until you activate them.')}</p>
            {!!set.activeVersion && <p>{t('studio_business_rules.active_version', 'Active version {version}', {
                version: set.activeVersion,
            })}{set.activatedAt && ' · ' + new Date(set.activatedAt).toLocaleString(resolvedLocale)}</p>}
        </div>
        {(set.draft || !!set.active.length) && <Button icon={FlaskConical} variant={set.draft ? 'primary' : 'secondary'}
            disabled={disabled} onClick={() => open({ mode: 'review' })}>
            {set.draft ? t('studio_business_rules.review', 'Review and test') : t('studio_business_rules.active_tests', 'Test active rules')}
        </Button>}
        {ctx.tables.length ? <Button icon={Plus} variant={set.draft ? 'secondary' : 'primary'} disabled={disabled || atLimit}
            title={atLimit ? t('studio_business_rules.limit', 'This app has reached the limit of {count} rules.', { count: MAX_RULES }) : undefined}
            onClick={() => open({ mode: 'edit', rule: newRule(ctx.tables.length === 1 ? ctx.tables[0].id : '') })}>
            {t('studio_business_rules.new', 'New rule')}
        </Button> : <TableLink onTables={onTables} />}
    </div>;
}

function TableLink({ onTables }: Pick<Props, 'onTables'>) {
    const { t } = useTranslation();
    return <Button icon={ArrowRight} onClick={onTables}>{t('studio_business_rules.tables', 'Open Tables')}</Button>;
}

function Empty({ tables }: { tables: boolean }) {
    const { t } = useTranslation();
    return <section className="studio-rule-empty">
        <ListChecks size={28} aria-hidden />
        <h3>{tables ? t('studio_business_rules.no_rules', 'No rules yet') : t('studio_business_rules.need_table', 'Start with an app table')}</h3>
        <p>{tables ? t('studio_business_rules.first', 'Add a field condition, restrict a status change, compare related records, set a total limit or require approval.')
            : t('studio_business_rules.create_table', 'Create and save a table in this app before adding a business rule.')}</p>
    </section>;
}

function contextFor({ model }: Snapshot, t: Context['t']): Context {
    return { t, tables: ownedTables(model), roles: appRoles(model, t) };
}

function StageChange({ operation, item, error, disabled, saving, close, submit }: {
    operation: 'remove' | 'undo'; item: Item; error: string; disabled: boolean; saving: boolean; close: () => void; submit: () => void;
}) {
    const { t } = useTranslation();
    const undo = operation === 'undo';
    const name = item.rule.name;
    return <Dialog open title={undo ? t('studio_business_rules.revert_title', 'Revert changes to {name}?', { name })
        : t('studio_business_rules.remove_title', 'Remove {name}?', { name })}
        onClose={close} description={undo
            ? t('studio_business_rules.revert_hint', 'This restores the active version in the draft. Changes to other rules stay in place.')
            : item.current ? t('studio_business_rules.remove_hint', 'This rule stays active until you review and activate its removal.')
                : t('studio_business_rules.remove_new', 'This removes the draft rule and its examples.')}
        primary={{ label: undo ? t('studio_business_rules.revert', 'Revert changes') : t('studio_business_rules.remove', 'Remove rule'),
            tone: 'danger', onClick: submit, busy: saving, disabled }}>
        {error && <Banner tone="danger" message={error} />}
    </Dialog>;
}

function WorkspaceDialogs({ panel, appId, definition, disabled, close, open, data, writer }: Workspace & {
    panel: Opened; open: Controls['open']; close: () => void; writer: ReturnType<typeof useRuleSave>;
}) {
    const { t } = useTranslation();
    const { source } = panel;
    const set = source.model.businessRules || { active: [] };
    const rules = set.draft ?? set.active;
    const stale = source.modelVersion !== data.modelVersion;
    const problem = stale ? t('studio_business_rules.stale', 'The data model changed. Close this window and review the latest version before trying again.') : writer.error;
    const shared = { disabled: disabled || stale, saving: writer.saving, ctx: contextFor(source, t), problem };
    const save = (next: Rule[]) => {
        if (stale || disabled) return;
        const draft = deepEqual(set.active, next) ? undefined : next;
        void writer.save({ snapshot: withDraft(source, draft) });
    };
    if (panel.mode === 'edit') return <RuleEditor {...shared} rules={rules} initial={panel.rule}
        onChange={writer.clearError} onClose={close} onSave={rule => save(replaceRule(rules, rule))} />;
    if (panel.mode === 'review') return <RuleReview {...shared} appId={appId} source={source} definition={definition}
        edit={rule => open({ mode: 'edit', rule })}
        close={close} clearError={writer.clearError} activate={() => void writer.save({ snapshot: source, activate: true })} />;
    const { item } = panel;
    const next = panel.mode === 'undo' && item.current ? replaceRule(rules, item.current, set.active) : rules.filter(r => r.id !== item.rule.id);
    return <StageChange operation={panel.mode} item={item} error={problem} disabled={shared.disabled}
        saving={writer.saving} close={close} submit={() => save(next)} />;
}

function RulesWorkspace(props: Workspace) {
    const { appId, data, disabled, onTables } = props;
    const { t } = useTranslation();
    const [panel, show] = useState<Opened | null>(null);
    const [notice, setNotice] = useState('');
    const set = data.model.businessRules || { active: [] };
    const items = ruleItems(set);
    const writer = useRuleSave(appId, active => {
        show(null);
        setNotice(active ? t('studio_business_rules.activated', 'The changes are active. They apply on the next save, even on open screens.')
            : t('studio_business_rules.saved', 'Changes saved. The active rules are unchanged.'));
    });
    function open(action: Action) {
        writer.clearError();
        setNotice('');
        show({ ...action, source: data });
    }
    const controls = { ctx: contextFor(data, t), disabled: disabled || writer.saving, open };
    return <section className="studio-data-content studio-rule-home" aria-label={t('studio_business_rules.title', 'Business rules')}>
        <ActionBar {...controls} set={set} onTables={onTables} />
        {notice && <Banner tone="success" message={notice} onDismiss={() => setNotice('')} />}
        <RuleScope tables={data.model.tables} />
        {items.length > 0 ? <ul className="studio-rule-list">
            {items.map(item => <RuleCard key={item.rule.id} item={item} {...controls} />)}
        </ul> : <Empty tables={!!controls.ctx.tables.length} />}
        {panel && <WorkspaceDialogs {...props} panel={panel} open={open} writer={writer} close={() => { if (!writer.saving) show(null); }} />}
        {writer.gateProps && !disabled && panel?.source.modelVersion === data.modelVersion &&
            <GoLiveSaveDialog {...writer.gateProps} />}
    </section>;
}

function RuleData(props: Props) {
    const { t } = useTranslation();
    const read = useRuleModel(props.appId);
    if (read.isLoading) return <p role="status" className="p-5">{t('studio_business_rules.loading', 'Loading business rules…')}</p>;
    if (read.isError && !read.data) return <Banner tone="danger" message={t('studio_business_rules.load_error', 'Could not load the rules for this app.')}
        action={<Button onClick={() => void read.refetch()}>{t('studio_business_rules.retry', 'Try again')}</Button>} />;
    if (!read.data) return <section className="studio-data-content">
        <Empty tables={false} /><div className="self-center"><TableLink onTables={props.onTables} /></div>
    </section>;
    return <>
        {read.isError && <Banner tone="danger" message={t('studio_business_rules.refresh_error', 'The latest version could not be loaded. Refresh before making changes.')}
            action={<Button onClick={() => void read.refetch()}>{t('studio_business_rules.retry', 'Try again')}</Button>} />}
        <RulesWorkspace {...props} data={read.data} disabled={props.disabled || read.isError} />
    </>;
}

export default function BusinessRulesView(props: Props) {
    const { t } = useTranslation();
    const owner = useMayDo('data_manage');
    if (!owner) return <Banner message={t('studio_business_rules.owner_only', 'Only the app owner can manage business rules.')}
        action={<TableLink onTables={props.onTables} />} />;
    return <RuleData {...props} />;
}
