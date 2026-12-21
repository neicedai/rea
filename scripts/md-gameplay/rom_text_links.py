"""Link display services to text banks through code, never by matching counts."""

from collections import defaultdict
import re

from rom_text_prefix import number
from rom_text_controls import calls, target
from rom_text_font import word


def absolute(v):
    return v | 0xFF0000 if v & 0x8000 else v


def pointer_loads(b, start, bytes_to_check):
    """MOVEm.L (absolute).L,An or LEA ... . Stop at a return.

    Recognize alternatives a branch can select. An address inside the
    machine code is not itself a text bank.
    """
    for pc in range(start, min(len(b) - 5, start + bytes_to_check), 2):
        ins = word(b, pc)
        if ins in (0x4E75, 0x4E73):
            return
        if ins & 0xF1FF in (0x2079, 0x41F9):
            p = number(b, pc + 2, 4)
            indirect = ins & 0xF1FF == 0x2079
            addr = number(b, p, 4) if indirect else p
            if 0 <= addr < len(b):
                yield dict(
                    pc=pc,
                    reg=(ins >> 9) & 7,
                    pointer=p,
                    indirect=indirect,
                    address=addr,
                )


def walker(b, pc, reg):
    """The masked ordinal controls a DBRA that adds length + header."""
    for p in range(pc, min(len(b) - 17, pc + 24), 2):
        if word(b, p) & 0xFFF8 != 0x0240:
            continue
        count = b[p + 1] & 7
        mask = word(b, p + 2)
        load = word(b, p + 8)
        count_reg = load >> 9 & 7
        if (
            mask > 0
            and mask & (1 + mask) == 0
            and word(b, p + 4) == 0x7000 + (count_reg << 9)
            and target(b, p + 6) == p + 14
            and load & 0xF1FF == 0x1010 + reg
            and word(b, p + 10) == 0xD1C0 + (reg << 9) + count_reg
            and word(b, p + 12) == 0x5288 + reg
            and word(b, p + 14) == 0x51C8 + count
            and word(b, p + 16) == 0xFFF8
        ):
            return dict(
                indexMask=p, stride=mask + 1, counter=count, loop=p + 8, end=p + 18
            )


def bank_links(b, entry, pools):
    """Follow direct selector calls and check the bank lookup consuming An."""
    if entry < 0 or entry >= len(b) or entry % 2:
        return
    for at, callee in calls(b, entry, entry + 80):
        p = at + (
            6 if word(b, at) == 0x4EB9 else 2 if b[at] == 0x61 and b[at + 1] else 4
        )
        for item in pointer_loads(b, callee, 48):
            r = item["reg"]
            if (
                word(b, p) != 0x2070 + (r << 9) + r
                or word(b, p + 2) < 0
                or word(b, p + 2) & 0x8FFF
            ):
                continue
            index = walker(b, p + 4, r)
            if not index:
                continue
            for pool in pools:
                if (
                    pool["kind"] not in ("byte-length", "context-prefix")
                    or pool["table"] != item["address"]
                    or pool["stride"] != index["stride"]
                    or pool["extra"] != 1
                ):
                    continue
                yield dict(
                    entry=entry,
                    load=at,
                    selector=callee,
                    selected=item,
                    lookup=p,
                    walker=index,
                    pool=pool["id"],
                )


def bank_map(out, world):
    b = out["_bytes"]
    scripts = world.get("scripts") or {}
    campaign = world.get("campaign") or {}
    tables = {
        "script": scripts.get("vm"),
        "victory": campaign.get("programs"),
        "before-battle": (campaign.get("introductions") or {}).get("programs"),
    }
    commands = {}
    candidates = set()
    for name, spec in tables.items():
        for op in (spec or {}).get("nodes", ()):
            if op.get("effect", {}).get("kind") != "word-counter":
                continue
            commands[name, op["pc"]] = op
            candidates.update(
                target(b, callee) for callee in op["effect"].get("consumers", ())
            )
    native = {}
    for entry in (scripts.get("programs") or {}).get("entries", ()):
        for node in entry["nodes"]:
            if (
                node["kind"] != "service"
                or "argument" not in node
                or "handler" not in node
            ):
                continue
            v = node["vector"]
            if (
                not 32 <= v < 48
                or number(b, 4 * v, 4) != node["handler"]
                or word(b, node["pc"]) != 0x4E40 + v - 32
                or word(b, node["pc"] + 2) != node["argument"]
            ):
                continue
            native[entry["target"], node["pc"]] = node
    handlers = {n["handler"] for n in native.values()}
    for h in handlers:
        candidates.update(q for _, q in calls(b, h, h + 48))
    points = scripts.get("points") or {}
    candidates.update(x["service"] for x in points.get("readers", ()))
    if not candidates:
        return {}, {}, {}
    links = list(
        x for addr in sorted(candidates) for x in bank_links(b, addr, out["pools"])
    )
    out["directoryUses"] = links
    by_entry = defaultdict(set)
    for x in links:
        by_entry[x["entry"]].add(x["pool"])
    # A pointer to a second alphabet remains listed in directoryUses.
    # Select a display binding only when the glyph reader is unique.
    text = {
        p["id"]
        for p in out["pools"]
        if p.get("kind") == "byte-length" and "reader" in p
    }
    by_entry = {
        k: next(iter(v & text)) for k, v in by_entry.items() if len(v & text) == 1
    }
    return by_entry, commands, native


