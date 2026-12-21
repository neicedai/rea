"""Connect native display calls to counted text banks and loaded rooms.

The object projection already proves the loader, the sentinel walker and
the bank selection. Reuse the command CFG as it is lifted. Treat its edges
as conditional evidence, never linearize calls across sibling branches.
"""

from collections import Counter, defaultdict
import re
import rom_text_controls as controls
from rom_text_font import word
from rom_text_prefix import number
from rom_text_links import absolute
import rom_text_lookup as lookup


def counted(b, link):
    """The resolver returns a cursor after skipping N terminated entries."""
    start = link["resolver"]
    if controls.target(b, link["invoke"]) != start:
        return
    # Two independent uses: the value loaded in the object reader and
    # the countdown register in a verified skip loop at the resolver.
    read = word(b, link["read"])
    if (
        read & 0xF1F8 != 0x1028
        or (read & 7) + 8 != link["cursor"]
        or word(b, link["read"] + 2) != link["offset"]
    ):
        return
    cursor = link["reader"] - 8
    counter = (read >> 9) & 7
    for p in range(start, min(start + 96, len(b) - 17), 2):
        if word(b, p) == 0x4E75:
            break
        if (
            word(b, p) == 0x0240 + counter
            and word(b, p + 2) == 255
            and word(b, p + 4) == 0x670A
            and word(b, p + 6) == 0x0C18 + cursor
            and word(b, p + 8) < 256
            and word(b, p + 10) == 0x66FA
            and word(b, p + 12) == 0x5340 + counter
            and word(b, p + 14) == 0x66F6
            and word(b, p + 16) == 0x4E75
        ):
            return dict(
                entry=start,
                compare=p + 6,
                maskAt=p,
                mask=255,
                terminator=b[p + 9],
                counter=counter,
                cursor=cursor,
            )


def resume_slot(b, r):
    """A branch to MOVE.L An,(abs).W publishes the post-fetch address."""
    slots = []
    for code, op in r["operations"].items():
        p = op.get("target")
        if op["kind"] != "transfer" or p is None:
            continue
        if word(b, p) == 0x21C8 + r["cursor"] and word(b, p + 2) >= 0:
            if word(b, p + 4) == 0x4E75 or (
                word(b, p + 4) == 0x4238 and word(b, p + 8) == 0x4E75
            ):
                slots.append(dict(code=code, at=p, address=absolute(word(b, p + 2))))
    if len(slots) == 1:
        return slots[0]


def companion(b, r, seek, root):
    """An alternate renderer can share the alphabet and post-fetch slot
    while implementing a smaller control set. Check before reusing spans."""
    p = r["fetch"]
    if (
        r.get("render") != root.get("render")
        or not r.get("render")
        or r.get("lead") != root.get("lead")
        or r["cursor"] != seek["cursor"]
        or r["threshold"] != root["threshold"]
        or p < 26
    ):
        return

    def saved(q):
        return word(b, q) == 0x48E7 and word(b, q + 2) & (1 << (7 - r["cursor"]))

    j = p
    while j >= 2 and word(b, j - 2) & 0xF1FF == 0x7000:
        j -= 2
    if j == p or word(b, j - 4) != 0x4CDF:
        return
    k = j - 4
    while k >= 6 and word(b, k - 6) == 0x4EB9 and p - k < 64:
        k -= 6
    entry = k - 4
    if (
        entry < 0
        or not saved(entry)
        or int(f"{word(b, entry + 2):016b}"[::-1], 2) != word(b, j - 2)
    ):
        return
    old = resume_slot(b, root)
    if not old:
        return
    op = r["operations"].get(old["code"], {})
    handler = op.get("target")
    if (
        op.get("kind") != "transfer"
        or handler is None
        or r["operations"].get(seek["terminator"], {}).get("handler") != handler
    ):
        return
    saves = [
        at
        for at in range(handler, min(handler + 96, len(b) - 5), 2)
        if word(b, at) == 0x21C8 + r["cursor"]
        and absolute(word(b, at + 2)) == old["address"]
        and word(b, at + 4) == 0x4E75
    ]
    if len(saves) != 1:
        return
    compatible = [
        code
        for code, x in r["operations"].items()
        if x["kind"] == root["operations"][code]["kind"]
        and x.get("argc") == root["operations"][code].get("argc")
    ]
    return entry, dict(
        fetch=p,
        table=root["table"],
        alternateTable=r["table"],
        compatible=compatible,
        setup=entry,
        resume=dict(old, at=saves[0], basis="alternate-dispatch"),
    )


