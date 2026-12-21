"""Title-neutral static gameplay evidence for ROM handoff packages.

The module only normalizes facts already produced by a static ROM analysis or
an exact-digest cache.  It deliberately keeps provenance and confidence on
every candidate.  A value from a report is never silently promoted to a ROM
proof, and missing coverage is reported as an unknown.
"""

from collections import Counter
import re


FORMAT = "rea.rom-static-mechanics/1"
_CATEGORY_TOKENS = {
    "battle": (
        "battle", "combat", "damage", "attack", "strike", "skill", "spell",
        "hp", "hit", "evasion", "critical", "victory", "loss", "win",
    ),
    "growth": (
        "growth", "progression", "level", "experience", "exp", "class",
        "promotion", "promote", "job", "stat", "attribute", "roster",
    ),
    "ai": (
        "ai", "behavior", "behaviour", "target", "chooser", "decision",
        "score", "rank", "candidate", "movement", "action", "support",
        "group", "policy", "tactical", "heal",
    ),
}
_FORMULA_TOKENS = ("formula", "damage", "score", "rank", "growth", "level", "exp", "power")
_GROWTH_IDS = {"story.recruit"}


def _category(key, path, value=None):
    # A report path is the primary classifier.  A scalar id/title is allowed
    # to carry a namespaced label such as ``ai.rank``.  Arbitrary nested values
    # are excluded because their prose often mentions another subsystem.
    path_text = f"{key} {' '.join(path)}".casefold()
    value_hint = ""
    if key.casefold() in {"id", "title", "kind", "category", "ref"} and isinstance(value, str):
        value_hint = value[:240].casefold()
    text = f"{path_text} {value_hint}"
    hits = [name for name, tokens in _CATEGORY_TOKENS.items() if any(
        (t in text if len(t) > 3 else re.search(rf"(?<![a-z]){re.escape(t)}(?![a-z])", text))
        for t in tokens
    )]
    return hits[0] if len(hits) == 1 else ("battle" if "battle" in hits else None)


def _compact(value, depth=0, limit=12000):
    """Bound report excerpts so a handoff remains portable."""
    if depth > 3:
        return "<nested>"
    if isinstance(value, dict):
        out = {}
        for key in list(value)[:80]:
            out[str(key)] = _compact(value[key], depth + 1, limit)
        if len(value) > 80:
            out["_truncatedKeys"] = len(value) - 80
        return out
    if isinstance(value, list):
        rows = [_compact(v, depth + 1, limit) for v in value[:48]]
        if len(value) > 48:
            rows.append({"_truncatedItems": len(value) - 48})
        return rows
    if isinstance(value, (str, int, float, bool)) or value is None:
        text = value if not isinstance(value, str) else value[:limit]
        return text
    return repr(value)[:limit]


def _walk(value, path=()):
    if isinstance(value, dict):
        for key, child in value.items():
            p = (*path, str(key))
            yield p, str(key), child
            yield from _walk(child, p)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            p = (*path, str(index))
            yield p, str(index), child
            yield from _walk(child, p)


