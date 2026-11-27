import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import TeamsAutoImportStatus from './TeamsAutoImportStatus';

describe('TeamsAutoImportStatus', () => {
    it('says the recorded meetings you organise are imported automatically', () => {
        render(<TeamsAutoImportStatus autoImport orgOff={false} />);
        expect(screen.getByText(/are imported automatically/)).toBeInTheDocument();
        expect(screen.queryByRole('link')).toBeNull();
    });

    it('offers Turn on (in Preferences) while it is off', () => {
        render(<TeamsAutoImportStatus autoImport={false} orgOff={false} />);
        expect(screen.getByText(/are not imported automatically/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Turn on' })).toHaveAttribute('href', '/app/settings/integrations');
    });

    it('says the admin turned it off, without a switch the member cannot use', () => {
        render(<TeamsAutoImportStatus autoImport={false} orgOff />);
        expect(screen.getByText(/your admin has turned automatic import off/)).toBeInTheDocument();
        expect(screen.queryByRole('link')).toBeNull();
    });
});
