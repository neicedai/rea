"""Roster copies, candidate speaker slots and portrait resources.

A mutable object slot, a member index, an asset ID and a person's name
have different lifetimes. Keep each source independently addressable.
"""

from collections import defaultdict
import re

from rom_text_controls import target
from rom_text_links import absolute, label_loaders
from rom_text_font import word, lea
from rom_text_prefix import number


def fixed_names(b, pools, party):
    """Find an indexed name copied to a fixed record, including the stride."""
    for pool, pc, load in label_loaders(b, pools):
        if pc < 10 or pc + 40 > len(b):
            continue
        pool.setdefault("consumers", []).append(dict(call=pc, load=load["pc"]))
        op = word(b, pc - 10)
        dest = word(b, pc - 6)
        if op & 0xF1FF != 0xC0FC or dest & 0xF1FF != 0x41F8:
            continue
        i = (op >> 9) & 7
        ptr = (dest >> 9) & 7
        if word(b, pc - 2) != 0xD0C0 + (ptr << 9) + i:
            continue
        base = absolute(word(b, pc - 4))
        stride = word(b, pc - 8)
        if not (
            base >= 0xFF0000
            and 2 <= stride
            and base + stride * pool["decoded"] <= 0x1000000
        ):
            continue
        if party and (
            base,
            stride,
            pc - 10 >= party.get("init", len(b)),
            pool["decoded"],
        ) != (party.get("table"), party.get("stride"), True, party.get("capacity")):
            continue
        if (
            word(b, pc + 20) != 0x51C8 + i
            or word(b, pc + 34) != 0x10D8 + (ptr << 9) + load["reg"]
            or word(b, pc + 36) & 0xFFF8 != 0x51C8
        ):
            continue
        yield dict(
            kind="indexed-length-copy",
            pool=pool["id"],
            call=pc,
            source=load["pc"],
            start=pool["start"],
            base=base,
            stride=stride,
            count=pool["decoded"],
            copy=pc + 34,
            partyMatch=bool(party and 0 < pc - party["init"] < 64),
        )


def sequential_names(b, pools):
    """Find a sentinel copy inside a DBRA over a destination record table."""
    loaders = {}
    for pool in pools:
        if pool.get("kind") != "sentinel":
            continue
        for pair in pool.get("rootEvidence", ()):
            for site in pair["sites"]:
                if site["kind"] == "alternative":
                    loaders[site["at"]] = (pool, pair)
    if not loaders:
        return
    for m in re.finditer(
        rb"\x4e\xb9....[\x41\x43\x45\x47\x49\x4b\x4d]\xf8.."
        rb"[\x30\x32\x34\x36\x38\x3a\x3c\x3e]\x3c..[\x70\x72\x74\x76\x78\x7a\x7c\x7e].",
        b,
        re.S,
    ):
        pc = m.start()
        entry = target(b, pc)
        if pc & 1 or pc + 42 > len(b) or entry not in loaders:
            continue
        pool, pair = loaders[entry]
        ptr = b[pc + 6] >> 1 & 7
        sr = b[pc + 10] >> 1 & 7
        counter = b[pc + 14] >> 1 & 7
        count = b[pc + 15] + 1
        stride = word(b, pc + 12)
        base = absolute(word(b, pc + 8))
        op = word(b, pc + 16)
        reg = (op >> 9) & 7
        read = word(b, pc + 18)
        data = (read >> 9) & 7
        if (
            not 2 <= count <= 128
            or not 2 <= stride
            or base < 0xFF0000
            or base + count * stride > 0x1000000
            or op & 0xF1FF != 0x2048 + ptr
            or read & 0xF1FF != 0x1018 + ((b[entry] >> 1) & 7)
            or word(b, pc + 20) != 0x0C00 + data
            or word(b, pc + 24) != 0x6704
            or word(b, pc + 26) != 0x10C0 + (reg << 9) + data
            or target(b, pc + 28) != pc + 18
            or word(b, pc + 30) != 0x10BC + (reg << 9)
            or word(b, pc + 34) != 0x41F0 + (ptr << 9) + ptr
            or word(b, pc + 36) != sr << 12
            or word(b, pc + 38) != 0x51C8 + counter
            or word(b, pc + 40) != 0xFFE8
        ):
            continue
        term = word(b, pc + 22)
        if term not in pool["terminators"]:
            continue
        yield dict(
            kind="sequential-sentinel-copy",
            pool=pool["id"],
            call=pc,
            source=entry,
            start=pair["start"],
            base=base,
            stride=stride,
            count=count,
            copy=pc + 26,
            terminator=term,
            replacement=word(b, pc + 32),
        )


def class_split(b, pc):
    # Conditional alternate name lookup controlled by testing a bit in
    # the actor argument. Preserve the bit, not an assumed alignment.
    for t in range(max(0, pc - 72), pc - 6, 2):
        if (
            word(b, t) & 0xFFF8 == 0x800
            and word(b, t + 2) == 7
            and b[t + 4] == 0x66
            and target(b, t + 4) == pc - 6
        ):
            return dict(test=t, bit=7, call=pc, alternate=pc - 6)