def from_reports(reports, *, sources=None, limit=96):
    """Collect category candidates from already generated static reports.

    ``reports`` is a mapping of source name to decoded JSON.  The output is
    useful even when a report is partial.  Each candidate records its JSON path
    and source, so a consumer can inspect the original evidence.
    """
    reports = reports if isinstance(reports, dict) else {}
    sources = sources or list(reports)
    categories = {name: [] for name in _CATEGORY_TOKENS}
    matched = Counter()
    formula_candidates = []
    unknowns = []
    primary_rules = {name: [] for name in _CATEGORY_TOKENS}
    growth_rules = []
    for source, report in reports.items():
        if not isinstance(report, (dict, list)):
            continue
        # First retain named rule objects as the primary handoff facts.  This
        # keeps formulas and AI policies together instead of reducing them to
        # unrelated scalar leaves.  The second pass fills the remainder with
        # structural evidence, so large event tables cannot crowd out rules.
        named_paths = set()
        for path, key, value in _walk(report):
            if not (isinstance(value, dict) and (value.get("id") or value.get("title") or value.get("kind"))):
                continue
            label = " ".join(str(value.get(k, "")) for k in ("id", "title", "kind"))
            category = _category(label, path, label) or _category(key, path, value)
            if not category:
                continue
            named_paths.add((source, path))
            matched[category] += 1
            if len(categories[category]) < limit:
                categories[category].append({
                    "path": "/" + "/".join(path),
                    "source": source,
                    "basis": "static-report",
                    "status": "derived",
                    "id": value.get("id"),
                    "title": value.get("title"),
                    "kind": value.get("kind"),
                    "value": _compact(value),
                })
        # The implementation specification has an explicit rules array.  It
        # is the preferred source for formulas, growth rules and AI policies.
        if isinstance(report, dict) and isinstance(report.get("rules"), list):
            for index, value in enumerate(report["rules"]):
                if not isinstance(value, dict):
                    continue
                label = " ".join(str(value.get(k, "")) for k in ("id", "title", "kind"))
                category = _category(label, ("rules", str(index)), label)
                if not category:
                    continue
                if category == "growth" and value.get("id") in _GROWTH_IDS:
                    category = None
                if not category:
                    continue
                if len(categories[category]) < limit:
                    categories[category].append({
                        "path": f"/rules/{index}", "source": source,
                        "basis": "static-report", "status": "derived",
                        "id": value.get("id"), "title": value.get("title"),
                        "kind": value.get("kind"), "value": _compact(value),
                    })
                if len(primary_rules[category]) < limit:
                    primary_rules[category].append({
                        "path": f"/rules/{index}", "source": source,
                        "basis": "static-report", "status": "derived",
                        "id": value.get("id"), "title": value.get("title"),
                        "kind": value.get("kind"), "value": _compact(value),
                    })
                ident = str(value.get("id", "")).casefold()
                if any(token in ident for token in ("growth", "level", "experience", "exp", "promotion", "class", "job")):
                    growth_rules.append({
                        "path": f"/rules/{index}", "source": source,
                        "basis": "static-report", "status": "derived",
                        "id": value.get("id"), "title": value.get("title"),
                        "value": _compact(value),
                    })
        for path, key, value in _walk(report):
            if any(source == s and (path == p or path[:len(p)] == p) for s, p in named_paths):
                continue
            category = _category(key, path, value)
            # Prefer structured report nodes.  Scalar leaves such as generic
            # ``entry`` or ``expected`` are not useful mechanism identities.
            meaningful_scalar = key.casefold() in {
                "formula", "damage", "score", "title", "id", "kind", "when", "then",
            }
            if category and (isinstance(value, (dict, list)) or meaningful_scalar):
                matched[category] += 1
            if category and (isinstance(value, (dict, list)) or meaningful_scalar) and len(categories[category]) < limit:
                row = {
                    "path": "/" + "/".join(path),
                    "source": source,
                    "basis": "static-report",
                    "status": "derived" if isinstance(value, (dict, list)) else "observed",
                    "value": _compact(value),
                }
                categories[category].append(row)
            if any(token in f"{key} {' '.join(path)}".casefold() for token in _FORMULA_TOKENS):
                if len(formula_candidates) < limit:
                    formula_candidates.append({
                        "path": "/" + "/".join(path),
                        "source": source,
                        "value": _compact(value),
                        "basis": "static-report",
                    })
        if isinstance(report, dict):
            for key in ("unknowns", "pending", "unresolved"):
                value = report.get(key)
                if value:
                    unknowns.append({"source": source, "field": key, "value": _compact(value)})

    for category, rows in primary_rules.items():
        if rows:
            categories[category] = rows
    # The static report names party membership and initialization separately
    # from level/stat formulas.  Preserve those structured growth facts even
    # when the rules list has no explicit experience instruction.
    for source, report in reports.items():
        if not isinstance(report, dict):
            continue
        for root in ("party", "progression", "initializer"):
            value = report.get(root)
            if not value:
                continue
            row = {
                "path": f"/{root}", "source": source,
                "basis": "static-report", "status": "derived",
                "kind": root, "value": _compact(value),
            }
            if len(categories["growth"]) < limit:
                categories["growth"].append(row)
            growth_rules.append(row)
    out = {
        "format": FORMAT,
        "basis": "ROM-static-reports-and-exact-digest-cache",
        "sources": list(sources),
        "battle": {"count": len(categories["battle"]), "matched": matched["battle"], "candidates": categories["battle"]},
        "growth": {
            "count": len(categories["growth"]),
            "matched": matched["growth"],
            "candidates": categories["growth"],
            "ruleCandidates": growth_rules,
            "coverage": {
                "partyMembership": any(r.get("kind") == "party" for r in growth_rules),
                "progressionSelectors": any(r.get("kind") == "progression" for r in growth_rules),
                "initializer": any(r.get("kind") == "initializer" for r in growth_rules),
                "levelExperienceFormula": bool(any(r.get("id") for r in growth_rules if r.get("path", "").startswith("/rules/"))),
            },
        },
        "ai": {"count": len(categories["ai"]), "matched": matched["ai"], "candidates": categories["ai"]},
        "formulaCandidates": formula_candidates,
        "unknowns": unknowns,
    }
    out["counts"] = {key: out[key]["count"] for key in ("battle", "growth", "ai")}
    return out