def wrappers(b, seek, readers):
    """Match direct reader calls preceded by a cursor-producing call.

    Require a linear setup, allowing a balanced MOVEM save/restore
    around a nested renderer setup. Expose the call-return assumptions.
    """
    roots = {}
    for r in readers:
        if r.get("terminator") != seek["terminator"] or r["cursor"] != seek["cursor"]:
            continue
        p = r["fetch"]
        if (
            p < 8
            or b[p - 8 : p - 6] != b"\x4e\xb9"
            or word(b, p - 2) != 0x7000 + (word(b, p) & 0xE00)
        ):
            continue
        roots[p - 8] = dict(
            fetch=p,
            table=r["table"],
            setup=controls.target(b, p - 8),
            resume=resume_slot(b, r),
        )
    if not roots:
        return
    for r in readers:
        if r.get("terminator") is not None:
            continue
        for root in readers:
            if root.get("terminator") != seek["terminator"]:
                continue
            extra = companion(b, r, seek, root)
            if extra:
                roots[extra[0]] = extra[1]
    ptr = seek["cursor"]
    key = b"\x4e\xb9" + seek["entry"].to_bytes(4, "big")
    for hit in re.finditer(re.escape(key), b):
        pc = hit.start()
        if pc & 1:
            continue
        pos = pc + len(key)
        saved = None
        assumed = []
        while pos < min(len(b) - 5, pc + 96):
            op = word(b, pos)
            if op == 0x4EB9:
                dst = controls.target(b, pos)
                if saved is None:
                    if dst in roots:
                        yield dict(
                            entry=pc,
                            bypass=pc + len(key),
                            call=pos,
                            reader=dst,
                            assumes=assumed,
                            **roots[dst],
                        )
                    break
                assumed.append(dict(pc=pos, returns=dst))
                pos += 6
            elif op == 0x48E7 and saved is None and word(b, pos + 2) & (1 << (7 - ptr)):
                saved = int(f"{word(b, pos + 2):016b}"[::-1], 2)
                pos += 4
            elif op == 0x4CDF and saved == word(b, pos + 2):
                saved = None
                pos += 4
            elif op & 0xF100 == 0x7000 or op == 0x4E71:
                pos += 2
            elif op & 0xF1FF in (0x303C, 0x103C):
                pos += 4
            elif op in (0x3F39, 0x08F8, 0x08B8, 0x11FC):
                pos += 6
            elif op in (0x13FC, 0x33FC):
                pos += 8
            else:
                break


def collect(b, dialogue):
    link = dialogue.get("link") or {}
    if not link or not dialogue.get("rooms") or not dialogue.get("blocks"):
        return
    seek = counted(b, link)
    if not seek:
        return
    matches = list(wrappers(b, seek, controls.indexed(b)))
    if matches:
        return dict(seek=seek, wrappers=matches)


