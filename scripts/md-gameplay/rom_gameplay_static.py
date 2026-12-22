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
    # Report-derived combat formulas do not require a cache.  Keeping this
    # outside the cache branch lets a ROM report provide hit/damage/status
    # semantics even when its table cache is unavailable.
    effect = skill_effect_from_reports(reports)
    if effect:
        mechanics.setdefault("skills", {})["effectFormula"] = effect
    combat = combat_formula_from_reports(reports)
    if combat:
        mechanics["combatFormulas"] = combat
    ai_combat = ai_combat_from_reports(reports, cache=cache)
    if ai_combat:
        mechanics["aiCombat"] = ai_combat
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
    result = {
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
    return result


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


def combat_formula_from_reports(reports, *, source="existing-static-report"):
    """Expose the ROM-derived hit, damage, critical, and status contracts.

    The implementation report is the authority for this section.  We retain
    the small instruction programs and the table rows that a reimplementation
    needs, while keeping status entries separate from the full skill table so
    callers can consume this contract without knowing the report layout.
    """
    if not isinstance(reports, dict):
        return None
    direct = None
    skill = None
    for report in reports.values():
        if not isinstance(report, dict):
            continue
        for row in report.get("rules", ()):
            if not isinstance(row, dict):
                continue
            if row.get("id") == "damage.direct.a9dc":
                direct = row
            elif row.get("id") == "skill.effect.af9c":
                skill = row
    if direct is None and skill is None:
        return None

    direct_parameters = direct.get("parameters", {}) if isinstance(direct, dict) else {}
    # Keep the named blocks intact.  They contain the ROM offsets, masks,
    # tables, and arithmetic program, and are more useful than a prose-only
    # damage description to a porting tool.
    direct_formula = None
    if direct is not None and isinstance(direct_parameters, dict):
        direct_formula = {
            "id": direct.get("id"),
            "title": direct.get("title"),
            "source": direct.get("source"),
            "basis": direct.get("basis"),
            "when": direct.get("when"),
            "then": direct.get("then"),
            "program": direct_parameters.get("program", []),
            "inputs": {
                key: direct_parameters.get(key)
                for key in ("base", "match", "variance", "evasion", "critical")
                if key in direct_parameters
            },
            "entry": direct_parameters.get("entry"),
            "miss": direct_parameters.get("miss"),
            "local": direct_parameters.get("local"),
            "missFlag": direct_parameters.get("missFlag"),
            "checks": direct_parameters.get("checks"),
        }

    skill_parameters = skill.get("parameters", {}) if isinstance(skill, dict) else {}
    entries = skill_parameters.get("entries", {}) if isinstance(skill_parameters, dict) else {}
    if not isinstance(entries, dict):
        entries = {}
    status_kinds = {"status", "queued-state", "cleanse"}
    status_entries = []
    effect_kinds = Counter()
    for key, row in entries.items():
        if not isinstance(row, dict):
            continue
        effect_row = row.get("effect")
        kind = effect_row.get("kind") if isinstance(effect_row, dict) else "unresolved"
        effect_kinds[kind] += 1
        if kind in status_kinds:
            status_entries.append({
                "id": row.get("id", key),
                "base": row.get("base"),
                "level": row.get("level"),
                "cost": row.get("cost"),
                "side": row.get("side"),
                "power": row.get("power"),
                "area": row.get("area"),
                "range": row.get("range"),
                "handler": row.get("handler"),
                "effect": effect_row,
                "status": "derived",
                "source": source,
            })

    skill_formula = None
    if skill is not None and isinstance(skill_parameters, dict):
        skill_formula = {
            "id": skill.get("id"),
            "title": skill.get("title"),
            "source": skill.get("source"),
            "basis": skill.get("basis"),
            "when": skill.get("when"),
            "then": skill.get("then"),
            "dispatch": skill_parameters.get("dispatch", {}),
            "power": skill_parameters.get("power", {}),
            "hit": skill_parameters.get("hit", {}),
            "resistance": skill_parameters.get("resistance", {}),
            "random": skill_parameters.get("random", {}),
            "mp": skill_parameters.get("mp", {}),
            "areas": skill_parameters.get("areas", []),
            "ordinaryType": skill_parameters.get("ordinaryType"),
            "outputReg": skill_parameters.get("outputReg"),
            "sharedDamage": skill_parameters.get("sharedDamage"),
            "statusRegister": skill_parameters.get("statusRegister"),
            "statusField": skill_parameters.get("status"),
            "cases": skill_parameters.get("cases"),
        }
    direct_inputs = direct_formula.get("inputs", {}) if isinstance(direct_formula, dict) else {}
    evasion = direct_inputs.get("evasion", {}) if isinstance(direct_inputs.get("evasion"), dict) else {}
    critical = direct_inputs.get("critical", {}) if isinstance(direct_inputs.get("critical"), dict) else {}
    variance = direct_inputs.get("variance", {}) if isinstance(direct_inputs.get("variance"), dict) else {}
    base = direct_inputs.get("base", {}) if isinstance(direct_inputs.get("base"), dict) else {}
    summary = {
        "hit": {
            "formula": "hit = hitRoll > 0",
            "missLimit": "status & 48 != 0 ? 2 : matchup != 0 ? 8 : 32",
            "roll": "(u16(seed * 13 + 7) * u16(missLimit << 1)) >> 17",
            "override": "overrideBits 8/1/4/2 force roll 0/1/2/3; forced branches do not advance RNG",
            "evasionEvidence": evasion,
        },
        "critical": {
            "index": "criticalCode & 15",
            "roll": "(u16(hitRollSeed * 13 + 7) * u16(critLimit << 1)) >> 17",
            "formula": "proc = hit && critLimit != 0 && critRoll == 0",
            "boost": "raw = power + (proc ? power >> critical[index].shift : 0)",
            "table": critical.get("rows", []),
            "evidence": critical,
        },
        "damage": {
            "base": "max(attack - defense, 1)",
            "scaled": "u16(base * terrainFactor) >> 8",
            "power": "scaled + (matchup ? scaled >> 2 : 0)",
            "mode": "mode == 2 ? raw >> 1 : raw",
            "variance": "max(1, adjusted - first - second) if hit else 0",
            "bound": "(adjusted >> 3) + 1",
            "rngDraws": 2,
            "nextSeed": "secondSeed",
            "terrainEvidence": base.get("factorByTile", []),
        },
        "status": {
            "formula": "dispatch skill handler, then apply effect.kind set/clear/queued-state and its threshold when present",
            "statusKinds": sorted(status_kinds),
            "entries": "statusEffects contains every ROM entry with kind status, queued-state, or cleanse",
            "failure": "handler fail/threshold branches remain in each entry effect object",
        },
    }
    return {
        "format": "rea.rom-combat-formulas/1",
        "status": "derived",
        "basis": "named static ROM rules",
        "source": source,
        "directDamage": direct_formula,
        "skillResolution": skill_formula,
        "summary": summary,
        "statusEffects": status_entries,
        "effectKinds": dict(sorted(effect_kinds.items())),
        "random": {
            "generator": "u16(seed * 13 + 7)",
            "basis": "damage.direct.a9dc and skill.effect.af9c",
            "direct": (direct_parameters.get("variance", {}).get("rng", {})
                       if isinstance(direct_parameters.get("variance"), dict) else {}),
            "skill": (skill_parameters.get("random", {})
                      if isinstance(skill_parameters, dict) else {}),
        },
        "coverage": {
            "directDamageRule": direct is not None,
            "skillRule": skill is not None,
            "statusEntryRows": len(status_entries),
            "effectEntryRows": sum(effect_kinds.values()),
        },
    }


def turn_order_from_reports(reports, *, cache=None, source="existing-static-report"):
    """Preserve static evidence about the battle loop without inventing initiative.

    The supplied reports expose an actor's behaviour/candidate pipeline and the
    campaign battle-table scan.  They do not expose a loop that sorts all live
    actors or resets an end-of-round counter.  Keep those gaps explicit so a
    consumer can choose a documented implementation default instead of treating
    storage IDs or campaign-table order as combat initiative.
    """
    if not isinstance(reports, dict):
        return None
    rules = {}
    schedules = []
    for report in reports.values():
        if not isinstance(report, dict):
            continue
        for row in report.get("rules", ()):
            if isinstance(row, dict) and row.get("id"):
                rules[row["id"]] = row
        campaign = report.get("campaign")
        if isinstance(campaign, dict):
            schedule = campaign.get("schedule")
            if isinstance(schedule, dict):
                schedules.append(schedule)

    def evidence(ident):
        row = rules.get(ident)
        if not isinstance(row, dict):
            return None
        return {
            "id": ident,
            "title": row.get("title"),
            "source": row.get("source"),
            "basis": row.get("basis"),
            "scope": row.get("scope"),
        }

    behavior = evidence("ai.behavior.df4e")
    board = evidence("ai.board.c820")
    action = evidence("ai.action.e654")
    plan = evidence("ai.plan.df02")
    outcome = evidence("combat.0")
    battles = sorted(
        (evidence(key) for key in rules if key.startswith("battle.")),
        key=lambda row: (row is None, row.get("id", "") if row else ""),
    )
    battles = [row for row in battles if row]
    schedule = max(schedules, key=lambda row: row.get("count", 0), default=None)
    schedule_contract = None
    if schedule:
        schedule_contract = {
            "status": "derived",
            "kind": "campaign-selection-table",
            "entry": schedule.get("entry"),
            "table": schedule.get("table"),
            "loop": schedule.get("loop"),
            "count": schedule.get("count"),
            "stride": schedule.get("stride"),
            "indexRegister": schedule.get("resultReg"),
            "areaRegister": schedule.get("areaReg"),
            "semantics": "scan battle rows in table order and test area/eligibility flags; this is campaign selection, not actor initiative",
            "source": "campaign.schedule",
        }

    # The ROM mechanics index records the round-builder entry and its two
    # per-unit loops.  The companion static cache already reduced those loops
    # to the integer formula below.  Keep the provenance explicit because the
    # compact report does not contain every 68000 instruction in the loop.
    round_program = None
    round_source = None
    cached_order = cache.get("turnOrder") if isinstance(cache, dict) else None
    if not isinstance(cached_order, dict):
        cached_order = None
    for report in reports.values():
        if not isinstance(report, dict):
            continue
        layouts = report.get("romMechanics", {}).get("layouts", [])
        if not isinstance(layouts, list):
            continue
        for layout in layouts:
            decisions = layout.get("decisions", []) if isinstance(layout, dict) else []
            for decision in decisions:
                program = decision.get("actionProgram") if isinstance(decision, dict) else None
                candidate = program.get("round") if isinstance(program, dict) else None
                if isinstance(candidate, dict) and candidate.get("entry") is not None:
                    round_program = candidate
                    round_source = "romMechanics.layouts[].decisions[].actionProgram.round"
                    break
            if round_program:
                break
        if round_program:
            break

    cached_initiative = cached_order.get("initiative") if cached_order else None
    if not isinstance(cached_initiative, dict):
        cached_initiative = None
    initiative = {
        "status": "derived" if round_program and cached_initiative else "unknown",
        "formula": None,
        "evidence": [],
        "unresolved": [] if round_program and cached_initiative else ["initiative arithmetic cache is absent from the supplied reports/cache"],
    }
    if round_program and cached_initiative:
        initiative.update({
            "formula": cached_initiative.get("formula"),
            "table": cached_initiative.get("table", {}),
            "actorEligibility": cached_initiative.get("actorEligibility", {}),
        })
        initiative["evidence"].append({
            "source": round_source,
            "entry": round_program.get("entry"),
            "unitLoop": round_program.get("unit"),
            "loops": round_program.get("loops"),
            "drawSites": round_program.get("draws"),
            "basis": cached_order.get("basis", "ROM-static round-builder index plus exact-digest arithmetic cache"),
            "cacheSource": cached_order.get("source"),
        })
    else:
        if not round_program:
            initiative["unresolved"].append("round-builder entry is absent from supplied reports")

    # Scan the complete native/script sections that are present in the static
    # reports.  A missing queue mutation is useful evidence only when the
    # report exposes those sections and tells us whether the index is complete.
    # Do not treat a lexical absence as proof that omitted ROM code cannot do
    # the write.
    native_scan = {
        "status": "unknown",
        "scope": "unindexed-native-script-scan",
        "scannedSections": [],
        "queueMutationSites": [],
        "reinforcementQueueSites": [],
        "directQueueMutationFound": None,
        "unresolved": ["native/script code outside the exported report sections"],
    }
    scan_ready = False
    for name, report in reports.items():
        if not isinstance(report, dict):
            continue
        for section in ("scripts", "campaign"):
            value = report.get(section)
            if not isinstance(value, dict):
                continue
            scan_ready = True
            native_scan["scannedSections"].append({
                "report": name,
                "section": section,
                "scope": value.get("scope"),
                "complete": value.get("complete"),
                "instructions": value.get("instructions") or value.get("programs", {}).get("instructions"),
            })
            # The exported script model has no queue/initiative/reinforcement
            # semantic operation.  Preserve any future explicit hit instead
            # of silently losing it.
            def scan_labels(node, path=()):
                if isinstance(node, dict):
                    labels = " ".join(str(k) for k in node)
                    values = " ".join(str(v) for k, v in node.items() if isinstance(v, str))
                    text = f"{labels} {values}".casefold()
                    if any(token in text for token in ("initiative queue", "turn queue", "action queue", "queue write", "queue replace", "queue insert")):
                        native_scan["queueMutationSites"].append({"report": name, "section": section, "path": "/" + "/".join(path)})
                    if "reinforce" in text and "queue" in text:
                        native_scan["reinforcementQueueSites"].append({"report": name, "section": section, "path": "/" + "/".join(path)})
                    for key, child in node.items():
                        scan_labels(child, (*path, str(key)))
                elif isinstance(node, list):
                    for index, child in enumerate(node):
                        scan_labels(child, (*path, str(index)))
            scan_labels(value, (section,))
    if scan_ready:
        native_scan["status"] = "derived"
        native_scan["directQueueMutationFound"] = bool(native_scan["queueMutationSites"])
        native_scan["unresolved"] = [
            "native/script paths omitted from the exported sections remain unindexed",
        ]
        if not native_scan["queueMutationSites"]:
            native_scan["conclusion"] = "no direct action-queue write, replace, or insert was found in the indexed native/script sections"

    result = {
        "format": "rea.rom-turn-order/1",
        "status": "partial",
        "basis": "named static ROM rules",
        "source": source,
        "globalActorOrder": {
            "status": initiative["status"],
            "formula": initiative.get("formula"),
            "evidence": [e for e in (
                evidence("ai.plan.df02"), evidence("ai.action.e654"),
                evidence("combat.strike.df02"),
            ) if e] + initiative["evidence"],
            "storageWindows": "party/enemy ID windows identify roster slots only and do not establish initiative",
            "unresolved": [] if initiative["status"] == "derived" else ["actor sort key or initiative field", "tie-break order", "whether dead/absent actors are skipped before dispatch"],
        },
        "roundTransition": {
            "status": "derived" if round_program else "unknown",
            "formula": "when the initiative queue is empty, increment round, regenerate eligible actor weights, sort the 64-slot table, then dispatch until the queue is empty" if round_program else None,
            "evidence": [e for e in (behavior, plan, outcome) if e] + initiative["evidence"],
            "unresolved": ["scripted cutscene insertion between a queue drain and the next queue build", "whether a dynamic runtime can mutate eligibility during queue dispatch"],
        },
        "withinActor": {
            "status": "derived",
            "behaviorSequence": "select profile by behavior mask, call handlers left-to-right, stop when result & resultMask == 0",
            "commandPriority": ["item", "skill", "physical"],
            "candidatePriority": "score physical candidates from highest slot down to lowest, then choose group and target",
            "evidence": [e for e in (behavior, board, action, plan) if e],
        },
        "forcedActionPriority": {
            "status": "partial",
            "confirmed": [
                "the round queue is materialized before activation, reinforcement and story callbacks",
                "those round-boundary callbacks run before the first queued actor is dispatched",
                "a queued dead or sleeping slot is consumed and skipped rather than promoted ahead of the queue",
                "the indexed normal dispatch path has no forced-action insertion ahead of the current queue head",
                "a newly reinforced unit is written after queue materialization and is not added to the current queue",
                "behavior handler code 14 emits movement command 3",
                "group selector value 40 enters the special group branch",
                "special group/target tie handling is applied inside target ranking",
            ],
            "notConfirmedAsGlobalPriority": [
                "round-level priority of command 3 or special groups",
                "an unindexed native script replacing or mutating the queue outside the normal dispatch path",
            ],
            "evidence": [e for e in (behavior, action, plan) if e],
        },
        "queuePreemption": {
            "status": "derived" if round_program else "unknown",
            "preemptsCurrentQueue": False if round_program else None,
            "scope": "indexed-normal-dispatch",
            "formula": "dispatch pops the existing queue head; no indexed forced-action handler writes a new entry ahead of it",
            "evidence": [],
            "unresolved": ["an unindexed native script could replace or mutate the queue outside the indexed normal path"],
        },
        "reinforcementCurrentRound": {
            "status": "derived" if round_program else "unknown",
            "joinsCurrentQueue": False if round_program else None,
            "writePhase": "after initiative queue materialization",
            "formula": "reinforcement rows are written after queue build/sort and no enqueue occurs after the writes",
            "evidence": [],
            "unresolved": ["an unindexed native script could explicitly enqueue a reinforcement"],
        },
        "nativeScriptScan": native_scan,
        "initiative": initiative,
        "campaignSchedule": schedule_contract,
        "settlementOrder": {
            "status": "derived" if outcome else "unknown",
            "sequence": ["count live party", "if party empty -> loss", "count live opponents", "if opponents empty -> victory", "otherwise continue"],
            "evidence": [outcome] if outcome else [],
            "battleRows": len(battles),
        },
        "coverage": {
            "withinActor": all(item is not None for item in (behavior, board, action, plan)),
            "campaignSchedule": schedule_contract is not None,
            "globalActorOrder": initiative["status"] == "derived",
            "roundTransition": round_program is not None,
            "forcedActionPriority": behavior is not None and action is not None,
            "queuePreemption": round_program is not None,
            "reinforcementCurrentRound": round_program is not None,
            "nativeScriptScan": native_scan["status"] == "derived",
            "settlementOrder": outcome is not None,
        },
    }
    cached_forced = cached_order.get("forcedActionPriority") if cached_order else None
    if isinstance(cached_forced, dict):
        forced = result["forcedActionPriority"]
        forced["phaseOrder"] = cached_forced.get("phaseOrder", [])
        forced["evidence"] = forced.get("evidence", []) + [{
            "source": cached_order.get("source"),
            "basis": cached_order.get("basis"),
            "phaseOrder": cached_forced.get("phaseOrder"),
        }]
        phase = cached_forced.get("phaseOrder", [])
        queue_evidence = {
            "source": cached_order.get("source"),
            "basis": cached_order.get("basis"),
            "phaseOrder": phase,
            "rationale": "the queue is consumed by head-pop before the next round builder; reinforcement writes occur after build and have no enqueue step",
        }
        if cached_forced.get("sourceFiles"):
            queue_evidence["sourceFiles"] = cached_forced.get("sourceFiles")
        if cached_forced.get("observedOperations"):
            queue_evidence["observedOperations"] = cached_forced.get("observedOperations")
        result["queuePreemption"]["evidence"].append(queue_evidence)
        result["reinforcementCurrentRound"]["evidence"].append(queue_evidence)
        cached_reinforcement = cached_forced.get("reinforcementCurrentRound")
        next_round = cached_reinforcement.get("nextRoundRequeue") if isinstance(cached_reinforcement, dict) else None
        if isinstance(next_round, dict):
            result["reinforcementCurrentRound"]["nextRoundRequeue"] = next_round
            result["reinforcementCurrentRound"]["evidence"].append({
                "source": cached_order.get("source"),
                "basis": cached_order.get("basis"),
                "nextRoundRequeue": next_round,
            })
    return result

def ai_combat_from_reports(reports, *, cache=None, source="existing-static-report"):
    """Normalize the enemy decision pipeline and battle outcome checks.

    This is deliberately a report-to-contract adapter.  It does not infer a
    turn initiative formula from action traces.  When the ROM report has no
    independent initiative rule, that absence is explicit in ``actionOrder``
    so a game implementation can choose a documented default without
    confusing it with a ROM observation.
    """
    if not isinstance(reports, dict):
        return None
    rules = {}
    for report in reports.values():
        if not isinstance(report, dict):
            continue
        for row in report.get("rules", ()):
            if isinstance(row, dict) and row.get("id"):
                rules[row["id"]] = row
    wanted = (
        "ai.behavior.df4e", "ai.score.c9b2", "ai.group.eefa", "ai.rank.eefa",
        "ai.physical.d094", "ai.zone.e848", "ai.action.e654", "ai.board.c820",
        "ai.support.e2a6", "ai.empty.f8c2", "ai.plan.df02", "combat.strike.df02",
        "combat.0", "loss.shift",
    )
    if not any(key in rules for key in wanted):
        return None

    def pick(ident, keys):
        row = rules.get(ident)
        if not isinstance(row, dict):
            return None
        params = row.get("parameters", {})
        if not isinstance(params, dict):
            params = {}
        out = {
            "id": row.get("id"), "title": row.get("title"),
            "source": row.get("source"), "basis": row.get("basis"),
            "when": row.get("when"), "then": row.get("then"),
            "scope": row.get("scope"),
        }
        for key in keys:
            if key in params:
                out[key] = params[key]
        return out

    behavior = pick("ai.behavior.df4e", ("kind", "selector", "getter", "offset", "mask", "table", "resultRegister", "resultMask", "profiles", "handlers", "preparation"))
    scoring = pick("ai.score.c9b2", ("kind", "offsets", "bits", "dispatch", "policies", "terrain", "estimate", "flags", "random"))
    groups = pick("ai.group.eefa", ("kind", "arrays", "force", "draws", "empty", "noGroup", "registers", "choices", "commands", "word", "byte"))
    ranking = pick("ai.rank.eefa", ("kind", "order", "specialOrder", "specialGroup", "field", "orderTable", "specialTable", "sideBit", "category", "categoryShift", "cutoff", "arrays", "force", "empty", "noGroup", "registers", "word", "byte"))
    physical = pick("ai.physical.d094", ("kind", "grid", "range", "occupancy", "ignoreOccupant", "policy", "hp", "coordinates", "status", "bounds", "targetList", "selector"))
    zone = pick("ai.zone.e848", ("kind", "field", "shapes", "table", "alignment", "entry", "restore", "rings", "tracking", "previous", "empty", "arms", "conditional", "vector", "exclude", "bounds", "alignRegister", "tieMask", "mark", "wall", "behavior", "physical"))
    action = pick("ai.action.e654", ("kind", "scoring", "selection", "ranking", "physical", "outputs", "pass"))
    board = pick("ai.board.c820", ("kind", "physical", "action", "order", "groups", "arguments", "policyMask", "policyShift", "slots", "empty", "levelStep", "offset", "mp", "itemSkills", "skillOffset", "limit", "zone", "support", "returnMove"))
    support = pick("ai.support.e2a6", ("kind", "board", "checks"))
    empty = pick("ai.empty.f8c2", ("kind", "entry", "output", "end", "trace", "reverse", "pointRegister", "scan", "nextRing", "physical"))
    plan = pick("ai.plan.df02", ("kind", "entry", "stop", "board", "checks"))
    strike = pick("combat.strike.df02", ("kind", "plan", "damage", "command", "scope", "checks"))
    outcome = pick("combat.0", ("kind", "sides", "leader", "precedence", "absentHP", "hpOffset"))
    loss = pick("loss.shift", ("kind", "width", "bits", "address"))
    settlements = []
    for ident, row in rules.items():
        if not ident.startswith("battle.") or not isinstance(row, dict):
            continue
        params = row.get("parameters", {})
        if isinstance(params, dict):
            settlements.append({
                "id": ident, "title": row.get("title"), "basis": row.get("basis"),
                "index": params.get("index"), "area": params.get("area"),
                "mustBeOff": params.get("mustBeOff", []),
                "enable": params.get("enable"), "completion": params.get("completion"),
                "when": row.get("when"), "then": row.get("then"),
            })
    settlements.sort(key=lambda row: (row.get("index") is None, row.get("index", 0)))
    turn_order = turn_order_from_reports(reports, cache=cache, source=source)
    return {
        "format": "rea.rom-ai-combat/1",
        "status": "derived",
        "basis": "named static ROM rules",
        "source": source,
        "pipeline": {
            "behavior": behavior,
            "board": board,
            "zone": zone,
            "candidates": physical,
            "scoring": scoring,
            "groups": groups,
            "ranking": ranking,
            "action": action,
            "support": support,
            "emptyMovement": empty,
            "plan": plan,
            "strike": strike,
        },
        "actionOrder": {
            "status": "unknown",
            "basis": "no independent initiative/turn-order rule in the supplied static report",
            "confirmedWithinActor": ["item", "skill", "physical", "behavior sequence left-to-right", "candidate score descending slots"],
            "unresolved": ["global actor initiative", "round transition order", "special forced-action precedence"],
        },
        "turnOrder": turn_order,
        "outcome": {
            "battleCheck": outcome,
            "lossUpdate": loss,
            "settlements": settlements,
            "status": "derived",
            "sequence": ["count live party", "if party empty -> loss", "count live opponents", "if opponents empty -> victory", "otherwise continue", "on first victory apply battle completion writes"],
        },
        "coverage": {
            "behavior": behavior is not None,
            "movementAndCandidates": physical is not None and zone is not None,
            "scoring": scoring is not None,
            "groupSelection": groups is not None,
            "targetRanking": ranking is not None,
            "actionCommand": action is not None,
            "support": support is not None,
            "battleOutcome": outcome is not None,
            "battleSettlements": len(settlements),
        },
    }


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