def roster(out, world):
    b = out["_bytes"]
    entries = []
    actors = {}
    by_start = {r["start"]: i for i, r in enumerate(out["records"])}
    party = world.get("party")
    for producer in (
        fixed_names(b, out["pools"], party),
        sequential_names(b, out["pools"]),
    ):
        for match in producer:
            i = by_start.get(match["start"])
            if i is None:
                continue
            names = out["records"][i : i + match["count"]]
            if len(names) != match["count"] or not all(
                r["pool"] == match["pool"]
                and r["end"] - r["payload"] <= match["stride"]
                and (
                    "terminator" not in match or b[r["end"] - 1] == match["terminator"]
                )
                and any(t["kind"] == "glyphs" for t in r["tokens"])
                for r in names
            ):
                continue
            if len({r["rawHex"] for r in names}) < len(names) // 2:
                continue
            match["members"] = []
            for n, r in enumerate(names):
                key = f"m{match['base']:06X}/{n}"
                if key in actors and actors[key]["record"] != r["id"]:
                    key += f"@{match['source']:06X}"
                actors[key] = dict(
                    id=key,
                    kind="member" if match.get("partyMatch") else "name-candidate",
                    index=n,
                    name=r["text"],
                    record=r["id"],
                    address=match["base"] + n * match["stride"],
                    evidence=match["call"],
                    identity="inferred",
                )
                match["members"].append(key)
                r["names"] = key
            entries.append(match)
    for pool in out["pools"]:
        for consumer in pool.get("consumers", ()):
            proof = class_split(b, consumer["call"])
            if proof:
                pool["alternateActorNames"] = proof
                for r in out["records"]:
                    if r["pool"] != pool["id"]:
                        continue
                    key = f"alt{pool['start']:06X}/{r['index']}"
                    actors[key] = dict(
                        id=key,
                        kind="alternate-name",
                        name=r["text"],
                        record=r["id"],
                        index=r["index"],
                        evidence=consumer["call"],
                        identity="inferred",
                    )
                    r["names"] = key
    out["rosters"] = entries
    out["actors"] = list(actors.values())


def alternate_portraits(b, op):
    """Check the portrait class gate and the alternate graphics fetch."""
    handler = op["handler"]
    p = target(b, handler)
    if not (
        word(b, handler) == 0x4EB9
        and 0 <= p <= len(b) - 24
        and word(b, p) == 0x13FC
        and word(b, p + 8) & 0xF1FF == 0x7000
    ):
        return
    slot = number(b, p + 4, 4)
    reg = b[p + 8] >> 1 & 7
    limit = word(b, p + 14)
    if (
        word(b, p + 10) & 0xFFF8 != 0x1018 + (reg << 9)
        or word(b, p + 12) != 0xC00 + reg
        or word(b, p + 16) != 0x6406
        or word(b, p + 18) != 0x13C0 + reg
        or number(b, p + 20, 4) != slot
        or not 1 < limit < 256
    ):
        return
    item = dict(entry=p, slot=slot, limit=limit, compare=p + 12, exceptions={})
    if (
        word(b, p + 24) == 0xC00 + reg
        and word(b, p + 28) == 0x6608
        and word(b, p + 30) == 0x13FC
        and number(b, p + 34, 4) == slot
    ):
        item["exceptions"][word(b, p + 26)] = word(b, p + 32)
    q = op["lookup"] + 4
    if (
        word(b, q) == 0xC39
        and number(b, q + 4, 4) == slot
        and q + 28 <= len(b)
        and b[q + 8] == 0x64
    ):
        for t in range(q + 10, min(len(b) - 10, target(b, q + 8)), 2):
            got = lea(b, t)
            if got and word(b, t + 6) & 0xF1FF == 0x2070 + got[0]:
                item.update(table=got[1], fetch=t + 6, capacity=word(b, q + 2))
                break
    return item