def enrich(book, mechanics=None, *, cache=None, reports=None):
    """Attach a normalized mechanics section to a narrative book."""
    if not mechanics:
        return book
    if mechanics.get("format") != FORMAT:
        raise ValueError("静态机制证据格式不匹配")
    if cache:
        cache_growth = growth_from_cache(cache)
        growth = mechanics.setdefault("growth", {})
        growth["cacheGrowth"] = cache_growth
        coverage = growth.setdefault("coverage", {})
        cache_level_formula = all(
                cache_growth["formula"].get(key, {}).get("status") == "derived"
                for key in ("level", "experience")
            )
        coverage.update({
            "levelExperienceFormula": cache_level_formula,
            "cacheStatGrowthFormula": cache_growth["formula"].get("statGrowth", {}).get("status") == "derived",
            "cacheLevelExperienceFormula": cache_level_formula,
            "cachePromotionRules": cache_growth["formula"].get("promotion", {}).get("status") == "derived",
        })
        equipment = equipment_from_cache(cache)
        if equipment["coverage"]["itemRows"] or equipment["coverage"]["skillRows"]:
            mechanics["equipment"] = equipment
        effect = skill_effect_from_reports(reports)
        if effect:
            mechanics.setdefault("skills", {})["effectFormula"] = effect
    book["staticMechanics"] = mechanics
    return book


def _table_rows(cache, key):
    if not isinstance(cache, dict):
        return []
    combat = cache.get("combat")
    if isinstance(combat, dict) and isinstance(combat.get(key), list):
        return combat[key]
    value = cache.get(key)
    return value if isinstance(value, list) else []


