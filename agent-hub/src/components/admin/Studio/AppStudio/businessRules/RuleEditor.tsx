import { useEffect, useState } from 'react';
import { ArrowLeft, FlaskConical } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import useConfirm from '@/components/shared/useConfirm';
import { Button } from '@/ui/Button';
import { Banner } from '@/ui/Banner';
import { deepEqual } from '@/utils/deepEqual';
import { type Context, ruleError } from './ruleValidation';
import { fixtureError, suggested } from './exampleData';
import type { Rule } from './rules';
import RuleExamples from './RuleExamples';
import RuleFields from './RuleFields';

interface Props {
    ctx: Context;
    initial: Rule;
    rules: Rule[];
    disabled: boolean;
    saving: boolean;
    problem: string;
    onChange: () => void;
    onClose: () => void;
    onSave: (rule: Rule) => void;
}

function useRuleForm({ initial, ctx, onChange, onClose, saving, rules }: Props) {
    const { t } = ctx;
    const [rule, set] = useState(initial);
    const [problem, alert] = useState('');
    const [tests, open] = useState(false);
    const { confirm, confirmDialog } = useConfirm();
    const dirty = !deepEqual(initial, rule);
    useEffect(() => {
        if (!dirty) return;
        const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
        window.addEventListener('beforeunload', guard);
        return () => window.removeEventListener('beforeunload', guard);
    }, [dirty]);
    async function close() {
        if (saving) return;
        if (!dirty || await confirm({
            title: t('studio_business_rules.discard', 'Discard unsaved changes?'),
            description: t('studio_business_rules.discard_body', 'Your changes to this rule and its examples will be lost.'),
            confirmLabel: t('studio_business_rules.discard_button', 'Discard changes'),
            cancelLabel: t('studio_business_rules.keep', 'Keep editing'), destructive: true,
        })) onClose();
    }
    async function change(next: Rule) {
        const resets = rule.kind !== next.kind || rule.tableId !== next.tableId;
        if (resets && rule.examples?.length && !await confirm({
            title: t('studio_business_rules.reset_condition', 'Reset the condition and examples?'),
            description: t('studio_business_rules.reset_condition_body', 'Changing the table or rule type clears the condition and its test examples in this draft.'),
            confirmLabel: t('studio_business_rules.reset_button', 'Reset'), destructive: true,
        })) return;
        set(next);
        alert('');
        onChange();
    }
    function check() {
        const duplicate = rule.kind === 'approval' && rules.some(item =>
            item.id !== rule.id && item.tableId === rule.tableId && item.kind === 'approval');
        const error = duplicate ? t('studio_business_rules.duplicate', 'This table already has an approval rule. Edit that rule instead.') : ruleError(rule, ctx);
        if (error) { alert(error); open(false); return false; }
        return true;
    }
    function examples() {
        if (tests) { open(false); alert(''); return; }
        if (!check()) return;
        if (!rule.examples?.length) void change({ ...rule, examples: suggested(rule, ctx) });
        open(true);
    }
    function save(done: (rule: Rule) => void) {
        if (!check()) return;
        const error = fixtureError(rule, ctx);
        if (error) { open(true); alert(error); return; }
        done(rule);
    }
    return { close, rule, problem, tests, change, examples, save, confirmDialog, dirty };
}

export default function RuleEditor(props: Props) {
    const { ctx, disabled, saving, onSave, initial } = props;
    const { t } = ctx;
    const form = useRuleForm(props);
    const { rule, tests, change } = form;
    const problem = props.problem || form.problem;
    const editing = props.rules.some(r => r.id === initial.id);
    const footer = <div className="studio-rule-footer">
        {problem && <Banner tone="danger" message={problem} />}
        <div className="studio-rule-row">
            <Button disabled={saving} variant="ghost" onClick={() => void form.close()}>{t('studio_business_rules.cancel', 'Cancel')}</Button>
            <Button disabled={disabled || saving} icon={tests ? ArrowLeft : FlaskConical} onClick={form.examples}>
                {tests ? t('studio_business_rules.back_to_rule', 'Back to rule') : t('studio_business_rules.examples', 'Test examples')}
            </Button>
            <Button disabled={disabled || !form.dirty} busy={saving} variant="primary" onClick={() => form.save(onSave)}>
                {t('studio_business_rules.save', 'Save draft')}
            </Button>
        </div>
    </div>;
    return <Modal open onClose={() => void form.close()} disableBackdropClose={saving} disableEscapeClose={saving}
        title={editing ? t('studio_business_rules.edit', 'Edit rule') : t('studio_business_rules.new', 'New rule')}
        description={t('studio_business_rules.editor_hint', 'Saving creates a draft. The current rules stay active until you review and activate the changes.')}
        size="lg" footer={footer}>
        <fieldset className="studio-rule-editor" disabled={saving || disabled}>
            {tests ? <RuleExamples ctx={ctx} rule={rule} onChange={change} /> : <RuleFields ctx={ctx} rule={rule} onChange={change} />}
        </fieldset>
        {form.confirmDialog}
    </Modal>;
}