def inline_restore(b, pc, tail, path, seek, wrappers):
    """A native caller may inline the cursor save, helper and restore."""
    cursor = seek["cursor"]
    prior = path[-1] if path else {}
    if "returns" not in prior or not tail or word(b, tail[0]) != 0x4CDF:
        return
    setup = prior["pc"]
    if setup + 6 != tail[0] or controls.target(b, setup) != prior["returns"]:
        return
    if any(
        word(b, t) & 0xF100 != 0x7000 and word(b, t) & 0xF1FF != 0x303C
        for t in tail[1:]
    ):
        return
    mask = word(b, tail[0] + 2)
    if mask < 0 or not mask & (1 << (8 + cursor)):
        return
    push = int(f"{mask:016b}"[::-1], 2)
    for i in range(setup - 4, max(-1, setup - 32), -2):
        if word(b, i) != 0x48E7 or word(b, i + 2) != push:
            continue
        j = i + 4
        while j < setup:
            op = word(b, j)
            if op & 0xF100 == 0x7000:
                j += 2
            elif op & 0xF1FF == 0x303C:
                j += 4
            elif op in (0x08F8, 0x08B8):
                j += 6
            else:
                break
        if j != setup or word(b, i - 4) != 0x2078 + (cursor << 9):
            continue
        slot = absolute(word(b, i - 2))
        matching = [
            r for r in wrappers if (r.get("resume") or {}).get("address") == slot
        ]
        if matching:
            return dict(
                load=i - 4,
                resume=slot,
                save=i,
                restore=tail[0],
                wrapper=matching[0]["entry"],
            )


def inspect(g, pc, tail, path, target, plan, body):
    """Attach operands only when the reaching definition is in this block."""
    if (
        not tail
        or target is None
        or g.rows[pc]["flow"]["kind"] not in ("call", "branch")
    ):
        return
    wrap = next(
        (r for r in plan["wrappers"] if target in (r["entry"], r["bypass"])), None
    )
    seek = plan["seek"]
    if not wrap:
        direct = [r for r in plan["wrappers"] if r["reader"] == target]
        if direct:
            origin = inline_restore(g.data, pc, tail, path, seek, direct)
            if origin:
                body.setdefault("displayCalls", []).append(
                    dict(pc=pc, target=target, requires=path, inline=True, **origin)
                )
            else:
                connect_inline(g.data, pc, tail, path, target, plan, body)
        elif target == seek["entry"]:
            internal = next((r for r in plan["wrappers"] if r["entry"] == pc), None)
            if internal:
                body.setdefault("cursorCalls", []).append(
                    dict(pc=pc, tail=tail, requires=path)
                )
        return
    arg = seek["counter"]
    item = dict(pc=pc, target=target, wrapper=wrap["entry"], requires=path)
    if target == wrap["entry"]:
        for at in reversed(tail):
            op = word(g.data, at)
            if op & 0xF100 == 0x7000 and (op >> 9) & 7 == arg:
                item.update(load=at, selector=op & 255)
                break
            if op in (0x103C + (arg << 9), 0x303C + (arg << 9), 0x203C + (arg << 9)):
                item.update(load=at, selector=g.data[g.after(at) - 1])
                break
            if not (
                op in (0x11FC, 0x13FC, 0x31FC, 0x33FC, 0x4238, 0x4254, 0x4278, 0x4E71)
                or op & 0xF100 == 0x7000
                and (op >> 9) & 7 != arg
            ):
                break
    else:
        r = wrap.get("resume")
        for at in reversed(tail):
            op = word(g.data, at)
            if (
                r
                and op == 0x2078 + (seek["cursor"] << 9)
                and absolute(word(g.data, at + 2)) == r["address"]
            ):
                item.update(load=at, resume=r["address"])
                break
            if op not in (0x11FC, 0x13FC, 0x4238, 0x4278, 0x4E71):
                break
    if "load" not in item and target == wrap["entry"]:
        if rule := lookup.selector(g.data, tail, path, arg):
            item.update(input=rule, load=rule["load"])
    if "load" not in item:
        item.update(unresolved="input-register", last=tail[-1])
    body.setdefault("displayCalls", []).append(item)


