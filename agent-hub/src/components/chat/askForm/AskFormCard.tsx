/**
 * The card under an answer in which the AI asks a few things (`ask_user`, server core/conversation/askForm.mts):
 * quick-reply buttons for one question, else a small form with the right control per field (buttons for a choice, a
 * date or time picker, a number with its unit, text). Number, time and text fields may carry suggestions to click
 * above the box, and a choice may take an answer of the person's own. The AI's own guesses are filled in already.
 *
 * Sending is optional: the person may just type in the chat. Once answered the card folds to one line; the answers
 * themselves stand in the person's message below it (FormAnswersBubble). Built from the kit in src/ui.
 */
import { Check, CornerDownLeft, MessageSquareText, Send } from 'lucide-react';
import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { FIELD, TextField } from '@/ui/fields';
import {
    buildReply, displayOf, hasSendButton, initialValues, pickSends, problemsOf, yesNoLabels,
    type AskForm, type AskFormField, type FieldProblem, type FieldValue, type FormState, type FormValues, type Reply,
} from './askForm';

type Translate = (key: string, fallback: string, params?: Record<string, unknown>) => string;

interface AskFormCardProps {
    form: AskForm;
    state: FormState;
    /** Sends the reply as the person's next message; without it the card only shows (a shared or older chat). */
    onAnswer?: ((reply: Reply) => void) | null;
    /** A turn is running: nothing can be sent until it is done. */
    busy?: boolean;
    /** The answer's text already is the card's title: do not say it twice. */
    hideTitle?: boolean;
}

const OPTION = 'inline-flex min-h-[var(--ui-height-control)] max-w-full items-center gap-2 rounded-[var(--ui-radius-md)] border px-3.5 py-1.5 text-left font-medium transition-colors duration-[var(--ui-motion-fast)] disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-[var(--ui-height-control-touch)]';
const OPTION_IDLE = 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)] enabled:hover:bg-[var(--ui-bg-subtle)]';
const OPTION_ON = 'border-[var(--ui-primary)] bg-[var(--ui-primary)] text-[var(--ui-on-primary)]';

function Option({ selected, disabled, onClick, children, multi = false }: { selected: boolean; disabled?: boolean; onClick: () => void; children: ReactNode; multi?: boolean }) {
    return (
        <button
            type="button"
            role={multi ? 'checkbox' : 'radio'}
            aria-checked={selected}
            disabled={disabled}
            onClick={onClick}
            className={cx(OPTION, TEXT_MD, FOCUS_RING, selected ? OPTION_ON : OPTION_IDLE)}
        >
            {multi && <Check aria-hidden="true" strokeWidth={3} className={cx('size-3.5 shrink-0', selected ? 'opacity-100' : 'opacity-0')} />}
            <span className="min-w-0 break-words">{children}</span>
        </button>
    );
}

function problemText(problem: FieldProblem, field: AskFormField, t: Translate): string {
    if (problem === 'not_a_number') return t('chat_ask_form.problem_number', 'Fill in a number.');
    if (problem === 'too_low') return t('chat_ask_form.problem_too_low', 'At least {min}.', { min: field.min });
    if (problem === 'too_high') return t('chat_ask_form.problem_too_high', 'At most {max}.', { max: field.max });
    if (problem === 'not_a_date' || field.type === 'date') return t('chat_ask_form.problem_date', 'Pick a date.');
    if (problem === 'not_a_time' || field.type === 'time') return t('chat_ask_form.problem_time', 'Pick a time.');
    return field.type === 'choice' || field.type === 'yes_no' || field.type === 'multi_choice'
        ? t('chat_ask_form.problem_pick', 'Pick an answer.')
        : t('chat_ask_form.problem_required', 'Fill this in.');
}

interface ControlProps {
    field: AskFormField;
    value: FieldValue;
    inputId: string;
    disabled: boolean;
    t: Translate;
    locale: string;
    onChange: (value: FieldValue) => void;
    /** Quick reply: a pick sends at once. */
    onPickSend?: (value: FieldValue) => void;
}

