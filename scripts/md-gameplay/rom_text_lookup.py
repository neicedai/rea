"""Bounded selectors in 68000 event code. No symbol names or addresses."""

from collections import defaultdict
from rom_text_controls import target
from rom_text_links import absolute
from rom_text_font import word, lea, shift
from rom_text_prefix import number


def search(b, branch):
    """Recognize (CMP; BEQ hit; advance; DBRA count, CMP) after LEA."""
    if branch < 10 or branch + 10 > len(b) or b[branch] != 0x67:
        return
    hit = target(b, branch)
    back = hit - 4
    if back < branch + 4 or not 0 <= hit < len(b) or word(b, back) & 0xFFF8 != 0x51C8:
        return
    loop = back + 2 + int.from_bytes(b[back + 2 : hit], "big", signed=True)
    if loop < 0 or loop + 2 > branch:
        return
    test = word(b, loop)
    reg = (test >> 9) & 7
    ptr = test & 7
    if test & 0xF1B8 == 0xB010 and branch == loop + 2:
        offset = 0
    elif test & 0xF1B8 == 0xB028 and branch == loop + 4:
        offset = word(b, loop + 2)
    else:
        return
    width = 2 if test & 64 else 1
    count = word(b, loop - 2)
    if count & 0xFF80 != 0x7000 + ((word(b, back) & 7) << 9):
        return
    total = (count & 127) + 1
    op = word(b, branch + 2)
    if op & 0xF1FF == 0x5048 + ptr and branch + 4 == back:
        step = (op >> 9) & 7 or 8
    elif op == 0x41E8 + (ptr << 9) + ptr and branch + 6 == back:
        step = word(b, branch + 4)
    else:
        return
    if not 0 <= offset <= step - width or not 1 < total <= 128 or step >= 32768:
        return
    p = loop - 2
    key = None
    mask = 2 ** (8 * width) - 1
    if word(b, p - 4) == 0x0240 + reg and word(b, p - 2) == mask:
        p -= 4
    if word(b, p - 4) in (0x3038 + (reg << 9), 0x1038 + (reg << 9)):
        key = absolute(word(b, p - 2))
        p -= 4
    found = lea(b, p - 6)
    if not found or found[0] != ptr:
        return
    start = found[1]
    if start + total * step > len(b):
        return
    keys = [number(b, start + i * step + offset, width) for i in range(total)]
    if len(set(keys)) != total:
        return
    return dict(
        start=start,
        rows=total,
        step=step,
        load=p - 6,
        count=loop - 2,
        branch=branch,
        hit=hit,
        cursor=ptr,
        register=reg,
        keyField=offset,
        width=width,
        keyAddress=key,
        keys=keys,
    )


def field_at(b, at, reg):
    op = word(b, at)
    if op & 0xFFF8 != 0x1028 + (reg << 9):
        return
    return op & 7, word(b, at + 2)


def indexed(b, path, ptr, at):
    """A byte index is scaled into a ROM table. Determine the bound only
    if another counted consumer uses the same table and stride."""
    if not path or not (p := path[-1].get("returns")) or p + 20 > len(b):
        return
    if target(b, path[-1]["pc"]) != p or path[-1]["pc"] + 4 != at:
        return
    code = word(b, p)
    reg = (code >> 9) & 7
    if code & 0xF1FF != 0x7000 or word(b, p + 2) != 0x1038 + (reg << 9):
        return
    if word(b, p + 6) & 0xF1FF != 0xE148 + reg:
        return
    step = 1 << shift(word(b, p + 6))
    base = lea(b, p + 8)
    if (
        not base
        or base[0] != ptr
        or word(b, p + 14) != 0x41F0 + (ptr << 9) + ptr
        or word(b, p + 16) != reg << 12
        or word(b, p + 18) != 0x4E75
    ):
        return
    return dict(
        start=base[1],
        step=step,
        load=p + 8,
        cursor=ptr,
        keyAddress=absolute(word(b, p + 4)),
        keyField=None,
        width=1,
        read=p + 2,
    )