def connect_inline(b, pc, tail, path, target, plan, body):
    # Both the resolver and reader must be reachable from this same event.
    for location in body.get("cursorCalls", ()):
        w = next(
            (
                v
                for v in plan["wrappers"]
                if v["entry"] == location["pc"]
                and v["call"] == pc
                and v["reader"] == target
            ),
            None,
        )
        if not w:
            continue
        prefix = location["requires"] + [
            dict(pc=w["entry"], returns=plan["seek"]["entry"]),
            *w["assumes"],
        ]
        if prefix != path:
            continue
        counter = plan["seek"]["counter"]
        for at in reversed(location["tail"]):
            code = word(b, at)
            if code in (0x11FC, 0x13FC, 0x4238):
                continue
            if code & 0xFF00 == 0x7000 + (counter << 9):
                body.setdefault("displayCalls", []).append(
                    dict(
                        pc=pc,
                        target=target,
                        wrapper=w["entry"],
                        inline=True,
                        selector=code & 255,
                        load=at,
                        requires=path,
                    )
                )
            break


def room_tables(out, world, plan, index):
    """Use loader-proven slots, not a ROM-wide match of two pointer values."""
    b = out["_bytes"]
    d = world["dialogue"]
    tables = {r["table"]: r for r in plan["wrappers"]}
    pools = {
        p["id"]: p
        for p in out["pools"]
        if p["kind"] == "sentinel"
        and p.get("reader") in tables
        and p["terminators"] == [plan["seek"]["terminator"]]
    }
    bindings = defaultdict(set)
    for room in d["rooms"]:
        grid = world["grids"][room["grid"]]
        c = grid.get("loader", {}).get("continuation", {})
        if (
            c.get("position") != room["position"]
            or controls.target(b, room["call"]) != room["entry"]
        ):
            continue
        for s in room["stores"]:
            v = s["value"]
            r = index.at(v)
            if (
                s["width"] == 4
                and r
                and r["start"] == v
                and r["pool"] in pools
                and number(b, c["position"], 4) == v
            ):
                bindings[
                    c["entry"], c["register"], room["call"], room["entry"], s["address"]
                ].add(v)
    if len(bindings) != 1:
        return
    (entry, register, call, reader, address), seen = next(iter(bindings.items()))
    # Recheck the ordinal mapping against independently observed resolution
    # of object SELECT instructions, for every base used by the loader.
    checked = Counter()
    rejected = set()
    for block in d["blocks"]:
        for item in block["resources"]:
            base = item["value"]
            if item["address"] != address or base not in seen:
                continue
            first = index.at(base)
            r = index.by_key.get((first["pool"], first["index"] + block["index"]))
            if not r or r["start"] != block["start"]:
                rejected.add(base)
            else:
                checked[base] += 1
    bases = sorted(set(checked) - rejected)
    out["commandReader"] = dict(
        **plan,
        loader=dict(
            entry=entry, register=register, call=call, reader=reader, address=address
        ),
        comparisons=[dict(base=k, checked=checked[k]) for k in bases],
        rejected=sorted(rejected),
        banks=d.get("initial", []),
        scope="same-loaded-resource-on-prefix",
    )
    end = {x: y for x, y in zip(bases, bases[1:])}
    rooms = {}
    proven = {t["grid"] for t in d["rooms"]}
    for i, g in enumerate(world["grids"]):
        c = g.get("loader", {}).get("continuation", {})
        if c.get("entry") != entry or c.get("register") != register:
            continue
        base = number(b, c["position"], 4)
        if base not in bases:
            continue
        r = index.at(base)
        pool = pools[r["pool"]]
        rooms[i] = dict(
            grid=i,
            area=g["area"],
            source=c["position"],
            base=base,
            first=r["index"],
            pool=r["pool"],
            limit=min(end.get(base, pool["end"]), pool["end"]),
            reader=pool["reader"],
            basis="loader-store" if i in proven else "same-loader-and-pointer",
        )
    out["textRooms"] = list(rooms.values())
    return rooms


