import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { SelectField, ToggleField } from '@/features/flow-editor/components/fields';
import { Button } from '@/shared/ui';

import { methodOf } from './httpModel';
import { callbackAvailable, callbackDestination, DEFAULT_STATUSES, statusMode, validStatuses } from './httpOptions';
import { SuggestText } from '../declarative/rows/SuggestText';
import { Note } from '../shared/Note';
import { Warn } from '../shared/Warn';
import type { StepEditorProps } from '../types';

export function CallbackDelivery({ editor }: { editor: StepEditorProps }) {
    const t = useTranslation();
    const { ctx, draft, set, setMany } = editor;
    const enabled = draft.sendWaitCallback === true;
    if (methodOf(draft) !== 'POST' && !enabled) return null;
    const available = callbackAvailable(editor);
    const delivery = t('automation_waits.delivery', 'Use a fixed HTTPS POST to a trusted recipient. The request sends X-BeeFlow-Callback-Url and X-BeeFlow-Callback-Token. Only the response status is kept.');
    const policy = t('automation_callback.policy', 'Turning this on sets success to 2xx responses only. Bee Flow sends a fresh request every time.');
    return (
        <>
            <ToggleField
                label={t('automation_waits.send', 'Send the next wait’s callback URL and token')}
                description={delivery + ' ' + policy}
                value={enabled}
                onChange={(on) => on
                    ? setMany({ sendWaitCallback: true, acceptedStatuses: DEFAULT_STATUSES })
                    : set('sendWaitCallback', false)}
                disabled={ctx.disabled || (!enabled && !available)}
                testID="http-send-callback"
            />
            {(!available || (enabled && !callbackDestination(editor))) ? (
                <Warn>{t('automation_mobile_http.callback_path', 'Use a fixed HTTPS POST in the main flow. Turn off per-item runs and pagination. Connect this step directly to one external callback wait.')}</Warn>
            ) : null}
            {enabled && draft.acceptedStatuses !== DEFAULT_STATUSES ? (
                <Button
                    size="sm"
                    variant="secondary"
                    label={t('automation_callback.apply', 'Apply the required 2xx policy and disable automatic retries')}
                    onPress={() => set('acceptedStatuses', DEFAULT_STATUSES)}
                    disabled={ctx.disabled}
                    testID="http-apply-policy"
                />
            ) : null}
        </>
    );
}

export function ResponsePolicy({ editor, first }: { editor: StepEditorProps; first: boolean }) {
    const t = useTranslation();
    const { draft, set, ctx } = editor;
    const [editing, setEditing] = useState(false);
    const mode = editing ? 'custom' : statusMode(draft, first);
    const standard = { value: DEFAULT_STATUSES, label: t('automation_actions.http.default', 'Only 2xx responses') };
    const locked = draft.sendWaitCallback === true;
    const options = locked ? [standard] : [
        ...(mode === 'legacy' ? [{ value: 'legacy', label: t('automation_actions.http.legacy', 'Every status (existing behavior)'), disabled: true }] : []),
        standard,
        { value: 'all', label: t('automation_actions.http.all', 'Every status') },
        { value: 'custom', label: t('automation_actions.http.custom', 'Choose status codes') },
    ];
    const choose = (next: string) => {
        setEditing(next === 'custom');
        set('acceptedStatuses', next === 'custom' ? DEFAULT_STATUSES : next);
    };
    const spec = String(draft.acceptedStatuses ?? '');
    return (
        <>
            <SelectField
                label={t('automation_actions.http.status', 'Successful HTTP responses')}
                options={options}
                value={mode}
                onChange={choose}
                disabled={ctx.disabled || locked}
                testID="http-policy"
            />
            {mode === 'custom' ? (
                <SuggestText
                    label={t('automation_actions.http.codes', 'Accepted status codes')}
                    hint={t('automation_actions.http.ranges', 'Enter codes or inclusive ranges separated by commas.')}
                    error={validStatuses(spec) ? null : t('automation_mobile_http.codes', 'Use codes from 100 to 599. Separate codes or increasing ranges with commas, for example 200-299,404.')}
                    required
                    value={spec}
                    maxLength={200}
                    prompt="200-299,404"
                    onChange={(value) => set('acceptedStatuses', value)}
                    disabled={ctx.disabled}
                    testID="http-statuses"
                />
            ) : null}
            {first ? <Note>{t('automation_parallel.early', 'Each endpoint gets one attempt. The first accepted response stops the other reads. HTTP 200–299 is accepted unless you set different status codes. The group fails if every request fails.')}</Note> : null}
            {!locked && !first ? (
                <Note>{mode === 'legacy' || mode === 'all'
                    ? t('automation_actions.http.legacy_hint', 'Every response follows the success branch, even 401 or 503. The retry policy only covers failed requests such as timeouts.')
                    : t('automation_actions.http.hint', 'Other status codes cause a step error. GET and HEAD can retry temporary failures such as 429 or 503, respecting Retry-After.')}</Note>
            ) : null}
        </>
    );
}
