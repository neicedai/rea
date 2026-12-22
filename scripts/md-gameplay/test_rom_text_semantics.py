"""Title-neutral tests for the ROM narrative semantic layer."""

import json
import tempfile
import unittest
from pathlib import Path

import rom_text_cache as cache
import rom_gameplay_static as static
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

    def test_static_mechanics_keeps_category_counts_and_provenance(self):
        mechanics = static.from_reports({
            "rules.json": {
                "rules": [{"id": "damage.direct", "formula": ["attack", "defense"]}],
                "unknowns": ["special action"],
            },
            "ai.json": {"decisions": [{"targetScore": 3}]},
        })
        self.assertEqual(mechanics["format"], "rea.rom-static-mechanics/1")
        self.assertGreaterEqual(mechanics["battle"]["count"], 1)
        self.assertGreaterEqual(mechanics["ai"]["count"], 1)
        self.assertEqual(mechanics["battle"]["count"], len(mechanics["battle"]["candidates"]))
        self.assertTrue(mechanics["battle"]["candidates"][0]["path"].startswith("/"))
        self.assertEqual(mechanics["unknowns"][0]["source"], "rules.json")
        self.assertIn("ruleCandidates", mechanics["growth"])

    def test_growth_cache_preserves_triplets_and_promotion_rows(self):
        result = static.growth_from_cache({"combat": {
            "allies": [{"id": 0, "name": "甲", "job": 1, "level": 1, "growth": [{
                "job": 1, "offset": 200, "stats": {"hp": [1, 2, 40]},
                "spells": [{"level": 4, "id": 2}],
            }]}],
            "promotions": [{"job": 1, "standard": 13}],
            "jobs": [{"id": 1, "name": "骑士"}],
        }})
        self.assertEqual(result["format"], "rea.rom-growth-cache/1")
        self.assertEqual(result["allies"][0]["growth"][0]["stats"]["hp"]["values"], [1, 2, 40])
        self.assertEqual(result["allies"][0]["growth"][0]["stats"]["hp"]["fields"], ["curve", "base", "goal"])
        self.assertEqual(result["promotions"][0]["standard"], 13)
        self.assertEqual(result["formula"]["level"]["limits"]["unpromotedJob"]["max"], 40)
        self.assertEqual(result["formula"]["experience"]["pool"]["damageOrDefeatCap"], 49)

    def test_equipment_cache_keeps_item_skill_and_recalc_contract(self):
        result = static.equipment_from_cache({"combat": {
            "items": [{"id": 3, "offset": 100, "classes": 4, "effects": [[6, 2], [255, 0]]}],
            "skills": [{"id": 0, "key": 0, "mp": 3, "power": 15}],
            "handlers": [{"id": 0, "handler": 45064}],
        }})
        self.assertEqual(result["format"], "rea.rom-equipment-cache/1")
        self.assertEqual(result["items"][0]["effects"][0], [6, 2])
        self.assertEqual(result["coverage"]["skillRows"], 1)
        self.assertIn("classAllowed", result["formula"])

    def test_skill_effect_report_is_preserved(self):
        result = static.skill_effect_from_reports({"spec": {"rules": [{
            "id": "skill.effect.af9c", "basis": "derived", "parameters": {
                "dispatch": {"entry": 1}, "entries": {"0": {"effect": {"kind": "damage"}}}
            }
        }]}})
        self.assertEqual(result["format"], "rea.rom-skill-effect/1")
        self.assertEqual(result["entries"]["0"]["effect"]["kind"], "damage")

    def test_combat_formula_keeps_hit_critical_and_status_contract(self):
        result = static.combat_formula_from_reports({"spec": {"rules": [
            {"id": "damage.direct.a9dc", "title": "普通物理攻击", "parameters": {
                "program": [["hit", [">", "roll", 0]]],
                "evasion": {"otherwise": 32}, "critical": {"rows": [{"bound": 4}]},
                "variance": {"rng": {"multiplier": 13, "increment": 7}},
            }},
            {"id": "skill.effect.af9c", "parameters": {
                "random": {"multiplier": 13}, "entries": {
                    "3": {"id": 3, "effect": {"kind": "status", "set": 12288}},
                    "8": {"id": 8, "effect": {"kind": "queued-state", "set": 48}},
                    "0": {"id": 0, "effect": {"kind": "damage"}},
                },
            }},
        ]}})
        self.assertEqual(result["format"], "rea.rom-combat-formulas/1")
        self.assertIsNotNone(result["directDamage"])
        self.assertEqual(result["coverage"]["statusEntryRows"], 2)
        self.assertEqual(result["effectKinds"]["damage"], 1)
        self.assertEqual(result["random"]["direct"]["multiplier"], 13)
        self.assertEqual(result["summary"]["hit"]["formula"], "hit = hitRoll > 0")
        self.assertIn("proc = hit", result["summary"]["critical"]["formula"])

    def test_ai_combat_keeps_pipeline_and_unknown_action_order_explicit(self):
        result = static.ai_combat_from_reports({"spec": {"rules": [
            {"id": "ai.physical.d094", "title": "物理候选", "parameters": {"grid": {"width": 48}}},
            {"id": "ai.zone.e848", "title": "限制区域", "parameters": {"shapes": ["cost"]}},
            {"id": "ai.behavior.df4e", "title": "行为", "parameters": {"profiles": []}},
            {"id": "combat.0", "title": "胜负", "parameters": {"precedence": ["loss", "win"]}},
            {"id": "battle.0", "title": "战役", "parameters": {"index": 0, "area": 63}},
        ]}})
        self.assertEqual(result["format"], "rea.rom-ai-combat/1")
        self.assertEqual(result["actionOrder"]["status"], "unknown")
        self.assertTrue(result["coverage"]["movementAndCandidates"])
        self.assertEqual(result["coverage"]["battleSettlements"], 1)
        self.assertEqual(result["turnOrder"]["format"], "rea.rom-turn-order/1")
        self.assertEqual(result["turnOrder"]["status"], "partial")
        self.assertEqual(result["turnOrder"]["globalActorOrder"]["status"], "unknown")
        self.assertEqual(result["turnOrder"]["roundTransition"]["status"], "unknown")
        self.assertEqual(result["turnOrder"]["forcedActionPriority"]["status"], "partial")

    def test_turn_order_extracts_round_builder_and_initiative_formula(self):
        result = static.ai_combat_from_reports({"spec": {
            "romMechanics": {"layouts": [{"decisions": [{
                "actionProgram": {"round": {
                    "entry": 0x2544E, "unit": 0x254AE,
                    "loops": [[0x25466, 0x2546E], [0x2547A, 0x25482]],
                    "draws": [0x254E0, 0x254E6],
                }}
            }]}]},
            "rules": [{"id": "ai.behavior.df4e"}, {"id": "ai.board.c820"},
                      {"id": "ai.action.e654"}, {"id": "ai.plan.df02"},
                      {"id": "combat.0"}],
        }}, cache={"turnOrder": {"basis": "test-cache", "source": "test", "initiative": {
            "formula": {"partyWeight": "test", "enemyWeight": "test"},
            "table": {"capacity": 64, "tieBreak": "stable"},
            "actorEligibility": {"requires": ["HP != 0"]},
        }}})
        turn = result["turnOrder"]
        self.assertEqual(turn["initiative"]["status"], "derived")
        self.assertEqual(turn["globalActorOrder"]["status"], "derived")
        self.assertEqual(turn["roundTransition"]["status"], "derived")
        self.assertEqual(turn["initiative"]["table"]["capacity"], 64)
        self.assertIn("partyWeight", turn["initiative"]["formula"])
        self.assertIn("stable", turn["initiative"]["table"]["tieBreak"])
        self.assertFalse(turn["queuePreemption"]["preemptsCurrentQueue"])
        self.assertFalse(turn["reinforcementCurrentRound"]["joinsCurrentQueue"])
        self.assertEqual(turn["nativeScriptScan"]["status"], "unknown")

    def test_turn_order_scans_exported_native_sections_without_promoting_omissions(self):
        report = {
            "scripts": {"scope": "local", "complete": False, "programs": {"instructions": 12, "entries": [{"kind": "call"}]}},
            "campaign": {"scope": "conditional", "complete": False, "programs": {"instructions": 4}},
            "romMechanics": {"layouts": [{"decisions": [{"actionProgram": {"round": {"entry": 1}}}]}]},
            "rules": [{"id": "ai.behavior.df4e"}, {"id": "ai.action.e654"}, {"id": "ai.plan.df02"}, {"id": "combat.0"}],
        }
        turn = static.ai_combat_from_reports({"spec": report}, cache={"turnOrder": {"initiative": {"formula": {}, "table": {}}}})["turnOrder"]
        self.assertEqual(turn["nativeScriptScan"]["status"], "derived")
        self.assertFalse(turn["nativeScriptScan"]["directQueueMutationFound"])
        self.assertEqual(len(turn["nativeScriptScan"]["scannedSections"]), 2)

    def test_cache_portrait_catalog_and_member_binding_are_candidates(self):
        out = {
            "rom": "c" * 64,
            "actors": [{"id": "member/0", "kind": "member", "index": 0, "name": "队长"}],
            "glyphs": [],
            "records": [{"id": "t000064", "start": 100, "tokens": []}],
        }
        with tempfile.TemporaryDirectory() as root:
            p = Path(root) / "cache.json"
            p.write_text(json.dumps({
                "rom": out["rom"],
                "portraits": [{"id": "face/0", "slot": 0, "entry": 10, "pointer": 20, "name": "队长"}],
                "cast": [{"combatId": 0, "name": "队长", "portraits": ["face/0"]}],
                "records": [{"offset": 100, "voices": [{"label": "队长", "portraits": ["face/0"]}]}],
                "fonts": [],
            }), encoding="utf8")
            evidence = cache.load(p, out)
        self.assertEqual(evidence["portraitCatalog"][0]["status"], "cache-candidate")
        self.assertEqual(evidence["portraitBindings"][0]["actor"], "member/0")
        semantics.enrich(out, {"semanticEvidence": evidence})
        self.assertEqual(out["semantic"]["speakerResolution"]["cacheDialogueCount"], 1)

    def test_cache_speaker_candidates_are_written_to_matching_records(self):
        out = {
            "rom": "d" * 64,
            "actors": [],
            "glyphs": [],
            "records": [{"id": "t000064", "start": 100, "payload": 101, "tokens": []}],
        }
        semantics.enrich(out, {"semanticEvidence": {
            "dialogueRecords": [{"offset": 100, "voices": [{"label": "甲", "portraits": ["face/2"], "requires": [{"flag": 7}]}]}],
            "portraitCatalog": [], "portraitBindings": [], "portraits": {}, "glyphs": {},
        }})
        self.assertEqual(out["records"][0]["speakerCandidates"][0]["name"], "甲")
        self.assertEqual(out["semantic"]["speakerResolution"]["cacheDialogueCount"], 1)