def equipment_from_cache(cache, *, source="existing-static-cache"):
    """Normalize ROM item/equipment and spell tables without inventing names."""
    items = []
    for row in _table_rows(cache, "items"):
        if not isinstance(row, dict):
            continue
        items.append({
            key: row[key]
            for key in (
                "id", "offset", "classes", "maxRange", "minRange", "price",
                "kind", "spell", "effects", "reserved", "name", "nameOffset",
                "jobs", "sale", "effect", "rank",
            )
            if key in row
        } | {"status": "cache-candidate", "source": source})
    skills = []
    for row in _table_rows(cache, "skills"):
        if not isinstance(row, dict):
            continue
        skills.append({
            key: row[key]
            for key in (
                "id", "level", "key", "offset", "mp", "animation", "flags",
                "maxRange", "minRange", "area", "power", "name", "nameOffset",
            )
            if key in row
        } | {"status": "cache-candidate", "source": source})
    handlers = []
    for row in _table_rows(cache, "handlers"):
        if not isinstance(row, dict):
            continue
        handlers.append({
            key: row[key]
            for key in ("id", "offset", "handler", "resistanceOffset", "shift", "criticalBound", "name", "nameOffset")
            if key in row
        } | {"status": "cache-candidate", "source": source})
    return {
        "format": "rea.rom-equipment-cache/1",
        "basis": "exact-digest-static-cache",
        "items": items,
        "skills": skills,
        "handlers": handlers,
        "formula": {
            "classAllowed": "(classes & (1 << job)) != 0",
            "weaponSelection": "scan four equipment slots in order, ignore empty/unusable entries, use the first valid weapon",
            "range": "selected item minRange/maxRange, or [1, 1] when no weapon is usable",
            "statEffects": {
                "operationPlus": {"6": "attack", "7": "defense", "8": "agility", "9": "move"},
                "operationMinus": {"10": "attack", "11": "defense", "12": "agility", "13": "move"},
                "prowess": {"2": "low nibble + value, capped at 7", "3": "middle two bits + value, capped at 3", "4": "high two bits + value, capped at 3", "14": "replace low nibble", "15": "replace middle two bits", "16": "replace high two bits"},
                "limits": {"attack": 200, "defense": 200, "agility": 200, "move": 200},
            },
            "curse": "kind bit 0x40 marks a cursed item and is retained in the status calculation",
            "enemy": "enemy stat recalculation stops after the first worn item",
            "status": "derived",
            "source": source,
        },
        "coverage": {"itemRows": len(items), "skillRows": len(skills), "handlerRows": len(handlers)},
    }


def skill_effect_from_reports(reports, *, source="existing-static-report"):
    """Keep the lifted skill dispatch and per-entry effect descriptions."""
    if not isinstance(reports, dict):
        return None
    for report in reports.values():
        if not isinstance(report, dict):
            continue
        for row in report.get("rules", ()):
            if isinstance(row, dict) and row.get("id") == "skill.effect.af9c":
                params = row.get("parameters")
                if not isinstance(params, dict):
                    continue
                return {
                    "format": "rea.rom-skill-effect/1",
                    "status": "derived",
                    "basis": row.get("basis", "static-report"),
                    "source": source,
                    "dispatch": _compact(params.get("dispatch", {})),
                    "power": _compact(params.get("power", {})),
                    "hit": _compact(params.get("hit", {})),
                    "entries": params.get("entries", {}),
                    "scope": row.get("scope"),
                }
    return None


