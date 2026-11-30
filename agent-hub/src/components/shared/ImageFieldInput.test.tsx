import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import ImageFieldInput from './ImageFieldInput';

const PNG = 'data:image/jpeg;base64,/9j/AAAA';

describe('the image field of a document template', () => {
    beforeEach(() => cleanup());

    it('a chosen picture is made smaller and stored as the field value', async () => {
        const onChange = vi.fn();
        const prepare = vi.fn(async () => ({ dataUrl: PNG }));
        render(<ImageFieldInput value={undefined} onChange={onChange} prepare={prepare} />);
        await userEvent.upload(screen.getByLabelText('Choose an image'), new File(['x'], 'photo.png', { type: 'image/png' }));
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith(PNG);
    });

    it('shows the picture, and Remove clears it', async () => {
        const onChange = vi.fn();
        render(<ImageFieldInput value={PNG} onChange={onChange} prepare={async () => ({ dataUrl: PNG })} />);
        expect(screen.getByRole('img', { name: 'The chosen image' })).toHaveAttribute('src', PNG);
        await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
        expect(onChange).toHaveBeenCalledWith(undefined);
    });

    it('says plainly when a picture is too large', async () => {
        const onChange = vi.fn();
        render(<ImageFieldInput value={undefined} onChange={onChange} prepare={async () => ({ error: 'too_large' as const })} />);
        await userEvent.upload(screen.getByLabelText('Choose an image'), new File(['x'], 'huge.png', { type: 'image/png' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(/too large/);
        expect(onChange).not.toHaveBeenCalled();
    });
});
