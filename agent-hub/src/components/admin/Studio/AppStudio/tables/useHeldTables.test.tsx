import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { asBuilder } from '../collab/buildRights.testkit';
import type { PendingChange } from '../collab/collabApi';
import { HeldConnectorsNote, HeldTableNote, heldConnectorIds, heldTableIds } from './useHeldTables';

/** Which tables and connections a waiting change is about, and what the designer says about it to whom. */

const change = (part: string, over: Partial<PendingChange> = {}): PendingChange => ({
    id: part, target: 'data_model', part, reasons: [], status: 'pending', createdBy: null, decidedBy: null, createdAt: null, decidedAt: null, ...over,
});

const CHANGES = [
    change('model:table:tbl_a'), change('model:recipe:tbl_b'), change('model:access'), change('model:connector:conn_1'),
    change('model:table:tbl_c', { status: 'confirmed' }), change('model:connector:conn_2', { status: 'rejected' }), change('scr_home', { target: 'definition' }),
];

describe('held tables', () => {
    it('a waiting change of a table or of its recipe marks that table; access, a connector or a decided change marks none', () => {
        expect([...heldTableIds(CHANGES)]).toEqual(['tbl_a', 'tbl_b']);
    });

    it('a waiting change of a connection marks that connection, and the Connectors tab says so by its name', () => {
        const held = heldConnectorIds(CHANGES);
        expect([...held]).toEqual(['conn_1']);
        render(asBuilder(<HeldConnectorsNote connectors={[{ id: 'conn_1', name: 'Orders feed' }, { id: 'conn_2', name: 'Stock' }]} held={held} />));
        expect(screen.getByRole('note')).toHaveTextContent('A change to the connection “Orders feed” waits for the owner of the app. Until they confirm it, the connection is shown as it is.');
        expect(screen.getByRole('note')).not.toHaveTextContent('Stock');
    });

    it('a builder is told the change waits for the owner, never that it is theirs to decide', () => {
        render(asBuilder(<HeldTableNote />));
        expect(screen.getByRole('note')).toHaveTextContent('A change to this table waits for the owner of the app. Until they confirm it, the table is shown as it is.');
    });
});
