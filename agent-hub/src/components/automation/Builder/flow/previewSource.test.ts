import { describe, expect, it } from 'vitest';
import { previewData, previewSource, previewStepLabel } from './simulatedStep';

const t = (_key: string, value: string) => value;

describe('preview result labels', () => {
    it.each([
        [{ _dryRunRecorded: true }, 'From previous run'],
        [{ _dryRun: true, _fromScenario: true }, 'Saved answer'],
        [{ _dryRunRecorded: 'receipt' }, 'Previous result · action simulated'],
        [{ _dryRunSynthesised: true, _dryRunFallback: 'no_recording', _noRecording: true }, 'No matching result'],
        [{ _dryRunSynthesised: true, _dryRunFallback: 'synthetic_input' }, 'Sample data'],
    ])('labels the value and removes runner metadata only at the top level', (flags, label) => {
        const output = { ...flags, data: { _dryRun: true, value: 0 } };
        expect(previewSource(output, t)).toEqual(label);
        expect(previewData(output)).toEqual({ data: output.data });
        expect(previewSource(output, t)).toEqual(label);
    });

    it('never labels a held action as a new success', () => {
        const step = { status: 'success', stepType: 'integration_action' };
        expect(previewStepLabel({ ...step, output: { _dryRunSynthesised: true } }, t)).toBe('not carried out');
        expect(previewStepLabel({ ...step, output: { _dryRunRecorded: 'receipt' } }, t)).toBe('Previous result · action simulated');
    });

    it.each([null, '', false, 0, { files: [] }, [{ _dryRunRecorded: true }]])('keeps ordinary results unchanged', value => {
        expect(previewData(value)).toBe(value);
        expect(previewSource(value, t)).toBeNull();
    });
});
