"""Static text recovery. The only inputs are platform and cartridge bytes.

Each producer owns its source intervals. A container frame can continue
past the visible terminator. Keep these addresses separate for verification.
"""

from collections import defaultdict
from hashlib import sha256

import rom_text_font as font
import rom_text_prefix as prefix
import rom_text_banks as banks
import rom_text_controls as controls
from rom_text_prefix import number


def symbols(data):
    return [f"{v:02X}" for v in data]


def font_ref(f, code):
    return f"{f.first:04X}/{code:04X}"


def key(address):
    return f"t{address:06X}"


def guess_tagged_width(b, d):
    if d.get("kind") != "portrait-candidate":
        return
    op = d["handler"]
    if b[op : op + 2] != b"\x4e\xb9":
        return
    target = controls.target(b, op)
    if not 0 <= target <= len(b) - 16:
        return
    # In a mode-sensitive handler, an additional octet is copied from
    # the same cursor only when the mode word equals the immediate.
    for p in range(target, min(target + 96, len(b) - 11), 2):
        if font.word(b, p) == 0x4E75:
            return
        if (
            font.word(b, p) == 0x0C78
            and font.word(b, p + 6) == 0x6604
            and font.word(b, p + 8) & 0xFFF8 == 0x11D8
        ):
            d["extraMode"] = dict(
                compare=p,
                address=font.word(b, p + 4),
                equals=font.word(b, p + 2),
                read=p + 8,
                width=1,
            )
            return


def align_optional(b, p, end, f, desc, ops):
    if not desc.get("extraMode"):
        return False
    i = p + 1 + desc["argc"]
    if i + 1 >= end:
        return False
    if b[i] in ops or f.contains(number(b, i, 2)):
        return False
    return b[i + 1] in ops or f.contains(number(b, i + 1, 2))


def tokenize(data, begin, f, reader, terms, used, issues, *, short=False, tags=()):
    """Convert an indexed payload into lossless, addressable token spans."""
    ops = reader.get("operations", {}) if reader else {}
    result = []
    p = 0
    end = len(data)
    at_start = True
    while p < end:
        addr = begin + p
        code = data[p]
        if code in terms:
            result.append(dict(at=addr, kind="end", code=code))
            break
        if (
            p + 1 < end - int(bool(terms))
            and f.first >> 8 <= code <= (f.first + f.count - 1) >> 8
        ):
            pair = f.code(code, data[p + 1])
            if f.contains(pair):
                used[f.first].add(pair)
                if not result or result[-1]["kind"] != "glyphs":
                    result.append(dict(at=addr, kind="glyphs", codes=[]))
                result[-1]["codes"].append(pair)
                p += 2
                at_start = False
                continue
        op = ops.get(code, {})
        if at_start and op.get("prefix"):
            op = op["prefix"]
        if not p and tags:
            op = next(
                (
                    item
                    for item in tags
                    if item["start"] <= addr < item["end"] and item["code"] == code
                ),
                op,
            )
        single = bool(
            reader and 0 <= reader.get("single", -1) and code < reader.get("lead", 0)
        )
        kind = op.get("kind", "single" if short or single else "unknown")
        args = op.get("argc", 0)
        detail = {}
        if kind == "extended" and p + 1 < end:
            sub = op["subcommands"]["entries"].get(data[p + 1])
            if sub and sub["extra"] is not None:
                args += sub["extra"]
                detail["subHandler"] = sub["handler"]
            else:
                detail["unresolvedSize"] = True
                issues.append(f"unknown-subcommand:{addr:x}")
                if (
                    short
                    and p + 2 < end
                    and f.contains(f.code(data[p + 1], data[p + 2]))
                ):
                    # An alternate consumer may use the leading octet
                    # as a tag. Don't swallow a possible first glyph.
                    kind = "possible-tag"
                    args = 0
        if align_optional(data, p, end, f, op, ops):
            args += 1
            detail["conditionalWidth"] = "alignment-inferred"
        if args and p + args >= end - int(bool(terms)):
            issues.append(f"truncated-control:{addr:x}")
            kind = "truncated"
            args = max(0, end - p - 1 - int(bool(terms)))
        row = dict(at=addr, kind=kind, code=code, **detail)
        if args:
            row["args"] = list(data[p + 1 : p + 1 + args])
        if "handler" in op:
            row["handler"] = op["handler"]
        if kind == "event" and args == 2:
            row["event"] = number(data, p + 1, 2)
        if kind == "portrait-candidate" and args:
            row["portrait"] = data[p + 1]
        result.append(row)
        if kind != "flag-records":
            at_start = False
        p += 1 + args
    return result


