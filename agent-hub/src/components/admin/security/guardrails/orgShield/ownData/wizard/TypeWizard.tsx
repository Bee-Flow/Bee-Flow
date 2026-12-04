import { ArrowLeft, ArrowRight, Check } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { describeProblemLine } from '../ownDataCopy';
import type { Step, WizardCommit, WizardInit } from '../useTypeWizard';
import { commitOf, describeProblems, useTypeWizard } from '../useTypeWizard';
import { Card } from '../ui';
import StepApply from './StepApply';
import StepDescribe from './StepDescribe';
import type { ConfirmFn, WizardContext } from './stepTypes';
import StepTest from './StepTest';

/**
 * New or edit, in three steps: Describe, Test and tune, Where it applies.
 *
 * Inline in the tab, not a modal: the test bench needs the room, and an
 * admin moving between the list and a type should keep their place on the
 * page. The draft lives in the reducer (useTypeWizard) until "Add to the
 * list", so Cancel simply unmounts.
 */

interface TypeWizardProps {
    init: WizardInit;
    ctx: WizardContext;
    confirm: ConfirmFn;
    onCommit: (commit: WizardCommit) => void;
    onCancel: () => void;
    t: TranslateFn;
}

const STEPS: { step: Step; key: string; fallback: string }[] = [
    { step: 0, key: 'shield_data.step_describe', fallback: 'Describe' },
    { step: 1, key: 'shield_data.step_test', fallback: 'Test and tune' },
    { step: 2, key: 'shield_data.step_apply', fallback: 'Where it applies' },
];

function Steps({ current, onGo, t }: { current: Step; onGo: (step: Step) => void; t: TranslateFn }) {
    return (
        <ol className="flex items-center gap-2 flex-wrap list-none p-0 m-0" aria-label={t('shield_data.steps_label', 'Steps')}>
            {STEPS.map(({ step, key, fallback }) => {
                const active = step === current;
                const done = step < current;
                const className = cx(
                    'inline-flex h-7 items-center gap-1.5 px-2.5 rounded-full transition-colors',
                    active ? 'bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]',
                    done && cx('cursor-pointer hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]', FOCUS_RING),
                    TEXT_SM,
                );
                const content = (
                    <>
                        <span aria-hidden="true" className="tabular-nums">{done ? <Check className="size-3.5" /> : step + 1}</span>
                        {t(key, fallback)}
                    </>
                );
                // Finished steps double as a way back; future steps stay inert.
                return (
                    <li key={step} aria-current={active ? 'step' : undefined} className={done ? 'contents' : className}>
                        {done
                            ? <button type="button" className={className} onClick={() => onGo(step)}>{content}</button>
                            : content}
                    </li>
                );
            })}
        </ol>
    );
}

function Footer({
    step, problem, isNew, onCancel, onBack, onNext, onCommit, t,
}: {
    step: Step; problem: string | null; isNew: boolean;
    onCancel: () => void; onBack: () => void; onNext: () => void; onCommit: () => void; t: TranslateFn;
}) {
    return (
        <div className="flex items-center gap-2 flex-wrap px-5 py-3 border-t border-[var(--ui-border)]">
            <Button variant="ghost" onClick={onCancel}>{t('common.cancel', 'Cancel')}</Button>
            {problem && <p role="status" className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{problem}</p>}
            <span className="ml-auto flex gap-2">
                {step > 0 && <Button variant="secondary" icon={ArrowLeft} onClick={onBack}>{t('common.back', 'Back')}</Button>}
                {step < 2 && (
                    <Button variant="primary" onClick={onNext} disabled={!!problem}>
                        {t('common.next', 'Next')}
                        <ArrowRight className="size-4" aria-hidden="true" />
                    </Button>
                )}
                {step === 2 && (
                    <Button variant="primary" icon={Check} onClick={onCommit}>
                        {isNew ? t('shield_data.commit_add', 'Add to the list') : t('shield_data.commit_update', 'Update')}
                    </Button>
                )}
            </span>
        </div>
    );
}

function TypeWizard({ init, ctx, confirm, onCommit, onCancel, t }: TypeWizardProps) {
    const [state, dispatch] = useTypeWizard(init);
    const problems = state.step === 0 ? describeProblems(state, { types: ctx.types, guardDown: ctx.guardDown }) : [];

    const cancel = async () => {
        if (state.touched) {
            const ok = await confirm({
                title: t('shield_data.cancel_title', 'Stop without saving this type?'),
                description: t('shield_data.cancel_desc', 'What you entered here will be lost.'),
                confirmLabel: t('shield_data.cancel_confirm', 'Stop'),
                cancelLabel: t('shield_data.cancel_keep', 'Keep editing'),
                destructive: true,
            });
            if (!ok) return;
        }
        onCancel();
    };

    const title = init.mode === 'new'
        ? t('shield_data.wizard_new', 'New type')
        : t('shield_data.wizard_edit', 'Edit: {name}', { name: init.type.name });

    return (
        <Card className="flex flex-col min-h-0">
            <div className="flex items-center gap-3 flex-wrap px-5 pt-4 pb-3 border-b border-[var(--ui-border)]">
                <h3 className="m-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{title}</h3>
                <Steps current={state.step} onGo={step => dispatch({ type: 'go', step })} t={t} />
            </div>
            <div className="px-5 py-5">
                {state.step === 0 && <StepDescribe state={state} dispatch={dispatch} ctx={ctx} t={t} />}
                {state.step === 1 && <StepTest state={state} dispatch={dispatch} ctx={ctx} t={t} />}
                {state.step === 2 && <StepApply state={state} dispatch={dispatch} ctx={ctx} t={t} />}
            </div>
            <Footer
                step={state.step}
                problem={problems[0] ? describeProblemLine(problems[0], t) : null}
                isNew={init.mode === 'new'}
                onCancel={cancel}
                onBack={() => dispatch({ type: 'go', step: (state.step - 1) as Step })}
                onNext={() => dispatch({ type: 'go', step: (state.step + 1) as Step })}
                onCommit={() => onCommit(commitOf(state))}
                t={t}
            />
        </Card>
    );
}

export default TypeWizard;