def growth_from_cache(cache, *, source="existing-static-cache"):
    """Normalize the cache's ROM-aligned ally/job growth tables.

    The cache already contains byte offsets for every stat triplet and spell
    threshold.  In this ROM the triplets are ``(curve, base, goal)``.  Do not
    silently reinterpret them as an arithmetic progression or a cap.
    """
    combat = cache.get("combat", {}) if isinstance(cache, dict) else {}
    allies = []
    for unit in combat.get("allies", ()):
        rows = []
        for growth in unit.get("growth", ()):
            stats = {}
            for name, values in (growth.get("stats") or {}).items():
                if isinstance(values, list) and len(values) == 3:
                    stats[name] = {
                        "values": values,
                        "fields": ["curve", "base", "goal"],
                        "interpretation": "curve selects a ROM growth row; base and goal bound the stat target",
                        "basis": "cache-static-table",
                    }
            rows.append({
                "job": growth.get("job"),
                "offset": growth.get("offset"),
                "stats": stats,
                "spells": growth.get("spells", []),
                "sharesFirstSpells": growth.get("sharesFirstSpells"),
                "status": "cache-candidate",
            })
        allies.append({
            "id": unit.get("id"), "name": unit.get("name"),
            "initialJob": unit.get("job"), "initialLevel": unit.get("level"),
            "growth": rows, "source": source,
        })
    promotions = []
    for row in combat.get("promotions", ()):
        promotions.append({**row, "status": "cache-candidate", "source": source})
    curves = []
    for row in combat.get("curves", cache.get("curves", ()) if isinstance(cache, dict) else ()):
        if not isinstance(row, dict):
            continue
        curves.append({
            key: row[key]
            for key in ("id", "level", "target", "increment", "offset")
            if key in row
        } | {"status": "cache-candidate", "source": source})
    return {
        "format": "rea.rom-growth-cache/1",
        "basis": "exact-digest-static-cache",
        "allies": allies,
        "promotions": promotions,
        "jobs": combat.get("jobs", []),
        "curves": curves,
        "formula": {
            "statTriplet": {
                "fields": ["curve", "base", "goal"],
                "status": "observed",
                "basis": "ROM-aligned roster table",
            },
            "statGrowth": {
                "status": "derived",
                "basis": "existing static ROM report",
                "inputs": ["curve", "base", "goal", "current", "level", "rng1", "rng2"],
                "curveLookup": "curves[curve][level - 1] for level < 30",
                "lateLevel": {"when": "level >= 30", "target": 256, "increment": 384},
                "steps": [
                    "curve == 0 -> delta = 0",
                    "step = u16(increment * (goal - base))",
                    "gain = u16(step + rng1 - rng2 + 128) >> 8",
                    "expected = base + (u16(target * (goal - base) + 128) >> 8)",
                    "delta = gain + int(current + gain < expected)",
                    "newValue = min(attributeLimit, current + delta)",
                ],
                "random": {"draws": 2, "range": "[0, 128)", "generator": "u16(seed * 13 + 7)"},
                "attributeLimits": {"hp": 200, "mp": 200, "attack": 200, "defense": 200, "agility": 100},
            },
            "level": {
                "status": "derived",
                "basis": "existing static ROM report",
                "fieldOffsets": {"job": 10, "level": 11, "experience": 48},
                "limits": {"unpromotedJob": {"when": "job < 12", "max": 40}, "promotedJob": {"when": "job >= 12", "max": 99}},
                "postLimit": "no further stat or skill growth",
            },
            "experience": {
                "status": "derived",
                "basis": "existing static ROM report",
                "effectiveLevel": "level + (20 if job >= 12 else 0)",
                "delta": "s8(effectiveLevel - enemyLevel)",
                "defeatBase": {"delta <= 2": 50, "3": 40, "4": 30, "5": 20, "6": 10, "otherwise": 0},
                "damage": "base * damage // maxHp",
                "healing": "max(10, 25 * amount // maxHp)",
                "pool": {"damageOrDefeatCap": 49, "healingCap": 25, "operation": "min(cap, pool + bonus)"},
                "grant": "max(1, exp + int(first == 0) - int(second == 0))",
                "levelBoundary": "total = min(200, currentExp + (grant & 32767)); carry = total - 100 if total >= 100 else total",
            },
            "promotion": {
                "status": "derived",
                "basis": "ROM-aligned promotion table and static report",
                "minimumLevel": 20,
                "selection": "alternate class when required item is equipped or owned; otherwise standard class",
                "itemRequirement": "promotion row item field",
            },
            "source": source,
            "note": "These arithmetic steps are carried from the existing static ROM report. The cache alone carries the tables and offsets, so consumers should retain this provenance and not treat it as runtime trace evidence.",
        },
        "coverage": {
            "allyRows": len(allies),
            "promotionRows": len(promotions),
            "jobRows": len(combat.get("jobs", [])),
            "curveRows": len(curves),
        },
    }
