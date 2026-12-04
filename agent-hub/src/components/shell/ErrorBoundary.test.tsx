import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ErrorBoundary from './ErrorBoundary';
import { buildStampedCacheKey, I18N_CACHE_PREFIX } from '../../utils/storageMigrations';

vi.mock('../../utils/clientErrorReporter', () => ({ reportClientError: () => {} }));

function Boom(): never {
    throw new Error('boom');
}

describe('root ErrorBoundary', () => {
    afterEach(() => localStorage.clear());

    it('speaks the language this browser shows, although the crash took the translation provider with it', () => {
        localStorage.setItem('beeflow_locale', 'nl');
        localStorage.setItem(buildStampedCacheKey(I18N_CACHE_PREFIX, 'nl'), JSON.stringify({
            data: {
                'error.something_went_wrong': 'Er ging iets mis',
                'error.reload_page': 'Pagina opnieuw laden',
                'error.try_again': 'Opnieuw proberen',
                'error.details': 'Details van de fout',
            },
        }));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        render(<ErrorBoundary label="root"><Boom /></ErrorBoundary>);
        expect(screen.getByText('Er ging iets mis')).toBeTruthy();
        expect(screen.getByText('Pagina opnieuw laden')).toBeTruthy();
        expect(screen.getByText('Opnieuw proberen')).toBeTruthy();
        expect(screen.getByText('Details van de fout')).toBeTruthy();
    });

    it('falls back to English without a cached catalogue', () => {
        localStorage.setItem('beeflow_locale', 'nl');
        vi.spyOn(console, 'error').mockImplementation(() => {});
        render(<ErrorBoundary label="root"><Boom /></ErrorBoundary>);
        expect(screen.getByText('Reload page')).toBeTruthy();
    });
});
