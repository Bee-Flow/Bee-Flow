import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AvatarGenerator, { type GenerateAvatar } from './AvatarGenerator';

/**
 * "Generate with AI" in the avatar picker: one click on Generate makes an
 * avatar in the default style; the person's own text goes along when typed;
 * nothing is used until "Use this"; a failure is a plain sentence.
 */

afterEach(() => { cleanup(); });

function setup(generate: GenerateAvatar) {
    const onUse = vi.fn();
    const onCancel = vi.fn();
    render(<AvatarGenerator generate={generate} onUse={onUse} onCancel={onCancel} />);
    return { onUse, onCancel, ui: userEvent.setup() };
}

const images = (...urls: string[]) => {
    let i = 0;
    return vi.fn<GenerateAvatar>(async () => urls[Math.min(i++, urls.length - 1)]);
};

describe('AvatarGenerator', () => {
    it('makes an avatar in the default style with one click, and uses it only on "Use this"', async () => {
        const generate = images('data:image/png;base64,AAA');
        const { onUse, ui } = setup(generate);

        await ui.click(screen.getByRole('button', { name: 'Generate' }));

        expect(generate).toHaveBeenCalledWith({ style: 'illustration' });
        const preview = await screen.findByRole('img', { name: 'Your new avatar' });
        expect(preview).toHaveAttribute('src', 'data:image/png;base64,AAA');
        expect(onUse).not.toHaveBeenCalled();

        await ui.click(screen.getByRole('button', { name: 'Use this' }));
        expect(onUse).toHaveBeenCalledWith('data:image/png;base64,AAA');
    });

    it('sends the chosen style and the person\'s own text', async () => {
        const generate = images('data:image/png;base64,BBB');
        const { ui } = setup(generate);

        await ui.click(screen.getByRole('button', { name: 'Pixel art' }));
        await ui.type(screen.getByLabelText('Describe your avatar (optional)'), '  a fox with round glasses ');
        await ui.click(screen.getByRole('button', { name: 'Generate' }));

        expect(generate).toHaveBeenCalledWith({ style: 'pixel', description: 'a fox with round glasses' });
    });

    it('"Try again" asks for a new image with the same choices', async () => {
        const generate = images('data:image/png;base64,ONE', 'data:image/png;base64,TWO');
        const { onUse, ui } = setup(generate);

        await ui.click(screen.getByRole('button', { name: 'Watercolour' }));
        await ui.type(screen.getByLabelText('Describe your avatar (optional)'), 'a lighthouse');
        await ui.click(screen.getByRole('button', { name: 'Generate' }));
        await screen.findByRole('img', { name: 'Your new avatar' });

        await ui.click(screen.getByRole('button', { name: 'Try again' }));
        expect(generate).toHaveBeenCalledTimes(2);
        expect(generate.mock.calls[1][0]).toEqual({ style: 'watercolour', description: 'a lighthouse' });
        expect(await screen.findByRole('img', { name: 'Your new avatar' })).toHaveAttribute('src', 'data:image/png;base64,TWO');

        await ui.click(screen.getByRole('button', { name: 'Use this' }));
        expect(onUse).toHaveBeenCalledWith('data:image/png;base64,TWO');
    });

    it('says plainly when the image limit is reached, and never shows the server\'s own words', async () => {
        const refused = Object.assign(new Error('You can create 5 images per day.'), { status: 429 });
        const { ui } = setup(vi.fn<GenerateAvatar>().mockRejectedValueOnce(refused).mockRejectedValueOnce(Object.assign(new Error('upstream xyz'), { status: 502 })));

        await ui.click(screen.getByRole('button', { name: 'Generate' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('You have reached your image limit for now. Try again later.');

        await ui.click(screen.getByRole('button', { name: 'Generate' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The avatar could not be made. Try again in a moment.');
        expect(screen.queryByText(/xyz/)).toBeNull();
        expect(screen.queryByRole('img', { name: 'Your new avatar' })).toBeNull();
    });

    it('goes back on Cancel without generating', async () => {
        const generate = images('data:image/png;base64,AAA');
        const { onCancel, ui } = setup(generate);
        await ui.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(generate).not.toHaveBeenCalled();
    });
});
