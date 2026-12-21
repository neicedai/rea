"""Find text pools using paired data pointers, conditional loads and byte framing.

A pool boundary is accepted only when pointers, glyph membership and a
recurring delimiter agree. Do not use an unaligned byte-frequency spike as
proof of a string. Alternative languages are context, not a translation.
"""

from collections import Counter, defaultdict
import re
from rom_text_font import word
from rom_text_prefix import number, MAX_FRAMES, MAX_PLAIN

MAX_PAIRS = 1 << 16
MAX_RECORD = 1 << 16


def references(b):
    """ROM pointer pairs from native immediates or neighboring data slots."""
    ptr = rb"\0[\0-\x3f].."
    for m in re.finditer(rb"(?=" + ptr + ptr + rb")", b, re.S):
        p = m.start()
        if p & 1:
            continue
        x = number(b, p, 4)
        y = number(b, p + 4, 4)
        if 0 < x < y < len(b):
            yield p, x, y, "pair"
    for m in re.finditer(rb"[\x41\x43\x45\x47\x49\x4b\x4d]\xf9" + ptr, b, re.S):
        p = m.start()
        if p & 1:
            continue
        for q in range(p + 6, min(len(b) - 5, p + 48), 2):
            if word(b, q) == 0x4E75:
                break
            if b[q : q + 2] == b[p : p + 2] and 0x62 <= b[q - 2] <= 0x6F:
                x = number(b, p + 2, 4)
                y = number(b, q + 2, 4)
                if 0 < x < y < len(b):
                    yield p, x, y, "alternative"
    const = rb"[\x20\x22\x24\x26\x28\x2a\x2c\x2e]\x3c" + ptr
    for m in re.finditer(rb"(?=" + const + const + rb")", b, re.S):
        p = m.start()
        if not p & 1:
            x = number(b, p + 2, 4)
            y = number(b, p + 8, 4)
            if 0 < x < y < len(b):
                yield p, x, y, "immediate"


def compatible(b, x, y, f):
    """Require a downstream alphabet, with a different byte distribution."""
    size = 128
    if x + size >= len(b) or y + size >= len(b):
        return False
    lead = f.first >> 8
    high = (f.first + f.count - 1) >> 8
    n = sum(lead <= v <= high for v in b[x : x + size])
    alt = b[y : y + size]
    if n < 32 or sum(lead <= v <= high for v in alt) * 2 >= n:
        return False
    valid = 0
    bad = 0
    i = x
    while i < x + size - 1:
        if lead <= b[i] <= high:
            c = f.code(b[i], b[i + 1])
            if f.contains(c):
                valid += 1
                i += 2
                continue
            bad += 1
        i += 1
    return valid >= 24 and valid >= bad * 4 and len(set(alt)) >= 8


def families(b, fonts, issues):
    refs = defaultdict(list)
    for p, x, y, kind in references(b):
        if kind == "pair" and (not b[x - 1] and not b[y - 1]):
            continue
        if len(refs) >= MAX_PAIRS:
            issues.append("pair-budget")
            break
        if len(refs[x, y]) < 256:
            refs[x, y].append((p, kind))
    for f in fonts:
        # Keep alternative size renderers separate from token ownership.
        good = []
        for (x, y), sites in refs.items():
            if len(sites) == 1 and sites[0][1] == "pair" and b[x - 1] != b[y - 1]:
                continue
            if compatible(b, x, y, f):
                good.append((x, y, sites))
        if len(good) < 3:
            continue
        good.sort()
        # A family points into two ordered, non-overlapping text runs.
        # Require multiple, independent alternatives, not isolated constants.
        while good:
            a, e, _ = good[0]
            group = [r for r in good if r[0] < e <= r[1]]
            if len(group) < 3:
                good.pop(0)
                continue
            good = [r for r in good if r[0] >= e]
            boundaries = Counter(b[x - 1] for x, y, _ in group[1:])
            marks = [
                m
                for m, n in boundaries.most_common()
                if n >= 3 and n * 20 >= len(group) and b.count(bytes([m]), a, e) >= 8
            ]
            if not marks or b[e - 1] not in marks or e - a > MAX_PLAIN:
                continue
            if len(marks) > 4:
                continue
            lead = f.first >> 8
            high = (f.first + f.count - 1) >> 8
            if any(lead <= m <= high for m in marks):
                continue
            if sum(lead <= v <= high for v in b[a:e]) < (e - a) // 5:
                continue
            yield f, a, e, sorted(marks), group


def segments(b, start, end, marks):
    reg = b"[" + re.escape(bytes(marks)) + b"]"
    p = start
    for m in re.compile(reg).finditer(b, start, end):
        yield p, m.end()
        p = m.end()


def score(info):
    return len({d["kind"] for d in info["operations"].values()})


