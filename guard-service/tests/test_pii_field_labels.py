import unittest

from app.services.pii.postprocess import _postprocess_entities


class FieldLabelTests(unittest.TestCase):
    def test_name_header_keeps_the_label_and_redacts_the_person(self):
        text = "| Naam | Status |\n| Lotte van Driel | Klaar |"
        spans = [
            {"category": "Person", "offset": text.index(word), "length": len(word)}
            for word in ("Naam", "Lotte van Driel")
        ]
        self.assertEqual(
            [e["text"] for e in _postprocess_entities(text, spans)], ["Lotte van Driel"]
        )
