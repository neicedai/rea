"""Optional static-cache evidence adapter for ROM narrative semantics.

The adapter is format-aware but title-neutral. It only emits a candidate when
the cache can be joined to an already extracted ROM row by its numeric code or
portrait table address. It never replaces the ROM reading or promotes a cache
label to a confirmed identity.
"""

from hashlib import sha256


def evidence(cache, out, *, source="existing-static-cache"):
    if not isinstance(cache, dict):
        return {}
    # A cache from another image is never a candidate.  An absent ROM field is
    # accepted for legacy caches, but a present digest must match the ROM row
    # that is about to receive the evidence.
    cached_rom = cache.get("rom")
    rom = out.get("rom")
    if cached_rom and rom and cached_rom != rom:
        return {}
    result = {
        "source": source,
        "rom": cached_rom,
        "sha256": cache.get("_sha256"),
        "portraits": {},
        "glyphs": {},
    }
    actors = {a.get("id"): a for a in out.get("actors", ())}
    for row in cache.get("portraits", ()):
        ident = str(row.get("id", ""))
        slot = row.get("slot")
        if not ident.startswith("face/") or slot is None or not row.get("name"):
            continue
        key = next(
            (a.get("id") for a in actors.values() if a.get("kind") == "portrait" and a.get("index") == slot),
            None,
        )
        if not key:
            continue
        result["portraits"][key] = {
            "table": actors[key].get("table"),
            "at": row.get("entry"),
            "resource": row.get("pointer"),
            "name": row.get("name"),
            "compressedSha256": row.get("compressedSha256"),
        }
    codes = {}
    for row in cache.get("fonts", ()):
        for glyph in row.get("glyphs", ()):
            value = glyph.get("code")
            try:
                code = int(value, 16) if isinstance(value, str) else int(value)
            except (TypeError, ValueError):
                continue
            if glyph.get("char"):
                codes.setdefault(code, []).append(glyph)
    for glyph in out.get("glyphs", ()):
        code = glyph.get("code")
        matches = codes.get(code, ())
        if len(matches) != 1:
            continue
        row = matches[0]
        result["glyphs"][f"{glyph.get('first', 0):04X}:{code:04X}"] = {
            "text": row.get("char"),
            "offset": row.get("offset"),
            "bitmap": row.get("bitmap"),
        }
    if not result["portraits"] and not result["glyphs"]:
        return {}
    return result


def load(path, out, *, source="existing-static-cache"):
    from pathlib import Path
    import json

    p = Path(path)
    cache = json.loads(p.read_text(encoding="utf8"))
    cache["_sha256"] = sha256(p.read_bytes()).hexdigest()
    return evidence(cache, out, source=source)