def portraits(out):
    b = out["_bytes"]
    candidates = {}
    used = {}
    for reader in out["readers"]:
        for op in reader.get("operations", {}).values():
            if op["kind"] != "portrait-candidate":
                continue
            if group := alternate_portraits(b, op):
                op["alternate"] = group
            used[op["handler"]] = op
    seen = defaultdict(list)
    for r in out["records"]:
        for t in r["tokens"]:
            if (op := used.get(t.get("handler"))) and "portrait" in t:
                seen[op["assetTable"], t["portrait"]].append((t, op))
    for (table, idx), occurrences in sorted(seen.items()):
        p = table + idx * 4
        ptr = number(b, p, 4)
        if not idx and ptr == 0:
            for token, _ in occurrences:
                token["clearCandidate"] = True
            continue
        key = f"p{table:06X}/{idx}"
        obj = dict(
            id=key,
            kind="portrait",
            index=idx,
            identity="unresolved",
            table=table,
            at=p,
            resource=ptr if 0 < ptr < len(b) else None,
            handlers=sorted({op["handler"] for _, op in occurrences}),
            uses=len(occurrences),
        )
        for token, op in occurrences:
            token["actor"] = key
            tag = op.get("alternate")
            if not tag:
                continue
            n = tag["exceptions"].get(idx, idx if idx < tag["limit"] else None)
            if n is None:
                continue
            if "table" in tag and 0 <= n < tag["capacity"]:
                alt = number(b, tag["table"] + 4 * n, 4)
                if 0 < alt < len(b):
                    obj["alternateResource"] = alt
            # An explicit gate whose positive range matches the copied
            # name array is evidence for a hypothesis, never an identity.
            rosters = [
                m
                for m in out["rosters"]
                if m["kind"] == "sequential-sentinel-copy"
                and tag["limit"] == m["count"] + 1
            ]
            if (
                len(rosters) == 1
                and 1 <= n <= rosters[0]["count"]
                and ptr > 0
                and ptr < len(b)
            ):
                obj["nameCandidate"] = rosters[0]["members"][n - 1]
                obj["basis"] = dict(
                    kind="matching-index-domain",
                    compare=tag["compare"],
                    copy=rosters[0]["call"],
                    shift=-1,
                )
        candidates[key] = obj
    out["actors"].extend(candidates.values())


def slot_actor(out, binding, word_value):
    if word_value == binding["empty"]:
        return dict(unassigned=True)
    slot = word_value & binding["mask"]
    extra = dict(slot=slot, flags=word_value & ~binding["mask"])
    rosters = [r for r in out["rosters"] if r.get("partyMatch") and slot < r["count"]]
    if len(rosters) == 1:
        extra.update(
            nameCandidate=rosters[0]["members"][slot], basis="shared-index-range"
        )
    return extra


def indirect_entry(b, pc):
    if word(b, pc) == 0x4EFA and pc + 4 <= len(b):
        pc = pc + 2 + int.from_bytes(b[pc + 2 : pc + 4], "big", signed=True)
    return pc


def placeholders(out):
    """Resolve dynamic substitutions only at a proven display handler.

    An inline index into the current party is different from an index
    read from a runtime parameter list. Neither is a speaker assignment.
    """
    from rom_text_controls import calls

    b = out["_bytes"]
    names = {}
    for p in out["pools"]:
        for c in p.get("consumers", ()):
            names[c["call"]] = p
    if not names:
        return
    roster = next((m for m in out["rosters"] if m.get("partyMatch")), None)
    tags = {}
    for reader in out["readers"]:
        if reader["kind"] != "compare-chain":
            continue
        for op in reader["operations"].values():
            if op["kind"] not in ("control", "argument"):
                continue
            pc = op["handler"]
            end = op.get("resume", pc)
            seq = []
            for p, q in calls(b, pc, end):
                if word(b, p) == 0x4EB9:
                    seq.append((p, indirect_entry(b, q)))
                if b[p] == 0x60 and target(b, p) < p:
                    break
            if len(seq) != 1:
                continue
            call, fn = seq[0]
            # Ignore the body of the next handler after an early jump.
            if fn < 0 or fn >= len(b) or (word(b, pc) == 0x303C and b[pc + 4] == 0x60):
                continue
            prefix = target(b, pc)
            if prefix < 0:
                continue
            mode = None
            if op.get("operandRead") == pc:
                mode = "inline"
            elif (
                word(b, prefix) & 0xF1FF == 0x2078
                and word(b, prefix + 4) & 0xF1F8 == 0x3018
                and word(b, prefix + 6) & 0xFFF8 == 0x21C8
                and word(b, prefix + 8) == word(b, prefix + 2)
            ):
                mode = "parameter-word"
            elif (
                word(b, prefix) == 0x4EB9
                and word(b, prefix + 6) == 0x4240
                and word(b, prefix + 8) == 0x1039
            ):
                mode = "ram-byte"
            if not mode:
                continue
            found = [
                (p, v)
                for p, v in names.items()
                if fn <= p < fn + 48
                and not any(word(b, j) == 0x4E75 for j in range(fn, p, 2))
            ]
            if len(found) != 1:
                continue
            p, pool = found[0]
            role = "actor" if "alternateActorNames" in pool else "label"
            tag = dict(
                call=call, resolver=fn, load=p, pool=pool["id"], mode=mode, role=role
            )
            if mode == "ram-byte":
                tag["address"] = number(b, prefix + 10, 4) & 0xFFFFFF
            if mode == "parameter-word":
                tag["cursor"] = absolute(word(b, prefix + 2))
            if role == "actor" and roster:
                tag["memberPool"] = roster["pool"]
            op["substitution"] = tag
            tags[pc] = tag
    for r in out["records"]:
        for t in r["tokens"]:
            if tag := tags.get(t.get("handler")):
                t["substitution"] = dict(tag)
                if (
                    tag["mode"] == "inline"
                    and tag.get("memberPool")
                    and len(t.get("args", ())) == 1
                    and 0 <= t["args"][0] < len(roster["members"])
                ):
                    t["substitution"]["nameCandidate"] = roster["members"][t["args"][0]]
