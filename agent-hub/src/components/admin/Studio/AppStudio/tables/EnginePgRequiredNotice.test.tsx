import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import EnginePgRequiredNotice from './EnginePgRequiredNotice';
import { enginePgRequired } from './engineGate';

/**
 * The refusal for a feature that needs the app's data on Postgres: read from a thrown request error
 * or a response body, and shown as a notice whose button moves the data, only where the server can.
 */

describe('enginePgRequired', () => {
    it('reads the code and details from a thrown request error', () => {
        const err = Object.assign(new Error('409 Conflict'), {
            status: 409, code: 'engine_pg_required', serverMessage: 'Move the data first.', details: { engine: 'sqlite', moveOnSave: true },
        });
        expect(enginePgRequired(err)).toEqual({ engine: 'sqlite', moveOnSave: true, message: 'Move the data first.' });
    });

    it('reads a parsed response body', () => {
        expect(enginePgRequired({ error: 'Ask the administrator.', code: 'engine_pg_required', details: { engine: 'sqlite', moveOnSave: false } }))
            .toEqual({ engine: 'sqlite', moveOnSave: false, message: 'Ask the administrator.' });
    });

    it('is null for any other error', () => {
        expect(enginePgRequired(new Error('boom'))).toBeNull();
        expect(enginePgRequired({ code: 'not_found' })).toBeNull();
        expect(enginePgRequired(null)).toBeNull();
        expect(enginePgRequired('engine_pg_required')).toBeNull();
    });
});

describe('EnginePgRequiredNotice', () => {
    it('shows nothing without a refusal', () => {
        const { container } = render(<EnginePgRequiredNotice refusal={null} onMove={() => {}} />);
        expect(container.firstChild).toBeNull();
    });

    it('offers to move the data when saving the data model moves it', async () => {
        const onMove = vi.fn();
        render(<EnginePgRequiredNotice refusal={{ engine: 'sqlite', moveOnSave: true, message: null }} onMove={onMove} />);
        expect(screen.getByRole('status')).toHaveTextContent('Move the data first');
        await userEvent.click(screen.getByRole('button', { name: 'Move the data' }));
        expect(onMove).toHaveBeenCalledTimes(1);
    });

    it('has no button on a server that keeps app data in SQLite', () => {
        render(<EnginePgRequiredNotice refusal={{ engine: 'sqlite', moveOnSave: false, message: null }} onMove={() => {}} />);
        expect(screen.getByRole('status')).toHaveTextContent('Ask the administrator');
        expect(screen.queryByRole('button')).toBeNull();
    });
});
