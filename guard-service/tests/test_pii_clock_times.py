"""Opening hours and time ranges are not phone numbers (app/services/pii/clock_times.py)."""

import unittest

from app.services.pii.postprocess import _precision_filter


def _model_span(text, word, category):
    return {
        "text": word,
        "category": category,
        "label": category,
        "confidence": 0.9,
        "offset": text.index(word),
        "length": len(word),
        "source": "model",
    }


class ClockTimesTests(unittest.TestCase):
    def test_opening_hours_are_not_phone_numbers(self):
        for hours in (
            "08:30 to 17:00",
            "08:30 - 17:00",
            "08:30\u201317:00",
            "8:30 AM to 5:00 PM",
            "van 08.30 tot 17.00 uur",
            "09.00 - 12.00 / 13.00 - 17.00",
            "ma-vr 08:30-17:00",
            "08:30 17:00",
        ):
            text = f"The shop is open {hours}."
            ents = _precision_filter([_model_span(text, hours, "PhoneNumber")])
            self.assertEqual(ents, [], f"{hours} was kept as a PhoneNumber")

    def test_a_number_that_only_looks_a_little_like_hours_survives(self):
        for number in (
            "06.12 34.56",
            "06.12 10.20",
            "01.42.12.34.56",
            "06.12.10.20.30",
            "06 12 34 56 78",
            "020-1234567",
            "+31 08:30 17:00",
            "08:30 of 06-12345678",
            "08:30 Jansen 17:00",
        ):
            text = f"Bel {number} voor een afspraak."
            ents = _precision_filter([_model_span(text, number, "PhoneNumber")])
            self.assertEqual(len(ents), 1, f"{number} was dropped")

    def test_hours_are_only_dropped_as_a_phone_number(self):
        text = "Open 08:30 to 17:00."
        ents = _precision_filter(
            [_model_span(text, "08:30 to 17:00", "HealthInsuranceNumber")]
        )
        self.assertEqual(len(ents), 1)
