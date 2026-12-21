"""Title-neutral tests for the ROM narrative semantic layer."""

import json
import tempfile
import unittest
from pathlib import Path

import rom_text_cache as cache
import rom_text_semantics as semantics


class RomTextSemanticsTests(unittest.TestCase):
    def test_usage_and_intrinsic_event_predicate_are_preserved(self):
        book = {
            "rom": "a" * 64,
            "actors": [],
            "records": [
                {"id": "t1", "role": "message", "pool": "p", "rawHex": "01", "text": "甲", "tokens": []},
                {"id": "t2", "role": "message", "pool": "p", "rawHex": "02", "text": "乙", "tokens": []},
            ],
            "branches": [], "interactions": [], "routes": [], "codeSelections": [], "questions": [],
            "glyphs": [],
            "events": [{"kind": "selector-row", "target": "t2", "area": 3, "flag": 9, "option": 1}],
        }
        semantics.enrich(book)
        sem = book["semantic"]
        self.assertEqual(sem["recordUsage"]["records"]["t1"]["category"], "unlinked-text-candidate")
        self.assertEqual(sem["eventConditions"][0]["status"], "intrinsic-proven")
        self.assertEqual(sem["unresolvedConditions"], [])
        self.assertEqual(sem["eventConditions"][0]["intrinsic"]["flag"], 9)

    def test_cache_join_requires_rom_key_and_keeps_candidates_separate(self):
        out = {
            "rom": "b" * 64,
            "actors": [{"id": "face/3", "kind": "portrait", "index": 3, "table": 100, "at": 200, "resource": 300}],
            "glyphs": [{"first": 0x8500, "code": 0x8503, "text": "甲"}],
        }
        with tempfile.TemporaryDirectory() as root:
            p = Path(root) / "cache.json"
            p.write_text(json.dumps({
                "rom": out["rom"],
                "portraits": [{"id": "face/3", "slot": 3, "entry": 200, "pointer": 300, "name": "缓存名"}],
                "fonts": [{"glyphs": [{"code": "8503", "char": "甲"}]}],
            }), encoding="utf8")
            evidence = cache.load(p, out)
        self.assertEqual(evidence["portraits"]["face/3"]["name"], "缓存名")
        self.assertIn("8500:8503", evidence["glyphs"])
        semantics.enrich(out, {"semanticEvidence": evidence})
        self.assertEqual(out["actors"][0]["identity"], "cache-candidate")
        self.assertEqual(out["semantic"]["glyphEvidence"]["cacheSame"], 1)

    def test_cache_from_another_rom_is_rejected(self):
        out = {"rom": "a" * 64, "actors": [], "glyphs": []}
        with tempfile.TemporaryDirectory() as root:
            p = Path(root) / "cache.json"
            p.write_text(json.dumps({"rom": "b" * 64, "portraits": [], "fonts": []}), encoding="utf8")
            self.assertEqual(cache.load(p, out), {})
