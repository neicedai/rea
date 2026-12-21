"""Recover control alphabets from byte comparisons and indexed branch tables.

Only attach a meaning when the handler itself shows the operation. Unknown
commands remain tokens, never whitespace. All offsets refer to the input ROM.
"""

import re
from collections import Counter
from rom_text_prefix import number
from rom_text_font import word, lea


def target(b, p):
    op = word(b, p)
    if op in (0x4EB9, 0x4EF9):
        return number(b, p + 2, 4)
    if op in (0x4EB8, 0x4EF8):
        return word(b, p + 2)
    if 0x6000 <= op < 0x7000:
        n = 1 if op & 255 else 2
        start = p + (1 if n == 1 else 2)
        if start + n <= len(b):
            return p + 2 + int.from_bytes(b[start : start + n], "big", signed=True)
    return -1


def calls(b, start, end):
    for p in range(max(0, start), min(end, len(b) - 1), 2):
        if word(b, p) in (0x4EB8, 0x4EB9) or b[p] == 0x61:
            q = target(b, p)
            if 0 <= q < len(b) and not q % 2:
                yield p, q


def length_controls(b, term):
    """Find compare-immediate chains dispatching back to a common reader."""
    candidates = []
    for m in re.finditer(rb"(?:\x0c[\x00-\x07]\x00.\x67\x00..){4,}", b, re.S):
        pc = m.start()
        if pc % 2 or word(b, m.end()) != 0x6000 or m.end() + 4 > len(b):
            continue
        loop = target(b, m.end())
        if not (0 <= loop < pc and pc - loop <= 1024):
            continue
        r = b[pc + 1]
        if not all(b[p + 1] == r for p in range(pc, m.end(), 8)):
            continue
        if bytes([12, r, 0, term]) not in b[loop:pc]:
            continue
        reader = target(b, loop)
        ops = {}
        for p in range(pc, m.end(), 8):
            code = b[p + 3]
            q = target(b, p + 4)
            if code in ops or not 0 <= q < len(b) - 4 or q % 2:
                break
            desc = dict(handler=q, dispatch=p, kind="control", argc=0)
            if reader >= 0 and target(b, q) == reader:
                desc.update(kind="argument", argc=1, operandRead=q)
            end = next(
                (
                    z
                    for z in range(q, min(len(b) - 3, q + 96), 2)
                    if word(b, z) == 0x6000 and target(b, z) == loop
                ),
                None,
            )
            if end is not None:
                desc["resume"] = end
                # A cursor reset and step in the same handler supply line
                # semantics; a wait is kept distinct from end of record.
                if re.search(rb"\x11\xfc..(..)\x06\x38..(..)", b[q:end], re.S):
                    desc["kind"] = "line"
                elif re.search(rb"\x02[\0-\7]..\x67[\x80-\xff]", b[q:end], re.S):
                    desc["kind"] = "wait"
            ops[code] = desc
        else:
            candidates.append(
                dict(
                    kind="compare-chain",
                    reader=reader,
                    loop=loop,
                    table=pc,
                    register=r,
                    terminator=term,
                    operations=ops,
                )
            )
    if len(candidates) == 1:
        return candidates[0]


def scans(b):
    """Post-increment sentinel scan nested inside a count-down loop."""
    out = {}
    for m in re.finditer(
        rb"\x0c[\x18-\x1e]\0.\x66\xfa[\x53][\x40-\x47]\x66\xf6\x4e\x75", b, re.S
    ):
        p = m.start()
        if p % 2:
            continue
        out[p] = dict(
            compare=p, terminator=b[p + 3], cursor=b[p + 1] & 7, counter=b[p + 7] & 7
        )
    return out


def scanner(b, q, loops):
    # A count mask and the zero case can precede the inner loop.
    if q < 0 or q + 6 >= len(b):
        return
    if q in loops:
        return loops[q]
    if word(b, q) & 0xFFF8 == 0x240 and b[q + 4] == 0x67:
        return loops.get(q + 6)