function ChoiceControl({ field, value, disabled, t, onChange, onPickSend }: ControlProps) {
    const pick = (v: FieldValue) => (onPickSend ? onPickSend(v) : onChange(v));
    if (field.type === 'yes_no') {
        const { yes, no } = yesNoLabels(field, t);
        return (
            <div role="radiogroup" aria-label={field.label} className="flex flex-wrap gap-2">
                <Option selected={value === true} disabled={disabled} onClick={() => pick(true)}>{yes}</Option>
                <Option selected={value === false} disabled={disabled} onClick={() => pick(false)}>{no}</Option>
            </div>
        );
    }
    if (field.type === 'multi_choice') {
        const list = Array.isArray(value) ? value : [];
        return (
            <div role="group" aria-label={field.label} className="flex flex-wrap gap-2">
                {(field.options ?? []).map(o => (
                    <Option key={o} multi selected={list.includes(o)} disabled={disabled}
                        onClick={() => onChange(list.includes(o) ? list.filter(x => x !== o) : [...list, o])}>{o}</Option>
                ))}
            </div>
        );
    }
    const options = field.options ?? [];
    const own = typeof value === 'string' && !options.includes(value) ? value : '';
    return (
        <div className="flex flex-col gap-2">
            <div role="radiogroup" aria-label={field.label} className="flex flex-wrap gap-2">
                {options.map(o => (
                    <Option key={o} selected={value === o} disabled={disabled} onClick={() => pick(value === o && !onPickSend && field.required === false ? null : o)}>{o}</Option>
                ))}
            </div>
            {field.allowOther && (
                <TextField value={own} disabled={disabled} aria-label={`${field.label}: ${t('chat_ask_form.other', 'something else')}`}
                    placeholder={t('chat_ask_form.other_placeholder', 'Something else, namely…')}
                    onChange={e => onChange(e.target.value || null)} className="w-full" />
            )}
        </div>
    );
}

/** Likely answers of a number, time or text field to click; the box below stays for anything else. */
function Suggestions({ field, value, disabled, t, locale, onChange, onPickSend }: ControlProps) {
    const pick = (v: string) => (onPickSend ? onPickSend(v) : onChange(v));
    return (
        <div role="radiogroup" aria-label={`${field.label}: ${t('chat_ask_form.suggestions', 'suggestions')}`} className="flex flex-wrap gap-2">
            {(field.options ?? []).map(o => (
                <Option key={o} selected={value === o} disabled={disabled} onClick={() => pick(o)}>{displayOf(field, o, locale, t)}</Option>
            ))}
        </div>
    );
}

function InputControl(props: ControlProps) {
    if (!props.field.options?.length) return <InputBox {...props} />;
    return (
        <div className="flex flex-col gap-2">
            <Suggestions {...props} />
            <InputBox {...props} />
        </div>
    );
}

function InputBox({ field, value, inputId, disabled, onChange }: ControlProps) {
    const text = typeof value === 'string' ? value : '';
    if (field.type === 'long_text') {
        return (
            <textarea id={inputId} value={text} disabled={disabled} rows={3} placeholder={field.placeholder}
                onChange={e => onChange(e.target.value)}
                className={cx(FIELD, 'h-auto min-h-[76px] w-full resize-y py-2')} />
        );
    }
    if (field.type === 'number') {
        return (
            <span className="flex items-center gap-2">
                <TextField id={inputId} value={text} disabled={disabled} inputMode="decimal" placeholder={field.placeholder}
                    onChange={e => onChange(e.target.value)} className="w-40" />
                {field.unit && <span className={cx(TEXT_MD, 'text-[var(--ui-text-muted)]')}>{field.unit}</span>}
            </span>
        );
    }
    if (field.type === 'date') {
        return <TextField id={inputId} type="date" value={text} disabled={disabled} onChange={e => onChange(e.target.value)} className="w-48" />;
    }
    if (field.type === 'time') {
        return <TextField id={inputId} type="time" value={text} disabled={disabled} onChange={e => onChange(e.target.value)} className="w-36" />;
    }
    return <TextField id={inputId} value={text} disabled={disabled} placeholder={field.placeholder} onChange={e => onChange(e.target.value)} className="w-full" />;
}

function FieldRow(props: ControlProps & { problem?: string; showLabel: boolean }) {
    const { field, inputId, problem, showLabel, t } = props;
    const choice = field.type === 'choice' || field.type === 'multi_choice' || field.type === 'yes_no';
    const Label = choice ? 'p' : 'label';
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            {showLabel && (
                <Label {...(choice ? {} : { htmlFor: inputId })} className={cx(TEXT_SM, 'font-medium text-[var(--ui-text)]')}>
                    {field.label}
                    {field.required === false && <span className="ml-1.5 font-normal text-[var(--ui-text-subtle)]">{t('chat_ask_form.optional', '(optional)')}</span>}
                </Label>
            )}
            {field.help && <p className={cx(TEXT_XS, 'text-[var(--ui-text-muted)]')}>{field.help}</p>}
            {choice ? <ChoiceControl {...props} /> : <InputControl {...props} />}
            {problem && <p role="alert" className={cx(TEXT_XS, 'text-[var(--ui-danger)]')}>{problem}</p>}
        </div>
    );
}