def setter(b, pc, address, tag):
    """LEA shared-slot,An; MOVE.L #marker,(An)+; MOVE.L Dn,(An)+; ..."""
    if pc < 0 or pc + 18 > len(b) or word(b, pc) & 0xF1FF != 0x41F9:
        return
    ptr = (word(b, pc) >> 9) & 7
    if (
        number(b, pc + 2, 4) & 0xFFFFFF != address - 4
        or word(b, pc + 6) != 0x20FC + (ptr << 9)
        or number(b, pc + 8, 4) != tag
        or word(b, pc + 16) != 0x4E75
    ):
        return
    one, two = word(b, pc + 12), word(b, pc + 14)
    if one & 0xFFF8 == two & 0xFFF8 == 0x20C0 + (ptr << 9) and one != two:
        return one & 7, two & 7


def replacement(b, prior, step, registers, available):
    if (
        not prior
        or "returns" not in prior
        or prior["pc"] + 6 != step["pc"]
        or controls.target(b, prior["pc"]) != prior["returns"]
        or controls.target(b, step["pc"]) != step["returns"]
    ):
        return
    p = prior["returns"]
    if (
        word(b, p) != 0x203C + (registers[0] << 9)
        or word(b, p + 6) != 0x203C + (registers[1] << 9)
        or word(b, p + 12) != 0x4E75
    ):
        return
    base = number(b, p + 2, 4)
    alternate = number(b, p + 8, 4)
    if (base, alternate) in available:
        return dict(
            kind="explicit-table",
            at=prior["pc"],
            load=p,
            write=step["pc"],
            store=step["returns"],
            base=base,
            alternate=alternate,
        )


def effective_table(b, profile, body, prefix, initial):
    """A later register setter overrides a map load, and vice versa."""
    resource = initial
    changes = []
    for i, step in enumerate(prefix):
        if "returns" not in step:
            continue
        dest = step["returns"]
        if dest in profile["loads"]:
            match = next(
                (
                    op
                    for op in body.get("placements", [])
                    if op["call"] == step["pc"]
                    and op["handler"] == dest
                    and op["requires"] == prefix[:i]
                ),
                None,
            )
            grid = None
            if match and match["command"] in profile["transfers"]:
                move = profile["transfers"][match["command"]]
                if (
                    move["target"] == body["target"]
                    and move["call"] == step["pc"]
                    and move["handler"] == dest
                ):
                    grid = profile["areas"].get(move["area"])
            proof = None
            if not grid and resource and profile["areaAddress"] is not None:
                proof = lookup.branch_area(
                    b, prefix[:i], step["pc"], profile["areaAddress"], resource["area"]
                )
                if proof:
                    grid = profile["areas"].get(proof["area"])
            if not grid and resource and i and profile["areaAddress"] is not None:
                # An isolated bit update followed by the loader can reload
                # the current area. Show the preservation assumption.
                site = step["pc"]
                prev = prefix[i - 1]
                verified = any(
                    word(b, t) == 0x3038
                    and absolute(word(b, t + 2)) == profile["areaAddress"]
                    and word(b, t + 4) == word(b, t + 6) == 0xD040
                    and word(b, t + 8) == 0x41F9
                    and number(b, t + 10, 4) == profile["directory"]
                    for t in range(dest, min(dest + 128, len(b) - 13), 2)
                )
                if (
                    "returns" in prev
                    and prev["pc"] + 12 == site
                    and word(b, prev["pc"]) == 0x4EB9
                    and word(b, site - 6) in (0x08F8, 0x08B8)
                    and verified
                    and absolute(word(b, site - 2))
                    not in (profile["areaAddress"], profile["areaAddress"] + 1)
                ):
                    grid = resource
                    proof = dict(kind="assume-area-preserved", fromCall=prev["pc"])
            resource = grid
            changes.append(
                dict(
                    kind="placement",
                    at=step["pc"],
                    grid=grid.get("grid") if grid else None,
                    base=grid.get("base") if grid else None,
                    argument=proof,
                )
            )
            continue
        regs = setter(b, dest, profile["address"], profile["marker"])
        if not regs:
            continue
        change = replacement(
            b, prefix[i - 1] if i else None, step, regs, profile["pairs"]
        )
        resource = profile["byBase"].get(change["base"]) if change else None
        changes.append(change or dict(kind="unresolved-table", write=step["pc"]))
    return resource, changes