def ram_flags(b, q):
    if q < 0 or q + 10 >= len(b):
        return {}
    # MOVEM; LEA absolute-short; branch to shared bit extractor.
    if word(b, q) == 0x48E7:
        q += 4
    if word(b, q) & 0xF1FF != 0x41F8:
        return {}
    base = word(b, q + 2)
    ptr = (word(b, q) >> 9) & 7
    q += 4
    if b[q] == 0x60:
        q = target(b, q)
    if q < 0 or q + 22 > len(b):
        return {}
    if not (
        word(b, q) & 0xFFF8 == 0x240
        and word(b, q + 2) == 255
        and word(b, q + 6) & 0xFFF8 == 0xE648
        and word(b, q + 8) & 0xFFF8 == 0x240
        and word(b, q + 10) == 7
        and word(b, q + 12) & 0xF1FF == 0x303C
        and word(b, q + 14) == 7
        and word(b, q + 16) & 0xF1F8 == 0x9040
        and word(b, q + 18) & 0xF1FF == 0x130 + ptr
    ):
        return {}
    return dict(
        flagBase=base | 0xFF0000 if base & 32768 else base,
        bitOrder="msb",
        bitTest=q + 18,
    )


def tables(b):
    """PC-indexed branch slots, gated by a byte threshold and a bit mask."""
    for hit in re.finditer(rb"\x4e\xfb[\x00\x10\x20\x30\x40\x50\x60\x70].", b, re.S):
        at = hit.start()
        if at & 1 or at < 8:
            continue
        table = at + 2 + int.from_bytes(b[at + 3 : at + 4], "big", signed=True)
        reg = b[at + 2] >> 4
        if word(b, at - 4) != 0xD040 + (reg << 9) + reg or word(b, at - 2) != word(
            b, at - 4
        ):
            continue
        if not 0 <= table < len(b) - 16:
            continue
        for p in range(at - 8, max(-1, at - 100), -2):
            if word(b, p) & 0xFFF8 != 0xC00 or b[p + 2] or b[p + 4] not in (0x64, 0x65):
                continue
            first = b[p + 3]
            size = 256 - first
            if size < 4 or size > 128 or size & (size - 1) or table + 4 * size > len(b):
                continue
            if not (
                word(b, p - 2) & 0xF1F8 == 0x1018 and (b[p - 2] >> 1) & 7 == b[p + 1]
            ):
                continue
            if not (
                bytes([2, 64 + reg, 0, size - 1]) in b[p:at]
                or bytes([0x70 + 2 * reg, size - 1]) in b[p:at]
            ):
                continue
            dests = [target(b, j) for j in range(table, table + 4 * size, 4)]
            if (
                not all(word(b, j) == 0x6000 for j in range(table, table + 4 * size, 4))
                or not all(0 <= d < len(b) - 2 and d % 2 == 0 for d in dests)
                or len(set(dests)) < size // 2
            ):
                continue
            yield dict(
                kind="indexed",
                fetch=p - 2,
                cursor=b[p - 1] & 7,
                threshold=first,
                compare=p,
                dispatch=at,
                table=table,
                operations={
                    first + i: dict(handler=d, kind="control", argc=0)
                    for i, d in enumerate(dests)
                },
            )
            break


