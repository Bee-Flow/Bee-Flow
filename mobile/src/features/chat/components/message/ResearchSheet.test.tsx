/**
 * The sheet behind "Show activity": each question with its status, time and model, what it searched and read, its
 * notes as markdown with links that open, the check, and the model that wrote the answer.
 */

import { fireEvent, screen, within } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import React from 'react';

import { endResearchView, type ResearchView } from '@/shared/stream';
import { finished, researching, T0 } from '@/shared/stream/mirror/research.fixture';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { ResearchSheet } from './ResearchSheet';


const open = (view: ResearchView) => renderScreen(<ResearchSheet view={view} visible onClose={jest.fn()} />);
const HIDDEN = { includeHiddenElements: true };

it('is headed by the investigation, with its summary, the model that wrote the answer and the run totals', async () => {
    await open(finished());
    expect(screen.getByText('Investigation: VAT on e-bikes')).toBeTruthy();
    const summary = within(screen.getByTestId('research-summary'));
    expect(summary.getByText('Investigated 2 questions in 1 min 15 s')).toBeTruthy();
    expect(summary.getByTestId('research-written-with').props.children).toBe('Answer written with Deep Thinking');
    expect(summary.getByTestId('research-run-stats').props.children).toBe('6 model calls · 1,234 tokens');
});

it('shows each question with its status, its time and the tier and model it ran on', async () => {
    await open(finished());
    const first = screen.getByTestId('research-section-s1');
    expect(within(first).getByText('Which VAT rate applies to e-bikes?')).toBeTruthy();
    expect(within(screen.getByTestId('research-step-meta-s1')).getByText('Done · 4 s')).toBeTruthy();
    const second = screen.getByTestId('research-step-meta-s2');
    expect(within(second).getByText('Done · 5 s · Think · model-think')).toBeTruthy();
});

it('lists what a step searched and read, one row per call, by kind', async () => {
    await open(finished());
    const rows = within(screen.getByTestId('research-activity-s2')).getAllByTestId('research-activity-row-read', HIDDEN);
    expect(rows).toHaveLength(1);
    expect(within(rows[0]!).getByText('Read: example.org/vat')).toBeTruthy();
    expect(screen.queryByTestId('research-activity-s1')).toBeNull();
});

it('draws the findings as markdown, and a link in them opens in the browser', async () => {
    const browser = jest.spyOn(WebBrowser, 'openBrowserAsync').mockResolvedValue({ type: WebBrowser.WebBrowserResultType.OPENED } as never);
    await open(finished());
    const findings = within(screen.getByTestId('research-findings-s1'));
    expect(findings.getByText('Findings')).toBeTruthy();
    await fireEvent.press(findings.getByText('the rules'));
    expect(browser).toHaveBeenCalledWith('https://example.org/vat', { createTask: false });
});

it('says so when a question found nothing, and why', async () => {
    await open(finished());
    const second = within(screen.getByTestId('research-section-s2'));
    expect(second.getByText('Nothing found for this question.')).toBeTruthy();
    expect(second.getByText('No notes came back')).toBeTruthy();
});

it('names the kinds of source a step was allowed', async () => {
    await open(finished());
    expect(within(screen.getByTestId('research-section-s2')).getByText('Your sources')).toBeTruthy();
    expect(within(screen.getByTestId('research-section-s1')).getByText('Web')).toBeTruthy();
});

it('ends with the check: its follow-up questions and where the sources disagree', async () => {
    await open(finished());
    const review = within(screen.getByTestId('research-review'));
    expect(review.getByText('Check: 1 follow-up question added')).toBeTruthy();
    expect(review.getByText('Sources disagree')).toBeTruthy();
    expect(review.getByText('• Two sites give different dates')).toBeTruthy();
});

it('shows a run in progress: the question being worked on, with no findings yet', async () => {
    await open(researching());
    expect(within(screen.getByTestId('research-step-meta-s1')).getByText('Working… · Fast · model-fast')).toBeTruthy();
    expect(within(screen.getByTestId('research-section-s2')).queryByText('Nothing found for this question.')).toBeNull();
    expect(screen.queryByTestId('research-written-with')).toBeNull();
});

it('marks a step the person stopped as stopped, not as an error', async () => {
    await open(endResearchView(researching(), 'stopped', T0 + 3_000) as ResearchView);
    const meta = within(screen.getByTestId('research-step-meta-s1'));
    expect(meta.getByText(/^Stopped/)).toBeTruthy();
    expect(within(screen.getByTestId('research-section-s1')).queryByText('The model call failed')).toBeNull();
});

it('draws a run of the earlier version as its questions and notes, without the totals', async () => {
    const live = finished();
    await open({ ...live, legacy: true, review: null });
    expect(screen.queryByTestId('research-summary')).toBeNull();
    expect(screen.getByTestId('research-section-s1')).toBeTruthy();
});