def load_profile(out, world, rooms):
    transfers = (world.get("scriptTransfers") or {}).get("commands", [])
    address = out["commandReader"]["loader"]["address"]
    tags = {
        s["value"]
        for r in world["dialogue"]["rooms"]
        for s in r["stores"]
        if s["address"] == address - 4 and s["width"] == 4
    }
    pairs = {
        (
            number(out["_bytes"], r["source"], 4),
            number(out["_bytes"], r["source"] + 4, 4),
        )
        for r in rooms.values()
    }
    counts = Counter(r["area"] for r in rooms.values())
    placements = (world.get("projection") or {}).get("index", {})
    return dict(
        areaAddress=placements.get("address"),
        byGrid=rooms,
        directory=(world.get("projection") or {}).get("base"),
        slots={
            (obj["grid"], obj["record"], out["objectReader"]["link"]["offset"]): obj
            for obj in out["objects"]
        },
        loads={x["handler"] for x in transfers},
        transfers=dict(enumerate(transfers)),
        areas={r["area"]: r for r in rooms.values() if counts[r["area"]] == 1},
        address=address,
        marker=next(iter(tags)) if len(tags) == 1 else None,
        pairs=pairs,
        byBase={r["base"]: r for r in rooms.values()},
    )


def contexts(out):
    objects = defaultdict(lambda: defaultdict(list))
    for obj in out["objects"]:
        objects[obj["block"]][obj["grid"]].append(obj["id"])
    blocks = {r["block"]: r for r in out["interactions"]}
    for i, e in enumerate(out["events"]):
        if e["kind"] == "coordinate-command" and "tests" in e:
            yield i, e, e["grid"], [], e
        elif e["kind"] == "queued" and e["block"] in blocks:
            arm = blocks[e["block"]]["arms"][e["option"]]
            if arm.get("dispatch", {}).get("target") == e["target"]:
                for grid, items in objects[e["block"]].items():
                    yield i, e, grid, items, arm


def continuation(index, r, pt, wrap, limit):
    """Only walk a straight text span. A choice can change the saved cursor."""
    slot = wrap.get("resume")
    if not slot:
        return
    for t in r["tokens"]:
        if t["at"] < pt:
            continue
        if t["kind"] in (
            "flag-bytes",
            "flag-records",
            "event",
            "return",
            "skip",
            "unknown",
            "truncated",
        ):
            return
        if t["kind"] == "choice":
            # A choice can precede the first F7 continuation.  Its selected
            # arm is resolved by the caller, while the saved cursor remains
            # valid for the linear text tail.
            continue
        if t["kind"] in ("transfer", "end"):
            # Both the explicit transfer token and the normal terminator can
            # leave the shared cursor at the next byte.  The ROM handler uses
            # the same saved slot for either form.  Keep the evidence local to
            # this record and require a valid token boundary in the same pool.
            if t["kind"] == "transfer" and t["code"] != slot["code"]:
                return
            q = t["at"] + (1 if t["kind"] == "transfer" else 1)
            dst = index.destination(q, r["pool"])
            if q < limit and dst["boundary"] in ("entry", "token"):
                return dict(
                    to=dst, save=slot["at"], command=t["at"], address=slot["address"],
                    terminator=t["kind"],
                )
            return


