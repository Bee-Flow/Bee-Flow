"""Distinguish a literal field heading from a person value in the document."""

_COLUMN_LABELS = {
    "aantal",
    "adres",
    "datum",
    "e-mail",
    "email",
    "functie",
    "status",
    "telefoon",
    "voornaam",
    "achternaam",
}


def is_name_heading(text: str, start: int, end: int) -> bool:
    if text[start:end] != "Naam":
        return False
    before = text[text.rfind("\n", 0, start) + 1 : start].strip()
    if before not in ("", "|"):
        return False
    line_end = text.find("\n", end)
    remaining = text[end : line_end if line_end >= 0 else len(text)].lstrip(" ")
    if remaining.startswith(":"):
        return True
    separator = remaining[:1]
    return (
        separator in ("|", "\t")
        and remaining[1:].split(separator, 1)[0].strip().casefold() in _COLUMN_LABELS
    )