def selector(b, tail, path, reg):
    if not tail:
        return
    last = tail[-1]
    plus = 0
    if word(b, last) & 0xF1FF == 0x5000 + reg and len(tail) >= 2:
        plus = (word(b, last) >> 9) & 7 or 8
        last = tail[-2]
    field = field_at(b, last, reg)
    if not field:
        return
    ptr, offset = field
    arg = dict(load=last, field=offset, add=plus)
    if len(tail) > 1 and word(b, last - 4) == 0x41F8 + (ptr << 9) and last - 4 in tail:
        return dict(
            arg,
            kind="object-field",
            objectBase=absolute(word(b, last - 2)),
            lea=last - 4,
        )
    s = indexed(b, path, ptr, last)
    if s and offset < s["step"]:
        return dict(arg, kind="indexed-byte", table=s)
    if not path or "to" not in path[-1]:
        return
    q = search(b, path[-1]["pc"])
    if not q or q["cursor"] != ptr or q["hit"] != tail[0] or offset >= q["step"]:
        return
    if last != tail[0] and not (
        last == tail[0] + 2 and word(b, tail[0]) == 0x2F08 + ptr
    ):
        return
    return dict(arg, kind="searched-byte", table=q)


def selector_tables(b, bodies):
    """Record only observed bounds. No tail scan for plausible text IDs."""
    counts = defaultdict(dict)
    for body in bodies.values():
        for call in body.get("displayCalls", []):
            t = call.get("input", {}).get("table")
            if t and "rows" in t:
                counts[t["start"], t["step"]][t["rows"]] = t["count"]
    return {key: next(iter(v.items())) for key, v in counts.items() if len(v) == 1}


def choices(b, arg, grid, env):
    if arg["kind"] == "object-field":
        obj = env["slots"].get((grid, arg["objectBase"], arg["field"]))
        if obj:
            yield dict(
                kind=arg["kind"],
                source=obj["source"],
                object=obj["id"],
                value=(obj["value"] + arg["add"]) & 255,
                add=arg["add"],
            )
        return
    t = arg["table"]
    bounded = env["counts"].get((t["start"], t["step"]))
    if not bounded:
        return
    count, proof = bounded
    if t["start"] + t["step"] * count > len(b):
        return
    addr = t["keyAddress"]
    for i in range(count):
        trial = t["keys"][i] if "keys" in t else i
        key = env["byGrid"][grid]["area"]
        at = t["start"] + i * t["step"] + arg["field"]
        if addr == env["areaAddress"] and key & ((1 << (t["width"] * 8)) - 1) != trial:
            continue
        yield dict(
            kind=arg["kind"],
            source=at,
            table=t["start"],
            bound=proof,
            key=trial,
            keyField=t["keyField"],
            keyAddress=addr,
            width=t["width"],
            register=t.get("register"),
            row=i,
            value=(b[at] + arg["add"]) & 255,
            add=arg["add"],
        )


def branch_area(b, path, pc, field, area):
    """Find an adjacent transfer argument on this path or an indexed
    source whose equality arm returned the matching record."""
    floor = path[-1]["to"] if path and "to" in path[-1] else 0
    if path and floor and floor < pc and pc - floor < 128:
        table = search(b, path[-1]["pc"])
        if (
            table
            and table["keyAddress"] == field
            and table["width"] == 2
            and area in table["keys"]
            and word(b, floor) == 0x31E8 + table["cursor"]
            and absolute(word(b, floor + 4)) == field
        ):
            n = word(b, floor + 2)
            if n + 2 <= table["step"]:
                at = table["start"] + table["keys"].index(area) * table["step"] + n
                return dict(
                    area=word(b, at),
                    load=floor,
                    source=at,
                    table=table["start"],
                    key=area,
                )
    p = pc
    boundary = max(0, pc - 96, floor, (path[-1]["pc"] + 2 if path else 0))
    while p - 6 >= boundary:
        if word(b, p - 6) == 0x31FC and absolute(word(b, p - 2)) == field:
            return dict(area=word(b, p - 4), load=p - 6, source=p - 4)
        if word(b, p - 6) in (0x31FC, 0x08B8, 0x08F8):
            p -= 6
        else:
            break