def nested(b, q, r):
    # Index into a signed offset table; its first entry is also its size.
    ref = lea(b, q + 4)
    if not ref or word(b, q + 10) != 0xD040 + (r << 9) + r:
        return
    dest, base = ref
    if word(b, q + 16) != 0x4E90 + dest:
        return
    width = word(b, base)
    if not (4 <= width <= 512 and not width % 2 and base + width < len(b)):
        return
    commands = {}
    for i in range(0, width, 2):
        pc = base + int.from_bytes(b[base + i : base + i + 2], "big", signed=True)
        if pc % 2 or not 0 <= pc < len(b) - 2:
            return
        stop = next(
            (
                p
                for p in range(pc, min(len(b) - 1, pc + 256), 2)
                if word(b, p) == 0x4E75
            ),
            None,
        )
        if stop is None:
            continue
        # Count only unambiguous, local cursor increments. An unresolved
        # branch has its own frontier and does not default to a word.
        extra = 0
        for p in range(pc, stop, 2):
            w = word(b, p)
            if w == 0x41E8 and p + 4 <= len(b):
                extra += word(b, p + 2)
            elif w & 0xF03F == 0x1018:
                extra += 1
        commands[i // 2] = dict(handler=pc, extra=extra if extra <= 16 else None)
    return dict(table=base, entries=commands)


def describe(b, info, loops):
    ptr = info["cursor"]
    before = info["fetch"]
    ops = info["operations"]
    c = info["compare"]
    # If the control comparison is immediately followed by a lower
    # threshold on the same octet, characters below it are single-byte
    # tiles. Bind this decoder only to that alphabet.
    if (
        c + 18 <= len(b)
        and b[c + 4] == 0x64
        and word(b, c + 6) == word(b, c)
        and b[c + 8] == 0
        and 0 < b[c + 9] < info["threshold"]
        and b[c + 10] == 0x65
        and 0 <= target(b, c + 12) < len(b)
    ):
        info["lead"] = b[c + 9]
        info["render"] = target(b, c + 12)
        info["single"] = target(b, c + 10)
    elif c + 6 < len(b) and b[c + 4] == 0x65:
        q = target(b, c + 4)
        if (
            0 <= q < len(b) - 6
            and word(b, q) == 0x4EB9
            and 0 <= target(b, q) < len(b) - 12
        ):
            r = target(b, q)
            r += 4 if word(b, r) == 0x48E7 else 0
            if (
                word(b, r) == word(b, c)
                and 0 < word(b, r + 2) < info["threshold"]
                and b[r + 4] == 0x65
                and word(b, r + 8) & 0xF1FF == 0x1018 + ptr
            ):
                info.update(
                    lead=word(b, r + 2), render=target(b, q), single=target(b, r + 4)
                )
    targets = sorted({x["handler"] for x in ops.values()})
    for code, d in ops.items():
        q = d["handler"]
        end = min(next((t for t in targets if t > q), len(b)), len(b) - 1, q + 768)
        if q + 4 > len(b):
            continue
        head = word(b, q)
        if head & 0xF1FF == 0x1018 + ptr and word(b, q + 2) == 0x4A00 + (
            (head >> 9) & 7
        ):
            d.update(kind="tile-argument", argc=1, operandRead=q)
        if (
            head & 0xF1F8 == 0x41E8
            and word(b, q + 2) > 0
            and word(b, q + 2) & (word(b, q + 2) - 1) == 0
            and q + 16 <= len(b)
            and word(b, q + 6) & 0xFFF8 == 0x0240
            and b[q + 10] == 0x66
            and word(b, q + 12) & 0xF1F8 == 0x41E8
        ):
            d.update(kind="line", rowBytes=word(b, q + 2))
        if head == 0x4E75:
            d["kind"] = "return"
            continue
        if head == 0x6000:
            d["kind"] = "transfer"
            d["target"] = target(b, q)
            continue
        if head == 0x41E8 + (ptr << 9) + ptr and 0 < word(b, q + 2) < 16:
            d.update(argc=word(b, q + 2), kind="skip")
            continue
        if head & 0xF1FF == 0x7000 and word(b, q + 2) & 0xF1FF == 0x1018 + ptr:
            r = b[q] >> 1 & 7
            d.update(argc=1, operandRead=q + 2)
            if (
                q + 18 <= len(b)
                and word(b, q + 4) == 0x4EB9
                and b[q + 10] in (0x66, 0x67)
            ):
                predicate = target(b, q + 4)
                false = target(b, q + 10)
                if (
                    word(b, false) == 0x41E8 + (ptr << 9) + ptr
                    and word(b, false + 2) == 1
                ):
                    d.update(
                        argc=2,
                        kind="conditional",
                        predicate=predicate,
                        skipWhen="set" if b[q + 10] == 0x67 else "clear",
                        **ram_flags(b, predicate),
                    )
                    scan = scanner(b, target(b, q + 16), loops)
                    if scan:
                        d.update(kind="flag-records", scan=scan)
                    elif word(b, q + 16) == 0x41F0 + (ptr << 9) + ptr:
                        d.update(kind="flag-bytes", relativeTo="offset-operand")
            elif info2 := nested(b, q, r):
                d.update(kind="extended", subcommands=info2)
            elif word(b, q + 4) == 0x5300 + r:
                d["kind"] = "delay"
        for p in range(q, end, 2):
            z = lea(b, p)
            if z and p + 16 <= end:
                dest, base = z
                if (
                    word(b, p + 6) & 0xF1F8 == 0xD040
                    and word(b, p + 8) == word(b, p + 6)
                    and word(b, p + 14) & 0xF1FF == 0x2070 + dest
                ):
                    d.update(
                        kind="portrait-candidate",
                        argc=1,
                        assetTable=base,
                        lookup=p + 14,
                    )
                    break
            # Conditional: byte selected by a masked answer, cursor moves
            # past the alternatives, then the common record scan is called.
            if (
                word(b, p) & 0xFFF8 == 0x240
                and p + 18 <= end
                and word(b, p + 4) & 0xF1FF == 0x1030 + ptr
            ):
                count = word(b, p + 2) + 1
                scan = scanner(b, target(b, p + 12), loops)
                if (
                    2 <= count <= 16
                    and word(b, p + 8) == 0x41E8 + (ptr << 9) + ptr
                    and word(b, p + 10) == count
                    and scan
                ):
                    d.update(argc=count, kind="choice", scan=scan, select=p + 4)
                    break
        if (
            head == 0xC10 + ptr
            and word(b, q + 2) == code
            and q + 12 <= len(b)
            and word(b, q + 6) == 0x41E8 + (ptr << 9) + ptr
        ):
            d["kind"] = "line"
        elif head == 0xC10 + ptr and any(
            b[p] == 0xC and b[p + 1] == 16 + ptr and word(b, p + 2) == code
            for p in range(q, min(q + 48, end - 3), 2)
        ):
            d["kind"] = "page"
    info["returnPaths"] = sum(
        any(
            t <= before and t >= before - 6
            for p in range(r, min(r + 80, len(b) - 3), 2)
            if b[p] == 0x60 and (t := target(b, p)) >= 0
        )
        for r in targets
    )
    return info


def event_tags(b):
    # An interpreter prefix that fetches a word, stores it to a RAM slot
    # and writes an immediate command to a second slot.
    for m in re.finditer(rb"\x0c[\x10-\x16]\0.\x66.\x60\0..", b, re.S):
        p = m.start()
        if p % 2:
            continue
        t = target(b, p + 6)
        ptr = b[p + 1] & 7
        if not 0 <= t <= len(b) - 22:
            continue
        if (
            word(b, t) == 0x41E8 + (ptr << 9) + ptr
            and word(b, t + 2) == 1
            and word(b, t + 4) & 0xF1FF == 0x1010 + ptr
            and word(b, t + 6) & 0xFFF8 == 0xE148
            and word(b, t + 8) & 0xF1FF == 0x1028 + ptr
            and word(b, t + 10) == 1
            and word(b, t + 12) & 0xFFF8 == 0x31C0
            and word(b, t + 16) == 0x31FC
        ):
            yield (
                b[p + 3],
                dict(
                    kind="event",
                    handler=t,
                    argc=2,
                    eventSlot=word(b, t + 14),
                    command=word(b, t + 18),
                    queue=word(b, t + 20),
                    test=p,
                ),
            )


def indexed(b):
    loops = scans(b)
    options = [describe(b, info, loops) for info in tables(b)]
    events = dict(event_tags(b))
    for info in options:
        ops = info["operations"]
        for code, tag in events.items():
            if code in ops:
                ops[code]["prefix"] = tag
        ends = Counter(o["scan"]["terminator"] for o in ops.values() if "scan" in o)
        if len(ends) == 1:
            info["terminator"] = next(iter(ends))
    return options


def local_prefixes(b, spec, reader):
    """An earlier consumer can remove a tag before common dispatch.

    Match a loader for this particular subarray, its counted sentinel loop
    and a tag test followed by a one-octet pointer advance. Stop at the
    next independently addressed subarray.
    """
    roots = spec.get("rootEvidence", [])
    sites = {
        s["at"]: (
            r["start"],
            roots[i + 1]["start"] if i + 1 < len(roots) else spec["end"],
        )
        for i, r in enumerate(roots)
        for s in r["sites"]
        if s["kind"] == "alternative"
    }
    if not sites:
        return
    for m in re.finditer(
        rb"\x4e\xb9....[\x51\x53\x55\x57\x59\x5b\x5d\x5f][\x40-\x47]\x6d.", b, re.S
    ):
        pc = m.start()
        if pc & 1 or pc + 36 > len(b):
            continue
        site = target(b, pc)
        if site not in sites or not (ref := lea(b, site)):
            continue
        ptr, base = ref
        start, end = sites[site]
        count = b[pc + 7] & 7
        test = pc + 26
        if (
            base == start
            and word(b, pc + 10) == 0xC18 + ptr
            and word(b, pc + 12) == reader["terminator"]
            and target(b, pc + 14) == pc + 10
            and word(b, pc + 16) == 0x51C8 + count
            and word(b, pc + 18) == 0xFFF8
            and target(b, pc + 8) == pc + 20
            and word(b, pc + 20) == 0xC10 + ptr
            and word(b, pc + 22) == reader["terminator"]
            and word(b, test) == 0xC10 + ptr
            and word(b, test + 2) in reader["operations"]
            and b[test + 4] == 0x66
            and word(b, test + 6) in (0x5248 + ptr, 0x5288 + ptr)
            and test + 8 < target(b, test + 4) < len(b)
        ):
            yield dict(
                start=start,
                end=end,
                site=site,
                load=pc,
                handler=test,
                read=test + 6,
                code=word(b, test + 2),
                bypass=target(b, test + 4),
                kind="prefix-tag",
            )
