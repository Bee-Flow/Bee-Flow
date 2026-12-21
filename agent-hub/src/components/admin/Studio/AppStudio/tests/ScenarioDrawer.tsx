import { useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { Select } from '@/ui/fields';
import { ScenarioSpec, triggerExample } from './ScenarioSpec';
import { FormError, IntentField, NameField } from './TestFields';
import { testErrorText } from './actionWords';
import { readSpec, specText } from './testsModel';
import { noticeOfSave, useGuardedClose } from './testDrawerParts';
import { useSaveTest, type ScenarioTargets, type TestsApi } from './testsApi';
import type { PersonaInfo } from './screenSpec';

interface Props {
    kind: 'trigger' | 'access'; api: TestsApi; appId: string; disabled: boolean;
    kindField: ReactNode; scenarios: ScenarioTargets; personas: PersonaInfo[];
    words: Record<string, string>; onClose: () => void; onCreated: (testId: string) => void;
}

export function ScenarioDrawer({ kind, api, appId, disabled, kindField, scenarios, personas, words, onClose, onCreated }: Props) {
    const { t } = useTranslation();
    const save = useSaveTest(api, appId);
    const { tables, triggers } = scenarios;
    const [name, setName] = useState('');
    const [intent, setIntent] = useState('');
    const [triggerId, setTriggerId] = useState(triggers[0]?.id ?? '');
    const example = (id: string) => {
        const trigger = triggers.find(row => row.id === id);
        return specText(kind === 'trigger' && trigger ? triggerExample(trigger, tables) : { probes: [] });
    };
    const [text, setText] = useState(() => example(triggerId));
    const [error, setError] = useState<string | null>(null);
    const choose = (id: string) => {
        if (text === example(triggerId)) setText(example(id));
        setTriggerId(id);
    };
    const submit = () => {
        const read = readSpec(text);
        if ('error' in read) return setError(t('studio_tests.invalid_json', 'This is not valid JSON.'));
        const target = kind === 'trigger' ? { triggerId } : {};
        const said = intent.trim();
        const write = { kind, target, name: name.trim(), spec: read.spec, intent: said || null, ...(said ? { confirm: true } : {}) };
        setError(null);
        save.mutate({ testId: null, write }, {
            onSuccess: saved => { noticeOfSave(saved, t('studio_tests.saved', 'Saved')); onCreated(saved.test.id); },
            onError: e => setError(testErrorText(e, t, t('studio_tests.save_failed', 'The test could not be saved.'))),
        });
    };
    const guard = useGuardedClose(!!name.trim() || !!intent.trim() || text !== example(triggerId), onClose);
    const ready = name.trim() && (kind === 'trigger' ? !!triggerId : !!personas.length);
    const title = kind === 'trigger' ? t('studio_tests.add_trigger', 'New trigger test') : t('studio_tests.add_access', 'New access test');
    return (
        <Drawer open size="wide" onClose={guard.close} title={title}
            footer={<Button variant="primary" onClick={submit} busy={save.isPending} disabled={disabled || !ready}>{t('studio_tests.save', 'Save')}</Button>}>
            <div className="flex flex-col gap-4">
                {kindField}
                {kind === 'trigger' && (
                    <label className="flex flex-col gap-1 text-xs text-[var(--ui-text-muted)]">
                        {t('studio_tests.field_trigger', 'Record trigger')}
                        <Select value={triggerId} disabled={disabled} onChange={e => choose(e.target.value)}>
                            {triggers.map(row => <option key={row.id} value={row.id}>{words[`triggerId:${row.id}`]}</option>)}
                        </Select>
                    </label>
                )}
                <NameField value={name} onChange={setName} disabled={disabled} />
                <IntentField value={intent} onChange={setIntent} disabled={disabled} />
                <ScenarioSpec kind={kind} text={text} onChange={setText} tables={tables} personas={personas} disabled={disabled} />
                <FormError message={error} />
            </div>
            {guard.dialog}
        </Drawer>
    );
}