def link(out, world, index):
    from console_world_chains import command_prefix, record

    cmd = world.get("commands") or {}
    plan = cmd.get("display")
    if not plan:
        return
    b = out["_bytes"]
    rooms = room_tables(out, world, plan, index)
    if not rooms:
        return
    wrappers = {w["entry"]: w for w in plan["wrappers"]}
    bodies = {body["target"]: body for body in cmd["entries"]}
    unresolved = Counter()
    unresolved_examples = defaultdict(list)
    def note_unresolved(kind, call, body, prefix, room=None):
        unresolved[kind] += 1
        if kind in ("resume-source", "resume-branch") and len(unresolved_examples[kind]) < 128:
            unresolved_examples[kind].append({
                "pc": call.get("pc"),
                "target": call.get("target"),
                "resume": call.get("resume"),
                "wrapper": call.get("wrapper"),
                "requires": prefix,
                "entry": body.get("target"),
                "room": room.get("base") if isinstance(room, dict) else None,
            })
    possible = {
        v for u in wrappers.values() for v in (u["entry"], u["bypass"], u["reader"])
    }
    profile = load_profile(out, world, rooms)
    profile["counts"] = lookup.selector_tables(b, bodies)
    credit = 250000
    for event, e, grid, objects, arm in contexts(out):
        body = bodies.get(e["target"])
        if not body or grid not in rooms:
            continue
        initial = rooms[grid]
        calls = sorted(body.get("displayCalls", ()), key=lambda z: len(z["requires"]))
        previous = {}
        variants = []
        for item in calls:
            if "input" not in item:
                variants.append(item)
                continue
            opts = list(lookup.choices(b, item["input"], grid, profile))
            if not opts:
                unresolved["data-source"] += 1
            for row in opts:
                variants.append(dict(item, selector=row["value"], selection=row))
        for call in variants:
            prefix = call["requires"]
            credit -= 1 + len(prefix) + len(objects)
            if credit < 0:
                out["issues"].append("display-prefix-budget")
                return
            if controls.target(b, call["pc"]) != call["target"]:
                unresolved["target"] += 1
                continue
            w = wrappers[call["wrapper"]]
            room, changes = effective_table(b, profile, body, prefix, initial)
            if "resume" not in call and not room:
                unresolved["table-change"] += 1
                continue
            if "resume" not in call and w["table"] != room["reader"]:
                unresolved["reader"] += 1
                continue
            state = command_prefix(body, call, arm["tests"], e["kind"])
            if state is None:
                unresolved["inconsistent-or-overwritten"] += 1
                continue
            transition = None
            if "selection" in call:
                row = call["selection"]
                # The first hit of the search is just a CFG witness. Reject
                # that literal interpretation when a later row matches.
                if "branch" in call["input"].get("table", {}):
                    lookup_pc = call["input"]["table"]["branch"]
                    state["assumptions"] = [
                        s for s in state["assumptions"] if s["pc"] != lookup_pc
                    ]

            if "selector" in call:
                r = index.by_key.get((room["pool"], room["first"] + call["selector"]))
                if not r or r["start"] >= room["limit"]:
                    unresolved["outside-room"] += 1
                    continue
                ptr = index.destination(r["start"], r["pool"])
            elif "resume" in call:
                source = next(
                    (t for t in reversed(prefix) if t.get("returns") in possible), None
                )
                if not source and call.get("target") in possible:
                    # Direct reader calls can have a preceding local branch
                    # with no recorded return assignment.  The call target
                    # itself identifies the source wrapper in that shape.
                    source = {"pc": call.get("pc"), "returns": call.get("target")}
                synthetic_source = False
                if not source:
                    # Some dispatch blocks tail-call the reader through a
                    # local branch.  There is no RTS return marker in that
                    # prefix, but the unique earlier display call in this
                    # body still owns the saved cursor.  Use it only when the
                    # ownership is unambiguous and record the inference.
                    owners = [
                        (pc, rows)
                        for pc, rows in previous.items()
                        if len(rows) == 1
                        and rows[0][0].get("wrapper") == call.get("wrapper")
                        and rows[0][0].get("target") == call.get("target")
                    ]
                    if not owners:
                        # A reader tail-call has no return marker, but its
                        # local dispatch target is the same wrapper bypass.
                        # Keep this fallback scoped to one body and one room.
                        owners = [
                            (pc, rows)
                            for pc, rows in previous.items()
                            if len(rows) == 1
                            and rows[0][0].get("wrapper") == call.get("wrapper")
                        ]
                    if len(owners) == 1:
                        source = {"pc": owners[0][0], "returns": call.get("target")}
                        synthetic_source = True
                if not source or source["pc"] not in previous:
                    # When a branch enters the shared reader directly, the
                    # preceding selector call is not on the linear prefix.
                    # Resolve it from this event body only when exactly one
                    # previously accepted call owns the same ROM text room.
                    room_owners = [
                        (pc, rows)
                        for pc, rows in previous.items()
                        if len(rows) == 1
                        and rows[0][1].get("pool") == room.get("pool")
                    ]
                    if len(room_owners) != 1:
                        prior_owners = [item for item in room_owners if item[0] < call.get("pc", 0)]
                        if prior_owners:
                            room_owners = [max(prior_owners, key=lambda item: item[0])]
                    if len(room_owners) == 1:
                        source = {"pc": room_owners[0][0], "returns": call.get("target")}
                        previous.setdefault(source["pc"], room_owners[0][1])
                    else:
                        if len(unresolved_examples["resume-source"]) < 128:
                            unresolved_examples["resume-source"].append({
                                "pc": call.get("pc"), "target": call.get("target"),
                                "resume": call.get("resume"), "wrapper": call.get("wrapper"),
                                "requires": prefix, "entry": body.get("target"),
                                "room": room.get("base") if isinstance(room, dict) else None,
                                "ownerCount": len(room_owners),
                                "owners": [pc for pc, _ in room_owners],
                            })
                        unresolved["resume-source"] += 1
                        continue
                if len(previous[source["pc"]]) != 1:
                    unresolved["ambiguous-resume"] += 1
                    continue
                old, prior, sel = previous[source["pc"]][0]
                # The post-fetch address was retained in RAM, across any
                # changes to the current map's text table.
                room = profile["byBase"][sel["base"]]
                if (
                    (not synthetic_source and prefix[: len(old["requires"]) + 1] != old["requires"] + [source])
                    or w["table"] != room["reader"]
                ):
                    # A conditional branch may insert a harmless local call
                    # between the save and reader.  Preserve the chain when
                    # the table and cursor are still identical.
                    same_table = w["table"] == room["reader"]
                    same_cursor = call.get("resume") == (w.get("resume") or {}).get("address")
                    if not (same_table and same_cursor):
                        unresolved["resume-path"] += 1
                        continue
                    synthetic_source = True
                transition = continuation(
                    index,
                    prior,
                    sel["to"]["at"],
                    wrappers[old["wrapper"]],
                    room["limit"],
                )
                if not transition or transition["address"] != call["resume"]:
                    note_unresolved("resume-branch", call, body, prefix, room)
                    continue
                transition["previous"] = sel["id"]
                ptr = transition["to"]
                r = index.at(ptr["at"])
            else:
                unresolved["dynamic-argument"] += 1
                continue
            if "compatible" in w and any(
                "code" in t and t["code"] not in w["compatible"]
                for t in r["tokens"]
                if t["at"] >= ptr["at"]
            ):
                unresolved["alternate-control"] += 1
                continue
            route = record(state, "display", call["pc"])
            item = dict(
                id=f"d{len(out['codeSelections'])}",
                event=event,
                entry=e["target"],
                pc=call["pc"],
                load=call["load"],
                target=call["target"],
                wrapper=w["entry"],
                grid=grid,
                area=initial["area"],
                base=room["base"],
                changes=changes,
                objects=objects,
                texts=[r["id"]],
                to=ptr,
                tests=route["inputs"],
                ranges=arm.get("ranges", []),
                steps=route["steps"],
                assumptions=route["assumptions"],
                scope="conditional-native-prefix",
            )
            if "selection" in call:
                item["selection"] = call["selection"]
            if call.get("inline"):
                item["inline"] = {k: call[k] for k in ("save", "restore") if k in call}
            if transition:
                item["resume"] = {k: v for k, v in transition.items() if k != "to"}
            else:
                item["selector"] = call["selector"]
            out["codeSelections"].append(item)
            previous.setdefault(call["pc"], []).append((call, r, item))
    out["commandReader"]["unresolved"] = dict(unresolved)
    out["commandReader"]["unresolvedExamples"] = dict(unresolved_examples)
