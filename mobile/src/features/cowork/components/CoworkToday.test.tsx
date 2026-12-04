/**
 * Cowork's day on the hub: today's runs and what is still to come, the month's AI cost, and the organisation's budget
 * notice only from 80%. A task's status reads its last run's outcome from the same answer.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { CoworkToday } from './CoworkToday';
import { readHome, todayBounds } from '../api/home';
import { budgetNotice, costLine, todayWord } from '../model/home';
import { taskStatus } from '../model/taskStatus';

jest.setTimeout(60_000);
const mockPush = jest.fn();
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter(() => mockPush));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const t = (_k: string, en: string, params?: Record<string, unknown>) => en.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m));

const HOME = {
    how: {},
    today: [
        { kind: 'ran', itemId: 'c1', title: 'Weekly digest', at: '2026-12-04T08:00:00Z', status: 'success', runId: 'r1' },
        { kind: 'ran', itemId: 'c2', title: 'Invoices', at: '2026-12-04T09:00:00Z', status: 'error', runId: 'r2' },
        { kind: 'next', itemId: 'c3', title: 'Agenda', at: '2026-12-04T15:00:00Z', status: null, runId: null },
    ],
    cost: { byCurrency: { EUR: 1.2 }, calls: 14 },
    budget: { percent: 86 },
    outcomes: { c1: 'nothing_to_do' },
};

beforeEach(() => jest.clearAllMocks());

describe('CoworkToday', () => {
    it('shows today, the month cost and the budget notice, and opens a task', async () => {
        (api.get as jest.Mock).mockResolvedValue(HOME);
        await renderScreen(<CoworkToday />);
        expect(await screen.findByText('Weekly digest')).toBeTruthy();
        expect(screen.getByText('Did not finish')).toBeTruthy();
        expect(screen.getByText('Still to come')).toBeTruthy();
        expect(screen.getByText('AI this month: €1.20')).toBeTruthy();
        expect(screen.getByTestId('cowork-budget-notice')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-today-next-c3'));
        expect(mockPush).toHaveBeenCalledWith('/cowork/c3');
        expect(api.get).toHaveBeenCalledWith('/api/cowork/home', expect.objectContaining({ query: expect.objectContaining({ from: expect.any(String), to: expect.any(String) }) }));
    });

    it('draws nothing on a quiet day without a budget', async () => {
        (api.get as jest.Mock).mockResolvedValue({ how: {}, today: [], cost: null, budget: null, outcomes: {} });
        await renderScreen(<CoworkToday />);
        await waitFor(() => expect(api.get).toHaveBeenCalled());
        expect(screen.queryByText('Today')).toBeNull();
        expect(screen.queryByTestId('cowork-budget-notice')).toBeNull();
    });
});

describe('the home model', () => {
    it('warns from 80% and says used up from 100%', () => {
        const now = new Date(2026, 11, 4);
        expect(budgetNotice(79, t, 'en', now)).toBeNull();
        expect(budgetNotice(null, t, 'en', now)).toBeNull();
        expect(budgetNotice(80, t, 'en', now)).toEqual({ tone: 'warning', text: 'Your organisation has used 80% of this month’s AI budget. When it is used up, assignments wait until January 1.' });
        expect(budgetNotice(100, t, 'en', now)?.tone).toBe('error');
    });

    it('says the month cost only when there is one', () => {
        expect(costLine(null, t, 'en')).toBeNull();
        expect(costLine({ byCurrency: {}, calls: 0 }, t, 'en')).toBeNull();
        expect(costLine({ byCurrency: { USD: 2, EUR: 0.5 }, calls: 3 }, t, 'en')).toBe('AI this month: €0.50');
    });

    it('names what became of each entry, and the day is the phone’s', () => {
        expect(['success', 'error', 'running', 'needs_review'].map((status) => todayWord({ kind: 'ran', status }, t))).toEqual(['Done', 'Did not finish', 'Running now', 'Waits for you']);
        const { from, to } = todayBounds(new Date(2026, 11, 4, 15, 30));
        expect(Date.parse(to) - Date.parse(from)).toBe(24 * 3600 * 1000);
        expect(new Date(from).getHours()).toBe(0);
    });

    it('lets a run with nothing to do read as such', () => {
        const home = readHome(HOME);
        const item = { id: 'c1', title: 'x', prompt: '', isActive: false, inactiveReason: 'ended', lastStatus: 'success', lastRunAt: '2026-12-04T08:00:00Z', runCount: 1 };
        expect(taskStatus(item as never, [], null, home.outcomes.c1 ?? null)).toBe('nothing');
    });
});
