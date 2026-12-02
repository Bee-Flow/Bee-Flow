// A yes to what Bee just asked (./saysYes.ts): only a message that says nothing else.
import { expect, it } from 'vitest';
import { saysYes } from './saysYes';

it.each(['yes', 'Yes, do it', 'yes please!', 'OK', 'go ahead', 'Save and test', 'ja', 'Ja, doe maar', 'akkoord', 'oké, doe het'])('“%s” is a yes', (message) => {
    expect(saysYes(message)).toBe(true);
});

it.each(['', 'no', 'nee', 'yes, but make it shorter', 'and that', 'do the same for Friday', 'ja maar korter', 'test it on Monday', 'yes yes yes yes yes yes yes'])('“%s” is not', (message) => {
    expect(saysYes(message)).toBe(false);
});
