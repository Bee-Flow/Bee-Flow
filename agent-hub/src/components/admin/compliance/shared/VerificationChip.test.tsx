import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import VerificationChip, { VERIFICATION_KINDS } from './VerificationChip';
import { omitted } from '@/test/mocks';
import type { ComponentProps } from 'react';
import { TEXT_XS } from '@/ui/cx';

describe('VerificationChip — measured vs declared must never look alike', () => {
    it('automated: solid border-default hairline, one ScanSearch glyph, the existing label + hint', () => {
        render(<VerificationChip verification="automated" />);
        const chip = screen.getByTestId('verification-chip');
        expect(chip.style.border).toBe('1px solid var(--border-default)');
        expect(chip.style.borderRadius).toBe('999px');
        expect(chip.style.padding).toBe('1px 7px');
        expect(chip.querySelectorAll('svg')).toHaveLength(1);
        expect((chip.querySelector('svg') as unknown as HTMLElement).style.width).toBe('11px');
        expect(chip).toHaveTextContent('Verified automatically');
        expect(chip).toHaveAttribute('title', 'This result is evaluated from live system state and telemetry.');
        expect(chip.className).toContain(TEXT_XS);
        expect(chip.className).toContain('text-[var(--text-secondary)]');
    });

    it('attestation: the border is DASHED in tertiary text colour, with the PenLine glyph', () => {
        render(<VerificationChip verification="attestation" />);
        const chip = screen.getByTestId('verification-chip');
        expect(chip.style.border).toBe('1px dashed var(--text-tertiary)');
        expect(chip.querySelectorAll('svg')).toHaveLength(1);
        expect(chip).toHaveTextContent('Self-attested');
        expect(chip.getAttribute('title')).toMatch(/administrator declared/);
    });

    it('hybrid: solid border with both glyphs', () => {
        render(<VerificationChip verification="hybrid" />);
        const chip = screen.getByTestId('verification-chip');
        expect(chip.style.border).toBe('1px solid var(--border-default)');
        expect(chip.querySelectorAll('svg')).toHaveLength(2);
        expect(chip).toHaveTextContent('Verified + attested');
    });

    it('minimal: glyph + label at 12px, no border or padding (the attention list meta line)', () => {
        render(<VerificationChip verification="attestation" minimal />);
        const chip = screen.getByTestId('verification-chip');
        expect(chip.style.border).toBe('');
        expect(chip.style.padding).toBe('');
        expect(chip.className).toContain(TEXT_XS);
        expect((chip.querySelector('svg') as unknown as HTMLElement).style.width).toBe('10px');
        expect(chip).toHaveTextContent('Self-attested');
    });

    it('compact: automated is only its glyph, with the label for screen readers and the hint as title', () => {
        render(<VerificationChip verification="automated" compact />);
        const chip = screen.getByTestId('verification-chip');
        expect(chip).toHaveAttribute('data-compact', 'true');
        expect(chip.style.border).toBe('');
        expect(chip.querySelectorAll('svg')).toHaveLength(1);
        expect(chip.querySelector('.sr-only')).toHaveTextContent('Verified automatically');
        expect(chip).toHaveAttribute('title', 'This result is evaluated from live system state and telemetry.');
    });

    it('compact keeps the bordered chip for the exceptions: attestation (dashed) and hybrid', () => {
        const { rerender } = render(<VerificationChip verification="attestation" compact />);
        let chip = screen.getByTestId('verification-chip');
        expect(chip.style.border).toBe('1px dashed var(--text-tertiary)');
        expect(chip).toHaveTextContent('Self-attested');
        expect(chip).not.toHaveAttribute('data-compact');
        rerender(<VerificationChip verification="hybrid" compact />);
        chip = screen.getByTestId('verification-chip');
        expect(chip.style.border).toBe('1px solid var(--border-default)');
        expect(chip).toHaveTextContent('Verified + attested');
    });

    it('an unknown or missing verification renders nothing, and the kind list is the contract vocabulary', () => {
        const { container, rerender } = render(<VerificationChip verification="manual" />);
        expect(container).toBeEmptyDOMElement();
        rerender(<VerificationChip {...omitted<ComponentProps<typeof VerificationChip>>()} />);
        expect(container).toBeEmptyDOMElement();
        expect(VERIFICATION_KINDS).toEqual(['automated', 'attestation', 'hybrid']);
    });
});
