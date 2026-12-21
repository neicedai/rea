"""Literal 68000 strings. Keep separate from dialogue and script evidence.

Prefer a display consumer or an indexed directory. C strings in a startup
copy can have a RAM reference and a distinct file address.
"""

from collections import defaultdict
import re

from rom_text_font import word
from rom_text_prefix import number, MAX_FRAMES
from rom_text_controls import target


def copies(b):
    """LEA source, destination; load byte count; round up; copy words."""
    for m in re.finditer(
        rb"[\x41\x43\x45\x47\x49\x4b\x4d]\xf9\0..."
        rb"[\x41\x43\x45\x47\x49\x4b\x4d]\xf9\0\xff.."
        rb"[\x20\x22\x24\x26\x28\x2a\x2c\x2e]\x3c\0...[\x52][\x80-\x87]",
        b,
        re.S,
    ):
        p = m.start()
        if p & 1 or p + 34 > len(b):
            continue
        source = number(b, p + 2, 4)
        dest = number(b, p + 8, 4)
        size = number(b, p + 14, 4)
        s = b[p] >> 1 & 7
        d = b[p + 6] >> 1 & 7
        count = b[p + 12] >> 1 & 7
        if (
            s == d
            or not 0 < size <= 65536
            or source + size > len(b)
            or dest + size > 1 << 24
            or word(b, p + 18) != 0x5280 + count
            or word(b, p + 20) != 0xE288 + count
            or word(b, p + 22) != 0x6700
            or target(b, p + 22) != p + 34
            or word(b, p + 26) != 0x5340 + count
            or word(b, p + 28) != 0x30D8 + (d << 9) + s
            or word(b, p + 30) != 0x51C8 + count
            or word(b, p + 32) != 0xFFFC
        ):
            continue
        yield dict(pc=p, start=source, ram=dest, size=size, loop=p + 28)


def text_end(b, x, limit):
    if not 0 <= x < limit or not 32 <= b[x] < 127:
        return
    end = b.find(0, x, min(x + 1024, limit))
    if end - x < 3:
        return
    val = b[x:end]
    if (
        all(32 <= v < 127 or v in (9, 10, 13) for v in val)
        and len(set(val)) >= 3
        and re.search(rb"[a-zA-Z]{3}", val)
    ):
        return end + 1


def references(b, issues):
    mirrors = []
    for item in copies(b):
        if len(mirrors) >= 64:
            issues.append("startup-copy-budget")
            break
        mirrors.append(item)
    direct = defaultdict(list)
    slots = {}
    ends = {}
    checked = {}
    work = 0
    for m in re.finditer(rb"(?=\x00[\x00-\x3f\xff]..)", b, re.S):
        p = m.start()
        if p & 1 or p < 2:
            continue
        raw = number(b, p, 4)
        x = raw
        limit = len(b)
        source = {}
        ins = word(b, p - 2)
        op = ins & 0xF1FF
        push = ins in (0x4879, 0x2F3C)
        load = op in (0x41F9, 0x207C)
        if raw >= 0xFF0000 and (push or load):
            items = [q for q in mirrors if 0 <= raw - q["ram"] < q["size"]]
            if len(items) != 1:
                continue
            t = items[0]
            x = t["start"] + raw - t["ram"]
            limit = t["start"] + t["size"]
            source = dict(copy=t, ram=raw)
        if not 0 < x < limit or not 32 <= b[x] < 127:
            continue
        work += 1
        if work > MAX_FRAMES or len(checked) >= MAX_FRAMES:
            issues.append("ascii-reference-budget")
            break
        if (x, limit) not in checked:
            checked[x, limit] = text_end(b, x, limit)
        end = checked[x, limit]
        if not end:
            continue
        ends[x] = end
        if push or load:
            r = dict(site=p - 2, operand=p, kind="push" if push else "load", **source)
            reg = (ins >> 9) & 7
            if load and word(b, p + 4) == 0x4A18 + reg and word(b, p + 6) == 0x66FC:
                r.update(zeroTest=p + 4)
            if push:
                q = p + 4
                sub = target(b, q) if word(b, q) in (0x4EB9, 0x4EF9, 0x4EB8) else -1
                if word(b, q) == 0x4EBA and q + 4 <= len(b):
                    sub = q + 2 + int.from_bytes(b[q + 2 : q + 4], "big", signed=True)
                if 0 <= sub < len(b) and not sub & 1:
                    r.update(consumer=sub)
            direct[x].append(r)
        elif not source and b[x - 1] == 0:
            slots[p] = x
    for pc in slots:
        if pc - 4 in slots:
            continue
        run = []
        while pc + len(run) * 4 in slots:
            run.append(slots[pc + len(run) * 4])
        if (
            len(set(run)) < 3
            or sum(a != z and ends[a] == z for a, z in zip(run, run[1:])) < 2
        ):
            continue
        for i, x in enumerate(run):
            direct[x].append(
                dict(kind="directory", table=pc, index=i, operand=pc + i * 4)
            )
    # Multiple sites or words are evidence for literal C strings. This
    # says nothing about player visibility, script order or victory.
    for x in sorted(direct):
        items = direct[x]
        if (
            any("consumer" in q or "table" in q or "zeroTest" in q for q in items)
            or any(q["kind"] == "push" for q in items)
            and len(b[x : ends[x] - 1].strip()) >= 5
        ):
            yield x, ends[x], items


def add(out):
    b = out["_bytes"]
    candidates = []
    occupied = sorted((p["start"], p["end"]) for p in out["pools"])
    i = 0
    for p, e, sites in references(b, out["issues"]):
        while i < len(occupied) and occupied[i][1] <= p:
            i += 1
        if i < len(occupied) and occupied[i][0] < e:
            continue
        # A reference into a literal's suffix remains an addressable use.
        if candidates and p < candidates[-1][1]:
            candidates[-1][2].extend(dict(item, entry=p) for item in sites)
            continue
        candidates.append((p, e, sites))
    if len(candidates) < 2:
        return
    start = candidates[0][0]
    pool = f"pool{start:06X}"
    out["pools"].append(
        dict(
            id=pool,
            kind="referenced-ascii",
            prefix=0,
            start=start,
            end=candidates[-1][1],
            storage="non-contiguous",
            terminator=0,
            examined=len(candidates),
            decoded=len(candidates),
        )
    )
    for i, (p, e, sites) in enumerate(candidates):
        out["records"].append(
            dict(
                id=f"t{p:06X}",
                pool=pool,
                index=i,
                start=p,
                payload=p,
                end=e,
                rawHex=b[p:e].hex(),
                decodedHex=b[p : e - 1].hex(),
                role="literal",
                text=b[p : e - 1].decode("ascii"),
                tokens=[],
                references=sites,
            )
        )