def service_match(b, handler, by_entry):
    """Validate the inline word and the branch handling a sentinel."""
    for p in range(handler, min(len(b) - 11, handler + 40), 2):
        if (
            word(b, p) & 0xF1F8 != 0x3018
            or word(b, p + 2) != 0x0C40 + ((b[p] >> 1) & 7)
            or b[p + 6] != 0x66
        ):
            continue
        call = target(b, p + 6)
        if not p + 6 < call < p + 40:
            continue
        addr = target(b, call)
        if addr in by_entry:
            return dict(
                handler=handler,
                read=p,
                exclude=word(b, p + 4),
                call=call,
                entry=addr,
                pool=by_entry[addr],
            )


def slot_lookup(b, handler, read):
    """Locate a sprite-to-attribute lookup reached via an inline actor word."""
    for pc, q in calls(b, handler, read):
        if not (word(b, pc - 2) & 0xF1F8 == 0x3010 and q + 48 <= len(b)):
            continue
        if (
            word(b, q) == 0x48E7
            and word(b, q + 4) & 0xFFF8 == 0x240
            and word(b, q + 6) == 255
            and word(b, q + 16) & 0xF1F8 == 0x1028
            and word(b, q + 20) & 0xF1FF == 0x41FA
            and word(b, q + 24) & 0xF1F8 == 0xB010
            and b[q + 26] == 0x66
        ):
            table = q + 22 + int.from_bytes(b[q + 22 : q + 24], "big", signed=True)
            mismatch = target(b, q + 26)
            if not (
                0 <= table < len(b)
                and q + 28 <= mismatch <= q + 64
                and mismatch + 10 <= len(b)
            ):
                continue
            stride = word(b, mismatch + 2)
            if (
                word(b, mismatch) & 0xF1FF != 0xD0FC
                or not 3 <= stride <= 32
                or word(b, mismatch + 4) & 0xFFF8 != 0x0C50
                or target(b, mismatch + 8) != q + 24
            ):
                continue
            cmp = next(
                (
                    p
                    for p in range(handler, pc, 2)
                    if word(b, p) == 0x0C50 + (b[pc - 1] & 7)
                    and p + 6 < pc
                    and b[p + 4] == 0x67
                ),
                None,
            )
            if cmp is None:
                continue
            rows = []
            for p in range(
                table, min(len(b) - stride + 1, table + stride * 257), stride
            ):
                if word(b, p) == word(b, mismatch + 6):
                    if len(rows) > 1:
                        return dict(
                            handler=handler,
                            word=pc - 2,
                            empty=word(b, cmp + 2),
                            mask=word(b, q + 6),
                            lookup=q,
                            field=word(b, q + 18),
                            table=table,
                            stride=stride,
                            rows=rows,
                        )
                    break
                rows.append(
                    dict(at=p, sprite=b[p], attributes=list(b[p + 1 : p + stride]))
                )


def command_match(b, node, by_entry):
    links = [
        (site, target(b, site))
        for site in node["effect"]["consumers"]
        if target(b, site) in by_entry
    ]
    if len(links) == 1:
        at, addr = links[0]
        return dict(
            handler=node["handler"],
            counter=node["effect"]["address"],
            call=at,
            entry=addr,
            pool=by_entry[addr],
        )


def label_loaders(b, pools):
    expected = {p["reader"]: p for p in pools if p["kind"] == "length-labels"}
    if not expected:
        return
    for m in re.finditer(rb"\x4e\xb9\x00...", b, re.S):
        pc = m.start()
        if pc & 1:
            continue
        start = target(b, pc)
        if not 0 <= start < len(b) - 6 or word(b, start) & 0xF1FF not in (
            0x2079,
            0x41F9,
        ):
            continue
        for item in pointer_loads(b, start, 40):
            p = expected.get(item["pc"])
            if p and p["start"] == item["address"] and p["table"] == item["pointer"]:
                yield p, pc, item
