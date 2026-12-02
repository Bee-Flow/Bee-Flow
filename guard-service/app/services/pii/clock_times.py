"""Clock times and opening hours, which a model span for a phone number may turn out to be."""

from __future__ import annotations

import re

# A time of day is never a phone number, however Dutch "06:42" looks. Caught by
# the digit floor too, but stated explicitly so `12:34:56` (6 digits, still a
# clock) cannot creep back in if a minimum is ever lowered.
_TIME_OF_DAY_RE = re.compile(r"^\s*\d{1,2}[:.]\d{2}(?::\d{2})?\s*$")

# A RANGE or a list of clock times is no phone number, as opening hours write it:
# "08:30 to 17:00", "09.00 - 12.00 / 13.00 - 17.00", "ma-vr 8:30-17:00 uur". The
# digit floor does not catch these (two times are eight digits).
#
# A span is dropped only when EVERY digit in it belongs to a valid clock time and
# every word between them is one that opening hours are written with: a number
# of any other shape beside the times ("8:30 of 06-12345678") keeps the span.
# Dotted times count only when something other than a space joins them: "06.12
# 10.20" may be a number in pairs, "06.12 - 10.20" is a range.
_CLOCK_RE = re.compile(
    r"(?<![\d.:])(?:[01]?\d|2[0-4])([:.])[0-5]\d(?::[0-5]\d)?(?![\d:]|\.\d)"
)
_CLOCK_WORD_RE = re.compile(r"[^\W\d_]+")
_CLOCK_WORDS = frozenset(
    "to till until and or from between am pm a m h hrs hours o clock"
    " tot t m en of van tussen uur u"
    " bis und oder von zwischen uhr à et ou de a y e i o"
    " mon monday tue tuesday wed wednesday thu thursday fri friday sat saturday sun sunday"
    " ma maandag di dinsdag wo woensdag do donderdag vr vrijdag za zaterdag zo zondag"
    " mo montag dienstag mi mittwoch donnerstag fr freitag sa samstag so sonntag".split()
)


def is_clock_times(word: str) -> bool:
    """Nothing but clock times and the words that join them."""
    if _TIME_OF_DAY_RE.match(word):
        return True
    clocks = list(_CLOCK_RE.finditer(word))
    if not clocks:
        return False
    rest = _CLOCK_RE.sub(" ", word)
    if any(ch.isdigit() for ch in rest) or "+" in rest:
        return False
    if any(w.lower() not in _CLOCK_WORDS for w in _CLOCK_WORD_RE.findall(rest)):
        return False
    if len(clocks) > 1 and any(m.group(1) == "." for m in clocks):
        return all(
            word[a.end() : b.start()].strip()
            for a, b in zip(clocks, clocks[1:], strict=False)
        )
    return True