def pools(b, fonts, controls, issues):
    used = set()
    total = 0
    for font, start, end, marks, pairs in families(b, fonts, issues):
        if any(a < end and z > start for a, z in used):
            continue
        lead = font.first >> 8
        link = [
            c
            for c in controls
            if c.get("terminator") in marks and c.get("lead", lead) == lead
        ]
        bound = [c for c in link if c.get("lead") == lead]
        if bound:
            link = bound
        reader = max(link, key=score) if link else None
        # A counted record skip is stronger than an alternative display
        # delimiter. Use a single delimiter only if it explains all roots.
        if reader:
            m = reader["terminator"]
            if b[end - 1] == m and sum(
                b[x - 1] == m for x, y, s in pairs[1:]
            ) * 10 >= 9 * (len(pairs) - 1):
                marks = [m]
            elif bound and all(
                word(b, op["handler"]) in (0x4238, 0x4EB9)
                and 0x4E75
                in (word(b, q) for q in range(op["handler"], op["handler"] + 20, 2))
                for v in marks
                if v != m
                for op in [reader["operations"].get(v, {"handler": -1})]
            ):
                reader["alternateTerminators"] = [v for v in marks if v != m]
            else:
                reader = None
        data = []
        for p, q in segments(b, start, end, marks):
            if q - p > MAX_RECORD or total + len(data) >= MAX_FRAMES:
                issues.append("sentinel-output-budget")
                break
            data.append((p, q, b[p:q], None))
        if len(data) < 8 or data[-1][1] != end:
            continue
        use = [(x, y, s) for x, y, s in pairs if x == start or b[x - 1] in marks]
        used.add((start, end))
        total += len(data)
        yield (
            dict(
                kind="sentinel",
                start=start,
                end=end,
                terminators=marks,
                rootEvidence=[
                    dict(
                        start=x,
                        alternate=y,
                        sites=[dict(at=p, kind=k) for p, k in sites],
                    )
                    for x, y, sites in use
                ],
                decoded=len(data),
                examined=len(data),
            ),
            data,
            font,
            reader,
        )


def fit(cells, fonts):
    """Pick a glyph reader from aligned codes, not unordered high bytes."""
    best = None
    for f in fonts:
        matches = 0
        examined = 0
        distinct = set()
        for _, _, data, _ in cells[:512]:
            p = 0
            while p < len(data) - 1:
                examined += 1
                if p + 1 < len(data) - 1 and f.contains(word(data, p)):
                    value = f.code(data[p], data[p + 1])
                    if f.contains(value):
                        distinct.add(value)
                        matches += 1
                        p += 2
                        continue
                p += 1
        if len(distinct) >= 8 and matches * 2 >= examined:
            quality = (matches, len(distinct), f.count)
            if not best or quality > best[0]:
                best = quality, f
    return best and best[1]


def labels(b, fonts, issues):
    """Detect length-prefixed label arrays selected via an indirect pointer.

    A one-octet tag, if present, must be constant across the entire array;
    every remaining octet has to form a valid glyph with its neighbor.
    """
    checked = set()
    spent = 0
    for hit in re.finditer(
        rb"[\x20\x22\x24\x26\x28\x2a\x2c]\x79\0[\0-\x3f]..", b, re.S
    ):
        pc = hit.start()
        if pc & 1:
            continue
        pointer = number(b, pc + 2, 4)
        addr = number(b, pointer, 4)
        if not 0 <= addr < len(b) or addr in checked:
            continue
        checked.add(addr)
        limit = number(b, pointer + 4, 4)
        if not addr < limit <= len(b):
            limit = len(b)
        for f in fonts:
            for tag in (0, 1):
                header = b[addr + 1 : addr + 1 + tag]
                rows = []
                p = addr
                while p < limit and len(rows) < MAX_FRAMES:
                    n = b[p]
                    end = p + 1 + n
                    if not (
                        n >= 2 + tag
                        and (n - tag) % 2 == 0
                        and end <= limit
                        and b[p + 1 : p + 1 + tag] == header
                    ):
                        break
                    spent += n
                    if spent > MAX_PLAIN:
                        issues.append("label-validation-budget")
                        return
                    if not all(
                        f.contains(word(b, j)) and f.contains(f.code(b[j], b[j + 1]))
                        for j in range(p + 1 + tag, end, 2)
                    ):
                        break
                    rows.append((p, end, b[p + 1 + tag : end], None))
                    p = end
                if len(rows) >= 4 and len({data for _, _, data, _ in rows}) >= 4:
                    yield (
                        dict(
                            kind="length-labels",
                            start=addr,
                            end=p,
                            table=pointer,
                            reader=pc,
                            prefix=1 + tag,
                            tag=header.hex(),
                            boundary="next-pointer"
                            if p == limit
                            else "first-non-member",
                            examined=len(rows),
                            decoded=len(rows),
                        ),
                        rows,
                        f,
                        None,
                    )
                    break
            else:
                continue
            break