/** After the card: one quiet line, so the conversation reads on without a second copy of the form. */
function FoldedLine({ form, answered, t }: { form: AskForm; answered: boolean; t: Translate }) {
    const name = form.title || (form.fields.length === 1 ? form.fields[0].label : t('chat_ask_form.form', 'Form'));
    return (
        <div data-testid="ask-form-folded" className={cx(TEXT_SM, 'not-prose my-2 flex items-center gap-2 text-[var(--ui-text-muted)]')}>
            {answered
                ? <Check aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-success)]" />
                : <MessageSquareText aria-hidden="true" className="size-4 shrink-0" />}
            <span className="min-w-0 truncate">
                {answered
                    ? t('chat_ask_form.folded_answered', '{name}: filled in', { name })
                    : t('chat_ask_form.folded_skipped', '{name}: answered in the chat instead', { name })}
            </span>
        </div>
    );
}

export default function AskFormCard({ form, state, onAnswer = null, busy = false, hideTitle = false }: AskFormCardProps) {
    const { t, locale } = useTranslation();
    const baseId = useId();
    const [values, setValues] = useState<FormValues>(() => initialValues(form));
    const [tried, setTried] = useState(false);
    const [sent, setSent] = useState(false);
    const problems = useMemo(() => problemsOf(form, values), [form, values]);

    if (state.kind !== 'pending') return <FoldedLine form={form} answered={state.kind === 'answered'} t={t} />;

    const canSend = !!onAnswer && !busy && !sent;
    const quick = pickSends(form);
    const sendButton = hasSendButton(form);
    const send = (vals: FormValues) => {
        if (!onAnswer || busy || sent) return;
        if (Object.keys(problemsOf(form, vals)).length > 0) { setTried(true); return; }
        const reply = buildReply(form, vals, locale, t);
        // The chat drops an empty reply: the card would wait on it for good.
        if (!reply.text) return;
        setSent(true);
        onAnswer(reply);
    };
    const onSubmit = (e: FormEvent) => { e.preventDefault(); send(values); };
    const set = (id: string) => (v: FieldValue) => setValues(prev => ({ ...prev, [id]: v }));
    const title = hideTitle ? '' : form.title;
    // One quick question: its label is the question; a title above it would only repeat what the answer says.
    const showFieldLabel = !(quick && hideTitle && !form.title);

    return (
        <form
            onSubmit={onSubmit}
            noValidate
            aria-label={form.title || form.fields[0].label}
            data-testid="ask-form"
            className="not-prose my-3 flex w-full max-w-[560px] flex-col gap-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4"
        >
            {title && <h3 className={cx(TEXT_MD, 'm-0 font-semibold text-[var(--ui-text)]')}>{title}</h3>}
            {form.fields.map(f => (
                <FieldRow
                    key={f.id}
                    field={f}
                    value={values[f.id] ?? null}
                    inputId={`${baseId}-${f.id}`}
                    disabled={sent || !onAnswer || (quick && busy)}
                    t={t}
                    locale={locale}
                    showLabel={showFieldLabel}
                    problem={tried && problems[f.id] ? problemText(problems[f.id], f, t) : undefined}
                    onChange={set(f.id)}
                    onPickSend={quick && canSend ? (v) => { const next = { ...values, [f.id]: v }; setValues(next); send(next); } : undefined}
                />
            ))}
            {onAnswer && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className={cx(TEXT_XS, 'flex items-center gap-1.5 text-[var(--ui-text-subtle)]')}>
                        <CornerDownLeft aria-hidden="true" className="size-3.5" />
                        {t('chat_ask_form.or_type', 'Or just type your answer in the chat')}
                    </span>
                    {sendButton && (
                        <Button type="submit" variant="primary" icon={Send} disabled={!canSend} busy={sent}>
                            {form.submitLabel || t('chat_ask_form.send', 'Send')}
                        </Button>
                    )}
                </div>
            )}
        </form>
    );
}
