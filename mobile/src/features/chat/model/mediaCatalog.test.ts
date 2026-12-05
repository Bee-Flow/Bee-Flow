/** Which generators the composer offers. */

import { browseGateFor, mediaGatesFor } from './mediaCatalog';

const FLAGS = { orgEnabledIntegrations: null, hasGoogleKey: false, hasElevenLabsKey: false };

it('offers images when the server says an image model is configured, Google or Azure', () => {
    expect(mediaGatesFor({ ...FLAGS, hasImageGen: true })).toEqual({ image: true, music: false, elevenlabs: false, video: false });
    expect(mediaGatesFor({ ...FLAGS, hasGoogleKey: true, hasImageGen: false }).image).toBe(false);
});

it('keeps music and video on the Google key', () => {
    expect(mediaGatesFor({ ...FLAGS, hasGoogleKey: true, hasImageGen: true })).toEqual({ image: true, music: true, elevenlabs: false, video: true });
});

it('follows the Google key for images when an older server does not say', () => {
    expect(mediaGatesFor({ ...FLAGS, hasGoogleKey: true }).image).toBe(true);
    expect(mediaGatesFor(FLAGS).image).toBe(false);
});

it('offers nothing the org switched off, and nothing before the flags arrive', () => {
    expect(mediaGatesFor({ ...FLAGS, orgEnabledIntegrations: ['music-gen'], hasGoogleKey: true, hasImageGen: true })).toEqual({
        image: false,
        music: true,
        elevenlabs: false,
        video: false,
    });
    expect(mediaGatesFor(null)).toEqual({ image: false, music: false, elevenlabs: false, video: false });
});

describe('browseGateFor', () => {
    it('needs a browser and an organisation that has not switched browsing off', () => {
        expect(browseGateFor(null)).toBe(false);
        expect(browseGateFor({ orgEnabledIntegrations: null, hasBrowser: false })).toBe(false);
        expect(browseGateFor({ orgEnabledIntegrations: null, hasBrowser: true })).toBe(true);
        expect(browseGateFor({ orgEnabledIntegrations: ['browser-fetch'], hasBrowser: true })).toBe(true);
        expect(browseGateFor({ orgEnabledIntegrations: ['image-gen'], hasBrowser: true })).toBe(false);
    });
});
