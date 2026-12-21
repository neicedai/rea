"""Static Nintendo text readers. Only accept unambiguous CPU/file mappings.

No emulator. A byte-pair table must come from the pair expander *and*
explain a directory of terminated strings. On 65816 require calls to a
shared zero-test / character-output loop, not just printable runs.
"""

from collections import Counter
import re

from rom_text_prefix import MAX_PLAIN, MAX_FRAMES, number


def little(b, p):
    return number(b, p, 2, "little")


def mapper(b):
    if len(b) < 16 or b[:4] != b"NES\x1a":
        return
    kind = (b[6] >> 4) | (b[7] & 240)
    if b[7] & 12 == 8:
        kind |= (b[8] & 15) << 8
        if b[9] & 15:
            return
    n = b[4]
    off = 16 + 512 * ((b[6] >> 2) & 1)
    if kind != 0 or n not in (1, 2) or len(b) < off + 16384 * n:
        return
    size = 16384 * n

    def offset(a):
        if 32768 <= a < 65536:
            return off + (a - 32768) % size
        return -1

    return off, off + size, offset


def pairs(blob, first, limit=MAX_PLAIN):
    """Interleaved acyclic byte pairs, older definitions only.

    Check expansion size before constructing strings. A forward reference
    or an overlong rule invalidates the proposed dictionary.
    """
    if not 1 <= first < 256 or len(blob) != 2 * (256 - first):
        return
    d = {}
    total = 0
    for i in range(0, len(blob), 2):
        a, z = blob[i : i + 2]
        code = first + i // 2
        if max(a, z) >= code:
            return
        left = d.get(a, bytes([a]))
        right = d.get(z, bytes([z]))
        total += len(left) + len(right)
        if total > limit or len(left) + len(right) > 65535:
            return
        d[code] = left + right
    return d


def expand(b, d, capacity):
    total = 0
    pieces = []
    for x in b:
        value = d.get(x, bytes([x]))
        total += len(value)
        if total > capacity:
            return
        pieces.append(value)
    return b"".join(pieces)


def dictionaries(b, mapping):
    lo, hi, offset = mapping
    # LDA #lo/hi, STA zp/zp+1. The same indirect pointer must be
    # read twice, decrementing the doubled pair index between reads.
    for m in re.compile(rb"\xa9.\x85.\xa9.\x85.", re.S).finditer(b, lo, hi):
        p = m.start()
        slot = b[p + 3]
        if b[p + 7] != slot + 1:
            continue
        at = offset(b[p + 1] + 256 * b[p + 5])
        if at < 0:
            continue
        window = b[p + 8 : min(p + 128, hi)]
        read = bytes([0xB1, slot])
        q = window.find(b"\x2a\xa8" + read)
        if (
            q < 0
            or read not in window[q + 4 : q + 20]
            or b"\x88" not in window[q + 4 : q + 16]
        ):
            continue
        cmp = window.rfind(b"\xc9", 0, q)
        if cmp < 0 or cmp + 2 >= q or window[cmp + 2] != 0xB0:
            continue
        first = window[cmp + 1]
        if first != 128 or at + 2 * (256 - first) > hi:
            continue
        d = pairs(b[at : at + 2 * (256 - first)], first)
        if (
            d
            and sum(all(32 <= z <= 126 for z in t) for t in d.values())
            >= len(d) * 3 // 4
        ):
            yield dict(reader=p, table=at, first=first, lookup=p + 8 + q + 2), d


def directory(b, p, hi, offset):
    """In-bank ascending pointers end at the start of the first record."""
    first = offset(little(b, p))
    if first <= p or (first - p) % 2 or not 6 <= first - p <= 512 or first >= hi:
        return
    roots = [offset(little(b, k)) for k in range(p, first, 2)]
    if any(a >= z or z >= hi or b[z - 1] for a, z in zip(roots, roots[1:])):
        return
    for s, q in zip(roots, roots[1:] + [hi]):
        e = b.find(0, s, q)
        if e < 0 or (q != hi and e + 1 != q):
            return
    return roots


def indexed(b, mapping):
    lo, hi, offset = mapping
    for m in re.compile(rb"([\xbd\xb9])..\x85.\1..\x85.", re.S).finditer(b, lo, hi):
        p = m.start()
        table = offset(little(b, p + 1))
        if (
            table < lo
            or little(b, p + 6) != little(b, p + 1) + 1
            or b[p + 9] != b[p + 4] + 1
        ):
            continue
        starts = directory(b, table, hi, offset)
        if not starts:
            continue
        header = 0
        source = b[p + 4]
        # Copy a fixed number of actor slots, then advance this same pointer.
        for r in range(p + 10, min(hi - 16, p + 64)):
            if (
                b[r : r + 2] == bytes((0xB1, source))
                and b[r + 5 : r + 7] == b"\xc8\xc0"
                and b[r + 8 : r + 10] == b"\x90\xf6"
                and b[r + 10 : r + 13] == b"\x18\x98\x65"
                and b[r + 13] == source
                and b[r + 14 : r + 16] == bytes((0x85, source))
            ):
                header = b[r + 7]
                break
        if header > 16:
            continue
        yield table, starts, header, p


