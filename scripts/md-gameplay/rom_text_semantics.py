"""Evidence-preserving semantic links for ROM-only narrative output.

This layer joins already proven byte-level facts. It never invents a speaker or
turns an absent condition into a default flag value.
"""
from collections import defaultdict
from collections import Counter


def enrich(out, world=None):
    """Join ROM facts and optional, hash-checked static-cache evidence.

    ``world.semanticEvidence`` is deliberately optional.  When present, its
    portrait rows must carry the ROM table entry, resource pointer and the
    compressed-resource digest.  A cache row can therefore improve the handoff
    without being promoted to a ROM-derived fact.  The resulting identity and
    speaker statuses remain ``cache-candidate``.
    """
    evidence = (world or {}).get("semanticEvidence", {}) if isinstance(world, dict) else {}
    portrait_evidence = evidence.get("portraits", {}) if isinstance(evidence, dict) else {}
    actors = {a["id"]: a for a in out.get("actors", ())}
    name_rows = {a["id"]: a for a in actors.values() if a.get("kind") in ("name-candidate", "member")}
    portrait_links = []
    unresolved_portraits = []
    for a in actors.values():
        candidate = a.get("nameCandidate")
        if candidate and candidate in name_rows:
            a["identity"] = "index-candidate"
            a["identityConfidence"] = "candidate"
            a["name"] = name_rows[candidate].get("name")
            a["nameBasis"] = a.get("basis", {"kind": "matching-index-domain"})
            portrait_links.append({
                "portrait": a["id"],
                "nameCandidate": candidate,
                "name": a.get("name"),
                "basis": a.get("nameBasis"),
            })
        elif a.get("kind") == "portrait":
            cached = portrait_evidence.get(a["id"])
            if (
                isinstance(cached, dict)
                and cached.get("table") == a.get("table")
                and cached.get("at") == a.get("at")
                and cached.get("resource") == a.get("resource")
            ):
                a["identity"] = "cache-candidate"
                a["identityConfidence"] = "exact-static-cache"
                a["name"] = cached.get("name")
                a["nameBasis"] = {
                    "kind": "exact-static-cache",
                    "source": evidence.get("source", "existing-static-cache"),
                    "compressedSha256": cached.get("compressedSha256"),
                }
                a["cacheEvidence"] = {
                    "table": cached.get("table"),
                    "at": cached.get("at"),
                    "resource": cached.get("resource"),
                    "compressedSha256": cached.get("compressedSha256"),
                }
                portrait_links.append({
                    "portrait": a["id"],
                    "name": a.get("name"),
                    "basis": a.get("nameBasis"),
                    "status": "cache-candidate",
                })
                continue
            unresolved_portraits.append(a["id"])

    speaker_links = []
    for r in out.get("records", ()):
        for u in r.get("utterances", ()):
            portrait = u.get("actor")
            a = actors.get(portrait, {})
            candidate = a.get("nameCandidate")
            if candidate and candidate in name_rows:
                u["speaker"] = portrait
                u["speakerNameCandidate"] = candidate
                u["speakerName"] = name_rows[candidate].get("name")
                u["speakerBasis"] = a.get("nameBasis", a.get("basis"))
                u["speakerStatus"] = "index-candidate"
                speaker_links.append({
                    "record": r["id"],
                    "start": u.get("start"),
                    "end": u.get("end"),
                    "portrait": portrait,
                    "nameCandidate": candidate,
                    "name": name_rows[candidate].get("name"),
                    "basis": a.get("nameBasis", a.get("basis")),
                    "speakerStatus": "index-candidate",
                })
            elif portrait and a.get("identity") == "cache-candidate":
                u["speaker"] = portrait
                u["speakerName"] = a.get("name")
                u["speakerBasis"] = a.get("nameBasis")
                u["speakerStatus"] = "cache-candidate"
                speaker_links.append({
                    "record": r["id"],
                    "start": u.get("start"),
                    "end": u.get("end"),
                    "portrait": portrait,
                    "name": a.get("name"),
                    "basis": a.get("nameBasis"),
                    "speakerStatus": "cache-candidate",
                })
            elif portrait:
                u["speaker"] = portrait
                u["speakerStatus"] = "unresolved-portrait"
                u["speakerStatus"] = "unresolved-portrait"
                speaker_links.append({
                    "record": r["id"],
                    "start": u.get("start"),
                    "end": u.get("end"),
                    "portrait": portrait,
                    "speakerStatus": "unresolved-portrait",
                    "status": "unresolved-portrait",
                })

    by_record = defaultdict(lambda: {"flags": [], "interactions": [], "routes": [], "code": [], "questions": []})
    for b in out.get("branches", ()):
        if b.get("record"):
            by_record[b["record"]]["flags"].append({"at": b.get("at"), "kind": b.get("kind"), "arms": b.get("arms", [])})
        for arm in b.get("arms", ()):
            target = arm.get("to", {}).get("record")
            if target:
                by_record[target]["flags"].append({"at": b.get("at"), "kind": b.get("kind"), "when": arm.get("when"), "source": b.get("record")})
    for i in out.get("interactions", ()):
        record = i.get("record")
        if record:
            by_record[record]["interactions"].append({"id": i.get("id"), "objects": i.get("objects", []), "arms": i.get("arms", [])})
        for arm in i.get("arms", ()):
            target = arm.get("to", {}).get("record")
            if target:
                by_record[target]["interactions"].append({"id": i.get("id"), "when": arm.get("tests", []), "source": record})
    for route in out.get("routes", ()):
        for d in route.get("displays", ()):
            if d.get("record"):
                by_record[d["record"]]["routes"].append({"id": route.get("id"), "kind": route.get("kind"), "tests": route.get("tests", []), "steps": route.get("steps", [])})
    for item in out.get("codeSelections", ()):
        for record in item.get("texts", ()):
            by_record[record]["code"].append({"id": item.get("id"), "pc": item.get("pc"), "entry": item.get("entry"), "tests": item.get("tests", [])})
    for q in out.get("questions", ()):
        for record in q.get("records", ()):
            by_record[record]["questions"].append({"at": q.get("at"), "arms": q.get("arms", [])})

    relation_rows = []
    unresolved_conditions = []
    for r in out.get("records", ()):
        rel = by_record.get(r["id"], {})
        if not any(rel.values()):
            continue
        condition = {
            "flags": rel["flags"],
            "interactions": rel["interactions"],
            "routes": rel["routes"],
            "code": rel["code"],
            "questions": rel["questions"],
        }
        r["triggerConditions"] = condition
        kinds = [k for k, v in rel.items() if v]
        status = "proven" if any(rel[k] for k in ("flags", "interactions", "routes", "code", "questions")) else "unknown"
        relation_rows.append({"record": r["id"], "kinds": kinds, "status": status})

    # A missing display edge is a coverage classification, not a dead-code
    # claim.  Text tables contain empty sentinels, control-only entries,
    # shared fallback strings and ordinary candidates.  Keep those cases
    # separate so downstream reconstruction tools do not discard them.
    usage = {}
    by_relation = {x["record"]: x for x in relation_rows}
    duplicate_keys = defaultdict(list)
    for r in out.get("records", ()):
        if r.get("role") == "message":
            duplicate_keys[(r.get("pool"), r.get("rawHex"))].append(r["id"])
    for r in out.get("records", ()):
        rel = by_relation.get(r["id"], {})
        kinds = set(rel.get("kinds", ()))
        if kinds & {"routes", "points", "blocks", "questions", "code", "incoming", "leads"}:
            category = "linked"
        elif not (r.get("text") or "").strip() and not any(
            t.get("kind") == "glyphs" and t.get("codes") for t in r.get("tokens", ())
        ):
            category = "empty-sentinel"
        elif any(t.get("kind") in {"event", "choice", "flag-records", "flag-bytes", "transfer", "return"} for t in r.get("tokens", ())):
            category = "control-only-unlinked"
        elif any(
            t.get("kind") in {"portrait-candidate", "argument"}
            or "substitution" in t
            for t in r.get("tokens", ())
        ):
            category = "dynamic-display-candidate"
        elif len(duplicate_keys.get((r.get("pool"), r.get("rawHex")), ())) > 1:
            category = "shared-text-candidate"
        else:
            category = "unlinked-text-candidate"
        r["usageClass"] = category
        usage[r["id"]] = {
            "category": category,
            "relationKinds": sorted(kinds),
            "sharedWith": duplicate_keys.get((r.get("pool"), r.get("rawHex")), [])
            if category == "shared-text-candidate"
            else [],
        }

    glyph_status = Counter(g.get("status", "unknown") for g in out.get("glyphs", ()))
    glyph_review = []
    for g in out.get("glyphs", ()):
        if g.get("status") in {"disputed", "parallel-candidate", "punctuation-candidate", "check-reading", "repertoire-candidate"}:
            glyph_review.append({
                "first": g.get("first"),
                "code": g.get("code"),
                "status": g.get("status"),
                "text": g.get("text"),
                "alternatives": g.get("alternatives", []),
                "parallelReading": g.get("parallelReading"),
                "ocrText": g.get("ocrText"),
            })

    cache_glyphs = evidence.get("glyphs", {}) if isinstance(evidence, dict) else {}
    cache_glyph_links = []
    for g in out.get("glyphs", ()):
        cache = cache_glyphs.get(f"{g.get('first', 0):04X}:{g.get('code', 0):04X}")
        if not isinstance(cache, dict) or not cache.get("text"):
            continue
        g["cacheCandidate"] = cache["text"]
        g["cacheEvidence"] = {
            "source": evidence.get("source", "existing-static-cache"),
            "sha256": evidence.get("sha256"),
            "rom": evidence.get("rom"),
            "sameAsRom": evidence.get("rom") == out.get("rom"),
        }
        cache_glyph_links.append({
            "first": g.get("first"),
            "code": g.get("code"),
            "romText": g.get("text"),
            "cacheText": cache["text"],
            "status": "same" if g.get("text") == cache["text"] else "cache-candidate",
        })

    dynamic = []
    for r in out.get("records", ()):
        for t in r.get("tokens", ()):
            if "substitution" in t:
                tag = t["substitution"]
                dynamic.append({
                    "record": r["id"],
                    "at": t.get("at"),
                    "mode": tag.get("mode"),
                    "role": tag.get("role"),
                    "address": tag.get("address"),
                    "cursor": tag.get("cursor"),
                    "nameCandidate": tag.get("nameCandidate"),
                    "basis": "proven-display-handler",
                })

    # A model may expose a member/name table without exposing a portrait token
    # in the text stream.  Keep exact-digest cache bindings in that case so a
    # reconstruction tool can connect the roster to its avatar candidates
    # without pretending that a speaker was observed in a given line.
    portrait_catalog = list(evidence.get("portraitCatalog", ())) if isinstance(evidence, dict) else []
    portrait_bindings = list(evidence.get("portraitBindings", ())) if isinstance(evidence, dict) else []
    dialogue_candidates = list(evidence.get("dialogueRecords", ())) if isinstance(evidence, dict) else []
    for binding in portrait_bindings:
        actor = actors.get(binding.get("actor"))
        if actor is not None:
            actor["portraitCandidates"] = list(binding.get("portraits", ()))
            actor["portraitBasis"] = "exact-static-cache"
    # Join cache dialogue rows by the exact ROM byte offset.  The result is a
    # candidate relation, since the cache is an independent static pass and
    # the current extractor may not expose the portrait control token.
    by_offset = {
        offset: r
        for r in out.get("records", ())
        for offset in (r.get("start"), r.get("payload"))
        if offset is not None
    }
    cache_dialogue_links = []
    for row in dialogue_candidates:
        record = by_offset.get(row.get("offset"))
        if not record:
            continue
        record.setdefault("speakerCandidates", [])
        for voice in row.get("voices", ()):
            face = next((x for x in voice.get("portraits", ()) if str(x).startswith("face/")), None)
            link = {
                "record": record.get("id"),
                "offset": row.get("offset"),
                "name": voice.get("label"),
                "portrait": face,
                "actor": voice.get("actor"),
                "slot": voice.get("slot"),
                "requires": voice.get("requires", []),
                "basis": "exact-static-cache-offset",
                "speakerStatus": "cache-candidate",
            }
            record["speakerCandidates"].append(link)
            cache_dialogue_links.append(link)

    event_conditions = []
    route_by_entry = defaultdict(list)
    for row in out.get("routes", ()):
        route_by_entry[row.get("entry")].append(row)
    code_by_entry = defaultdict(list)
    for row in out.get("codeSelections", ()):
        code_by_entry[row.get("entry")].append(row)
    interaction_by_target = defaultdict(list)
    for row in out.get("interactions", ()):
        for arm in row.get("arms", ()):
            interaction_by_target[arm.get("target")].append(row)
    for i, e in enumerate(out.get("events", ())):
        target = e.get("target") or e.get("record")
        if not target:
            continue
        location = {
            key: e.get(key)
            for key in ("room", "area", "grid", "order", "at", "bounds")
            if key in e
        }
        rel = by_record.get(target, {})
        tests = []
        sources = []
        for row in list(route_by_entry.get(target, ())) + list(code_by_entry.get(target, ())):
            tests.extend(row.get("tests", [])); sources.append(row.get("id"))
        for row in interaction_by_target.get(target, ()):
            for arm in row.get("arms", ()):
                tests.extend(arm.get("tests", [])); sources.append(row.get("id"))
        for key in ("flags", "interactions", "routes", "code", "questions"):
            for row in rel.get(key, ()):
                if isinstance(row, dict):
                    tests.extend(row.get("tests", []))
                    if row.get("when"): tests.append(row["when"])
        # Some ROM event tables carry their predicate in the row itself and
        # therefore have no separate call/route edge.  Preserve those values
        # as evidence instead of treating the row as an unconfirmed event.
        intrinsic_keys = (
            "flag", "requiresOn", "requiresOff", "flags", "area", "room",
            "grid", "at", "row", "column", "battle", "group", "option",
            "reader", "pattern", "witness", "default", "pair", "callback",
        )
        intrinsic = {
            key: e.get(key)
            for key in intrinsic_keys
            if key in e and e.get(key) is not None
        }
        if tests or sources or rel.get("flags") or rel.get("interactions") or rel.get("routes") or rel.get("code"):
            status = "proven"
        elif intrinsic:
            tests.append({"kind": "event-table-predicate", "values": intrinsic})
            status = "intrinsic-proven"
        elif e.get("kind") == "coordinate-command" and location:
            # The map dispatcher is itself a ROM-backed trigger.  Its RAM
            # predicate may be absent, but the location/order trigger is known.
            status = "location-proven"
        else:
            status = "unconfirmed"
        event_conditions.append({
            "event": i,
            "target": target,
            "status": status,
            "tests": tests,
            "sources": sources,
            "location": location,
            "intrinsic": intrinsic,
        })
        if status == "unconfirmed": unresolved_conditions.append(i)

    out["semantic"] = {
        "format": "rea.rom-semantics/1",
        "speakerResolution": {
            "portraitLinks": portrait_links,
            "resolvedUtterances": sum(1 for x in speaker_links if x.get("speakerStatus") in ("index-candidate", "cache-candidate")),
            "romResolvedUtterances": sum(1 for x in speaker_links if x.get("speakerStatus") == "index-candidate"),
            "cacheResolvedUtterances": sum(1 for x in speaker_links if x.get("speakerStatus") == "cache-candidate"),
            "unresolvedUtterances": sum(1 for x in speaker_links if x.get("status") == "unresolved-portrait"),
            "unresolvedPortraits": unresolved_portraits,
            "cachePortraitCatalog": portrait_catalog,
            "cachePortraitBindings": portrait_bindings,
            "boundActorCount": len({x.get("actor") for x in portrait_bindings if x.get("actor")}),
            "cacheDialogueLinks": cache_dialogue_links,
            "cacheDialogueCount": len(cache_dialogue_links),
        },
        "dialogueRelations": speaker_links,
        "recordConditions": relation_rows,
        "recordUsage": {
            "counts": dict(Counter(x["category"] for x in usage.values())),
            "records": usage,
        },
        "glyphEvidence": {
            "counts": dict(glyph_status),
            "review": glyph_review,
            "cacheLinks": cache_glyph_links,
            "cacheSame": sum(x["status"] == "same" for x in cache_glyph_links),
            "cacheCandidates": sum(x["status"] == "cache-candidate" for x in cache_glyph_links),
            "basis": "independent raster/OCR votes, parallel font forms and repertoire rules",
        },
        "dynamicSubstitutions": {
            "count": len(dynamic),
            "modes": dict(Counter(x.get("mode") for x in dynamic)),
            "roles": dict(Counter(x.get("role") for x in dynamic)),
            "items": dynamic,
            "basis": "proven display handler only; absent substitutions remain unknown",
        },
        "eventConditions": event_conditions,
        "unresolvedConditions": unresolved_conditions,
        "basis": "ROM code, text control tokens, portrait index table, name roster and existing static event graph",
        "cacheEvidence": {
            "source": evidence.get("source"),
            "rom": evidence.get("rom"),
            "sha256": evidence.get("sha256"),
            "portraitLinks": sum(1 for x in portrait_links if x.get("status") == "cache-candidate"),
            "glyphLinks": len(cache_glyph_links),
        } if portrait_evidence or cache_glyph_links else None,
    }
