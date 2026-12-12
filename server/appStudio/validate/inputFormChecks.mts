/**
 * The finding about a field that stands outside a form: its value is never sent with a submit.
 * `message` and `hint` stay English (the AI builder reads them, type id included); `msg` is what a
 * person reads in the save and publication lists, in their language, naming the field by its label.
 */

type Msg = { key: string; values?: Record<string, string> };
type Finding = { code: string; severity: 'warning'; path: string; message: string; hint: string; msg: Msg };

export function outsideFormFinding(type: string, props: Record<string, unknown>, path: string): Finding {
    const label = typeof props.label === 'string' ? props.label.trim() : '';
    return {
        code: 'input.outside_form',
        severity: 'warning',
        path,
        message: `${type} sits outside a form — its value is never submitted.`,
        hint: 'Wrap it in a form component so an action can read it.',
        msg: label
            ? { key: 'studio_canvas.input_outside_form', values: { label } }
            : { key: 'studio_canvas.input_outside_form_unnamed' },
    };
}