def nes(b, issues):
    mapping = mapper(b)
    if not mapping:
        return
    lo, hi, offset = mapping
    remaining = MAX_PLAIN
    count = 0
    dirs = list(indexed(b, mapping))
    if not dirs:
        return
    tested = set()
    for book, lookup in dictionaries(b, mapping):
        for table, roots, header, at in dirs:
            key = table, book["table"], header
            if key in tested:
                continue
            if len(tested) >= MAX_FRAMES:
                issues.append("dictionary-lookup-budget")
                return
            tested.add(key)
            rows = []
            for p in roots:
                end = b.find(0, p, hi) + 1
                if end - p <= header:
                    break
                result = expand(b[p + header : end - 1], lookup, min(remaining, 65536))
                if result is None:
                    issues.append("dictionary-output-budget")
                    return
                remaining -= len(result)
                count += 1
                if count > MAX_FRAMES:
                    issues.append("dictionary-frame-budget")
                    return
                if any(z > 127 for z in result):
                    break
                rows.append((p, end, result))
            else:
                sample = b" ".join(r for _, _, r in rows)
                # Dictionary plaintext must contain word separators, words,
                # and at least one reference to an actual nonliteral pair.
                if (
                    sample.count(b" ") < len(rows)
                    or len(re.findall(rb"\b[A-Za-z]{3,}\b", sample)) < len(rows)
                    or not any(v >= book["first"] for v in b[roots[0] : rows[-1][1]])
                ):
                    continue
                yield (
                    dict(
                        kind="byte-pair",
                        start=roots[0],
                        end=rows[-1][1],
                        table=table,
                        prefix=header,
                        lookup=at,
                        dictionary=book,
                        terminator=0,
                        examined=len(rows),
                        decoded=len(rows),
                    ),
                    rows,
                )


def snes(b):
    off = 512 if len(b) % 32768 == 512 else 0
    if len(b) - off < 32768:
        return
    # LoROM only. An unknown data bank cannot be silently selected.
    if b[off + 0x7FD5] & 15 != 0:
        return
    stubs = {}
    mask = rb"\x8c\x16\x21\xb5\0\xf0.\x8d\x18\x21\x9c\x19\x21\xe8\x80.\x60"
    for m in re.compile(mask, re.S).finditer(b, off, off + 32768):
        pc = m.start()
        if pc + 7 + b[pc + 6] != pc + 16 or pc + 16 + b[pc + 15] - 256 != pc + 3:
            continue
        stubs[pc - off + 32768] = pc
    refs = {}
    for m in re.compile(rb"\xa2..\xa0..[\x20\x4c]..", re.S).finditer(
        b, off, off + 32768
    ):
        pc = m.start()
        target = little(b, pc + 7)
        if target not in stubs or little(b, pc + 1) < 32768:
            continue
        p = off + little(b, pc + 1) - 32768
        end = b.find(0, p, off + 32768)
        if p < end and all(32 <= c <= 126 for c in b[p:end]):
            refs.setdefault((p, end + 1), []).append(
                dict(
                    site=pc,
                    column=little(b, pc + 4),
                    reader=stubs[target],
                    assumption="low-bank-direct-page",
                )
            )
    if len(refs) >= 2:
        rows = [(p, e, b[p : e - 1]) for p, e in sorted(refs)]
        yield (
            dict(
                kind="terminated-ascii",
                start=rows[0][0],
                end=rows[-1][1],
                references=[refs[p, e] for p, e, _ in rows],
                terminator=0,
                examined=len(rows),
                decoded=len(rows),
                prefix=0,
                storage="non-contiguous",
            ),
            rows,
        )


def display(data):
    return "".join(
        chr(c) if 32 <= c < 127 else "\n" if c == 10 else f"⟦{c:02X}⟧" for c in data
    )


def separator(b, table, data):
    """Test every control against the header of *its* record."""
    if not table["prefix"]:
        return
    freq = Counter()
    reject = set()
    for start, _, raw in data:
        h = b[start : start + table["prefix"]]
        if not raw or raw[0] not in h:
            return
        for i, c in enumerate(raw):
            if c >= 32:
                continue
            if i + 1 == len(raw) or raw[i + 1] not in h:
                reject.add(c)
            else:
                freq[c] += 1
    valid = [c for c, n in freq.items() if c not in reject and n > 1]
    if len(valid) == 1:
        return valid[0]


