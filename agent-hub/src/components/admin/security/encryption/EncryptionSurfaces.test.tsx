import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import EncryptionSurfaces from './EncryptionSurfaces';
import { ENCRYPTION_SURFACES, serverReadAt } from './encryptionSurfaces';

const readOf = (id: string) => screen.getByTestId(`surface-read-${id}`).textContent;

describe('EncryptionSurfaces', () => {
    it('lists every surface with what, key and whether the server can read it', () => {
        render(<EncryptionSurfaces tier="zk" />);
        for (const s of ENCRYPTION_SURFACES) {
            const row = screen.getByTestId(`surface-${s.id}`);
            expect(within(row).getAllByRole('cell').length).toBe(3);
        }
        expect(screen.getByRole('table')).toBeInTheDocument();
    });

    it('on Zero-knowledge the server reads a chat never, an app only with automations allowed, and the knowledge base always', () => {
        render(<EncryptionSurfaces tier="zk" />);
        expect(readOf('chats')).toBe('No');
        expect(readOf('apps')).toBe('Only where automations are allowed');
        expect(readOf('automations')).toBe('Only where automations are allowed');
        expect(readOf('kb')).toBe('Yes, the server can read it');
    });

    it('on Managed the server holds the key, so it can read everything', () => {
        render(<EncryptionSurfaces tier="managed" />);
        for (const s of ENCRYPTION_SURFACES) expect(readOf(s.id)).toBe('Yes, the server can read it');
    });

    it('with encryption off nothing is encrypted, except that the knowledge base was never', () => {
        for (const s of ENCRYPTION_SURFACES) expect(serverReadAt('none', s)).toBe(s.id === 'kb' ? 'always' : 'plain');
    });
});
