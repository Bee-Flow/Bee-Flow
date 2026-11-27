'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { titleFromFirstMessage, isPlaceholderTitle, FIRST_MESSAGE_TITLE_MAX } = require('./firstMessageTitle.mts');

describe('titleFromFirstMessage', () => {
    it('names a chat after a short first message as written', () => {
        assert.equal(titleFromFirstMessage('Maak een korte samenvatting van onze verhuisplanning.'),
            'Maak een korte samenvatting van onze verhuisplanning.');
    });

    it('puts a message on one line with single spaces', () => {
        assert.equal(titleFromFirstMessage('  Hello\n\n  there\tfriend  '), 'Hello there friend');
    });

    it('cuts a long message at a word, with an ellipsis', () => {
        const long = 'Please write a clear job description for a senior accountant who joins our tax team in January next year';
        const title = titleFromFirstMessage(long);
        assert.ok(title);
        assert.ok(title.endsWith('…'));
        assert.ok(Array.from(title).length <= FIRST_MESSAGE_TITLE_MAX + 1);
        assert.ok(long.startsWith(title.slice(0, -1)), 'cut on a word boundary');
    });

    it('drops markdown marks at the start of a line', () => {
        assert.equal(titleFromFirstMessage('## Quarterly report\n- revenue'), 'Quarterly report revenue');
    });

    it('leaves out the hidden template pick line', () => {
        assert.equal(titleFromFirstMessage('Fill in the quote\n[template:tpl_123]'), 'Fill in the quote');
    });

    it('has no title for a message without words', () => {
        assert.equal(titleFromFirstMessage(''), null);
        assert.equal(titleFromFirstMessage('   \n '), null);
        assert.equal(titleFromFirstMessage('[template:tpl_1]'), null);
        assert.equal(titleFromFirstMessage(null), null);
    });
});

describe('isPlaceholderTitle', () => {
    it('treats empty and "New Chat" in any case as no title', () => {
        assert.equal(isPlaceholderTitle(''), true);
        assert.equal(isPlaceholderTitle(null), true);
        assert.equal(isPlaceholderTitle('new chat'), true);
        assert.equal(isPlaceholderTitle(' New Chat '), true);
        assert.equal(isPlaceholderTitle('Moving plan'), false);
    });
});