def name_table(b, pool):
    """Name index assembled from an add-with-carry and a high-byte constant."""
    lo, hi, offset = mapper(b)
    zp = b[pool["lookup"] + 4]
    pattern = rb"\xa0\0\xb1(.)\xe6\1\xd0\x02\xe6.\x20..\xc9.\x90\x03\xa9.\x18\xaa\xa9.\x7d..\x85.\xa9.\x69\0\x85."
    for m in re.compile(pattern, re.S).finditer(b, lo, hi):
        p = m.start()
        if b[p + 3] != zp or b[p + 9] != zp + 1 or b[p + 33] != b[p + 27] + 1:
            continue
        adjust = offset(little(b, p + 11))
        n = b[p + 14]
        addr = offset(little(b, p + 24))
        base = offset(b[p + 22] + b[p + 29] * 256)
        if not (
            lo <= addr
            and 2 <= n <= 128
            and b[p + 18] == n - 1
            and addr + n == base
            and b[addr] == 0
            and lo <= adjust <= hi - 14
        ):
            continue
        a = b[adjust : adjust + 14]
        if not (
            a[:2] == b"\x38\xe9"
            and a[3] == 0xC9
            and a[5:8] == b"\x90\x06\xe9"
            and a[8] == a[4]
            and a[9:11] == b"\xa8\xb9"
            and a[13] == 0x60
        ):
            continue
        names = []
        for i in range(n):
            start = base + b[addr + i]
            end = b.find(0, start, hi)
            if (
                end <= start
                or end - start > 64
                or (i < n - 1 and end + 1 != base + b[addr + i + 1])
                or any(c > 127 for c in b[start:end])
            ):
                break
            names.append(
                dict(
                    index=i,
                    at=start,
                    end=end + 1,
                    text=display(b[start:end]),
                    rawHex=b[start : end + 1].hex(),
                )
            )
        else:
            return dict(
                reader=p,
                translate=adjust,
                table=addr,
                start=base,
                first=a[2],
                dynamicFrom=a[2] + a[4],
                dynamicBase=little(a, 11),
                fallback=n - 1,
                names=names,
            )


def lines(data, header, sep, names):
    parts = []
    pos = 0
    for part in data.split(bytes([sep])):
        if not part or part[0] not in header:
            return []
        key = part[0]
        row = dict(
            speakerCode=key,
            text=display(part[1:]),
            basis="header-slot",
            decodedStart=pos + 1,
            decodedEnd=pos + len(part),
        )
        if names and key >= names["first"]:
            if key >= names["dynamicFrom"]:
                row["dynamicSlot"] = names["dynamicBase"] + (key - names["dynamicFrom"])
            elif key - names["first"] < len(names["names"]):
                row["nameIndex"] = key - names["first"]
        parts.append(row)
        pos += len(part) + 1
    return parts


def chr_font(b):
    """CHRom mono plane candidates with blank space and distinct ASCII cells."""
    _, p, _ = mapper(b)
    end = min(len(b), p + 8192 * b[5])
    for start in range(p, end - 4095, 4096):
        cells = [b[start + 16 * c : start + 16 * (c + 1)] for c in range(32, 127)]
        if any(cells[0]) or len(set(cells)) < 86:
            continue
        if sum(c[:8] == c[8:] or not any(c[8:]) for c in cells) < 90:
            continue
        yield dict(
            start=start,
            stride=16,
            first=32,
            last=126,
            size=8,
            format="nes-2bpp",
            basis="monochrome-ascii-candidate",
        )


def actors(out):
    index = {}
    for pool in out["pools"]:
        if "names" not in pool:
            continue
        names = pool["names"]
        for name in names["names"]:
            key = f"n{name['at']:06X}"
            name["actor"] = key
            index[key] = dict(
                id=key,
                kind="indexed-name",
                name=name["text"],
                at=name["at"],
                index=name["index"],
                identity="inferred",
                evidence=names["reader"],
            )
    tables = {p["id"]: p.get("names") for p in out["pools"]}
    for row in out["records"]:
        names = tables[row["pool"]]
        for part in row.get("utterances", ()):
            if "nameIndex" in part:
                part["actor"] = names["names"][part["nameIndex"]]["actor"]
            if "dynamicSlot" in part:
                k = f"ram{part['dynamicSlot']:04X}"
                part["actor"] = k
                index[k] = dict(
                    id=k,
                    kind="dynamic-slot",
                    address=part["dynamicSlot"],
                    evidence=names["translate"],
                    identity="unresolved",
                )
    out["actors"].extend(index.values())


def add(b, platform, out):
    for table, data in nes(b, out["issues"]) if platform == "nes" else snes(b):
        table["id"] = f"pool{table['start']:06X}"
        prior = out["_seen"]
        if any(start in prior for start, _, _ in data):
            out["issues"].append(f"overlapping-directory:{table['start']:x}")
            continue
        out["pools"].append(table)
        sep = separator(b, table, data)
        names = None
        if sep is not None:
            table["separator"] = sep
            names = name_table(b, table)
            if names:
                table["names"] = names
        for i, (start, end, plain) in enumerate(data):
            prior.add(start)
            header = b[start : start + table["prefix"]]
            parts = lines(plain, header, sep, names) if sep is not None else []
            r = dict(
                id=f"t{start:06X}",
                pool=table["id"],
                index=i,
                start=start,
                end=end,
                payload=start + len(header),
                rawHex=b[start:end].hex(),
                decodedHex=plain.hex(),
                tokens=[],
                role="interface" if not parts else "dialogue-candidate",
                text=display(plain),
            )
            if parts:
                r.update(utterances=parts, actorSlots=list(header))
            out["records"].append(r)
    if out["records"] and platform == "nes":
        out["tileFonts"] = list(chr_font(b))