def reconstruct(tokens, f):
    out = bytearray()
    for t in tokens:
        if t["kind"] != "glyphs":
            out.append(t["code"])
            out.extend(t.get("args", ()))
            continue
        if "sourceHex" in t:
            out.extend(bytes.fromhex(t["sourceHex"]))
            continue
        for value in t["codes"]:
            x, y = divmod(value, 256)
            if f.transform["kind"] == "xor-high":
                # Reversibility is not guaranteed at exception bytes.
                # The actual two bytes are retained with exception glyphs.
                if y not in f.transform["exceptResults"]:
                    y ^= x
            out.extend((x, y))
    return bytes(out)


def add(out, spec, cells, f, reader, used, issues):
    meta = dict(spec, id=f"pool{spec['start']:06X}")
    if reader:
        meta["reader"] = reader["table"]
        if tags := list(controls.local_prefixes(out["_bytes"], spec, reader)):
            meta["prefixes"] = tags
        if all(r["table"] != reader["table"] for r in out["readers"]):
            for d in reader["operations"].values():
                guess_tagged_width(out["_bytes"], d)
            out["readers"].append(reader)
    is_label = spec["kind"] == "length-labels"
    if f:
        meta["fontFirst"] = f.first
        meta["fontIndex"] = out["_fonts"].index(f)
    entries = out["records"] if f else out["streams"]
    if not f:
        meta["decodedAlphabet"] = "unmapped-bytes"
    out["pools"].append(meta)
    seen = out["_seen"]
    for i, (start, end, data, bits) in enumerate(cells):
        if start in seen:
            issues.append(f"overlapping-record:{start:x}")
            continue
        seen.add(start)
        offset = spec.get("prefix", 0 if spec["kind"] == "sentinel" else 1)
        begin = start + offset
        raw = out["_bytes"][start:end]
        r = dict(
            id=key(start),
            pool=meta["id"],
            index=i,
            start=start,
            payload=begin,
            end=end,
            rawHex=raw.hex(),
        )
        if not f:
            r["decodedHex"] = data.hex()
            if bits is not None:
                r["bits"] = bits
            entries.append(r)
            continue
        short = spec["kind"] == "sentinel" and (
            not reader or "alternateTerminators" in reader
        )
        terms = [] if is_label else spec.get("terminators") or [spec["terminator"]]
        tokens = tokenize(
            data,
            begin,
            f,
            reader,
            terms,
            used,
            issues,
            short=short,
            tags=meta.get("prefixes"),
        )
        r.update(
            tokens=tokens,
            role="label"
            if is_label
            else "short-text"
            if short
            else "message"
            if reader
            else "text",
        )
        rendered = reconstruct(tokens, f)
        if rendered != data[: len(rendered)]:
            # Preserve the input of a non-injective transform on the
            # corresponding glyph span, not a lossy inverse.
            for t in tokens:
                if t["kind"] == "glyphs":
                    q = t["at"] - begin
                    v = data[q : q + len(t["codes"]) * 2]
                    if reconstruct([t], f) != v:
                        t["sourceHex"] = v.hex()
        if begin + len(rendered) < end:
            r["afterEndHex"] = raw[offset + len(rendered) :].hex()
        entries.append(r)


def raw_pools(b, platform, out, issues):
    fonts = out["_fonts"]
    readers = controls.indexed(b) if platform == "md" else []
    used = defaultdict(set)
    order = "big" if platform == "md" else "little"
    for spec, cells in prefix.discover(b, order, issues):
        f = banks.fit(cells, fonts) if spec["kind"] == "byte-length" else None
        control = controls.length_controls(b, spec["terminator"]) if f else None
        if f or spec["kind"] == "context-prefix":
            add(out, spec, cells, f, control, used, issues)
    if fonts:
        for gen in (
            banks.labels(b, fonts, issues),
            banks.pools(b, fonts, readers, issues),
        ):
            for spec, cells, f, reader in gen:
                add(out, spec, cells, f, reader, used, issues)
    out["_used"] = used
    for p in out["pools"]:
        if p["kind"] != "context-prefix":
            continue
        parallels = [
            s["id"]
            for s in out["pools"]
            if s["kind"] == "byte-length"
            and s["stride"] == p["stride"]
            and s["decoded"] == p["decoded"]
            and s["terminator"] == p["terminator"]
        ]
        if len(parallels) == 1:
            p["parallelCandidate"] = parallels[0]


def scan(b, platform):
    issues = []
    out = dict(
        format="rea.rom-narrative/1",
        platform=platform,
        rom=sha256(b).hexdigest(),
        size=len(b),
        origin="rom-only-static",
        complete=False,
        pools=[],
        records=[],
        streams=[],
        readers=[],
        _bytes=b,
        _seen=set(),
        _fonts=[],
        issues=issues,
    )
    if platform == "md":
        import rom_text_ascii

        out["_fonts"] = font.discover(b, issues)
        raw_pools(b, platform, out, issues)
        rom_text_ascii.add(out)
    elif platform in ("nes", "snes"):
        import rom_text_nintendo

        out["_used"] = {}
        rom_text_nintendo.add(b, platform, out)
    return out
