"""Resolve text selections in the ROM-only control graph.

A display entry is an address. Skipping records and skipping bytes are
different operations. An indexed message may start in the middle of a
record; a speaker slot belongs to the script path, not to the string.
"""

from collections import Counter, defaultdict
from bisect import bisect_right

from rom_text_font import word
import rom_text_links as links
import rom_text_actors as actors


class Records:
    def __init__(self, rows):
        self.by_key = {(r["pool"], r["index"]): r for r in rows}
        self.rows = sorted(rows, key=lambda r: r["start"])
        self.starts = [r["start"] for r in self.rows]

    def at(self, pc):
        i = bisect_right(self.starts, pc) - 1
        if i >= 0 and pc < self.rows[i]["end"]:
            return self.rows[i]

    def destination(self, pc, pool=None):
        r = self.at(pc)
        if r and (pool is None or pool == r["pool"]):
            if pc == r["start"] or pc == r["payload"]:
                boundary = "entry"
            elif any(t["at"] == pc for t in r["tokens"]):
                boundary = "token"
            elif any(
                t["kind"] == "glyphs"
                and t["at"] < pc < t["at"] + 2 * len(t["codes"])
                and (pc - t["at"]) % 2 == 0
                for t in r["tokens"]
            ):
                boundary = "glyph"
            else:
                boundary = "unaligned"
            return dict(
                record=r["id"], at=pc, offset=pc - r["start"], boundary=boundary
            )
        return dict(at=pc, boundary="outside")

    def skip(self, r, amount, here):
        if amount == 0:
            return self.destination(here, r["pool"])
        other = self.by_key.get((r["pool"], r["index"] + amount))
        if not other:
            return dict(boundary="outside", index=r["index"] + amount)
        return self.destination(other["start"], r["pool"])


def test(op, flag, bit):
    result = dict(kind="flag", index=flag, set=bit)
    if op.get("bitOrder") == "msb" and "flagBase" in op:
        mask = 128 >> (flag % 8)
        result.update(
            address=op["flagBase"] + flag // 8, mask=mask, value=mask if bit else 0
        )
    return result


def branches(out, index):
    readers = {t["table"]: t for t in out["readers"]}
    ops = {
        p["id"]: readers[p["reader"]]["operations"]
        for p in out["pools"]
        if p.get("reader") in readers and p["kind"] != "length-labels"
    }
    for r in out["records"]:
        if r["pool"] not in ops:
            continue
        for token in r["tokens"]:
            kind = token["kind"]
            p = token["at"]
            args = token.get("args", ())
            if kind == "event":
                # A queued script is not a jump to the numeric event ID.
                out["queue"].append(
                    dict(
                        record=r["id"],
                        at=p,
                        event=token["event"],
                        handler=token["handler"],
                    )
                )
                continue
            if kind not in ("choice", "flag-records", "flag-bytes"):
                continue
            op = ops[r["pool"]][token["code"]]
            after = p + 1 + len(args)
            arms = []
            if kind == "choice":
                for option, n in enumerate(args):
                    dest = index.skip(r, n, after)
                    arms.append(dict(when=dict(kind="choice", value=option), to=dest))
            else:
                flag, n = args
                on = op["skipWhen"] == "set"
                dest = (
                    index.skip(r, n, p + 2)
                    if kind == "flag-records"
                    else index.destination(p + 2 + n, r["pool"])
                )
                arms = [
                    dict(when=test(op, flag, on), to=dest),
                    dict(
                        when=test(op, flag, not on),
                        to=index.destination(after, r["pool"]),
                    ),
                ]
            row = dict(
                record=r["id"], at=p, kind=kind, handler=op["handler"], arms=arms
            )
            out["branches"].append(row)
            if any(a["to"]["boundary"] in ("unaligned", "outside") for a in arms):
                out["issues"].append(f"unresolved-target:{p:x}")


def vm_paths(out, world, index):
    b = out["_bytes"]
    by_entry, commands, native = links.bank_map(out, world)
    if not by_entry:
        return
    script = {}
    services = {}
    miss = Counter()
    for node in commands.values():
        h = node["handler"]
        if h not in script:
            desc = links.command_match(b, node, by_entry)
            script[h] = desc
            if desc and (slot := links.slot_lookup(b, h, node["effect"]["read"])):
                desc["actorTable"] = slot["table"]
                if not any(t["table"] == slot["table"] for t in out["actorTables"]):
                    out["actorTables"].append(slot)
    for h in sorted({n["handler"] for n in native.values()}):
        if desc := links.service_match(b, h, by_entry):
            services[h] = desc
    out["displayBindings"] = [d for d in script.values() if d] + list(services.values())
    tables = {s["table"]: s for s in out["actorTables"]}
    direct = {
        (e["target"], n["pc"]): n
        for e in world["scripts"]["programs"]["entries"]
        for n in e["nodes"]
        if n["kind"] == "call" and n.get("target") in by_entry
    }
    for ci, group in enumerate(world.get("chains", ())):
        if group["kind"] not in ("victory", "before-battle", "native"):
            continue
        for pi, path in enumerate(group["paths"]):
            displays = []
            for msg in path.get("messages", ()):
                node = commands.get((msg["program"], msg["pc"]))
                match = script.get(node["handler"]) if node else None
                if (
                    not match
                    or msg["address"] != match["counter"]
                    or word(b, msg["pc"]) != node["opcode"]
                ):
                    miss["no-binding"] += 1
                    continue
                row = index.by_key.get((match["pool"], msg["value"]))
                if row is None:
                    miss["counter-unknown" if msg["value"] is None else "outside"] += 1
                    continue
                item = dict(
                    record=row["id"],
                    pc=node["pc"],
                    order=msg.get("order"),
                    program=msg["program"],
                    handler=node["handler"],
                )
                if (
                    (table := tables.get(match.get("actorTable")))
                    and node["words"]
                    and word(b, node["pc"] + 2) == node["words"][0]
                ):
                    raw = node["words"][0]
                    item["speaker"] = dict(
                        word=raw, **actors.slot_actor(out, table, raw)
                    )
                displays.append(item)
            for guess in path.get("assumptions", ()):
                if guess["kind"] != "if-return" or guess["program"] != "native":
                    continue
                node = native.get((group["target"], guess["pc"]))
                if not node and (call := direct.get((group["target"], guess["pc"]))):
                    pc = call["pc"]
                    if (
                        guess.get("previous") == pc - 4
                        and word(b, pc - 4) == 0x303C
                        and links.target(b, pc) == call["target"]
                    ):
                        r = index.by_key.get(
                            (by_entry[call["target"]], word(b, pc - 2))
                        )
                        if r:
                            displays.append(
                                dict(
                                    record=r["id"],
                                    pc=pc,
                                    program="native",
                                    handler=call["target"],
                                    order=guess.get("order"),
                                    operand=pc - 2,
                                )
                            )
                    continue
                match = services.get(node["handler"]) if node else None
                if not match or node["argument"] == match["exclude"]:
                    continue
                row = index.by_key.get((match["pool"], node["argument"]))
                if not row:
                    miss["outside-native"] += 1
                    continue
                displays.append(
                    dict(
                        record=row["id"],
                        pc=node["pc"],
                        program="native",
                        handler=node["handler"],
                        order=guess.get("order"),
                    )
                )
            if not displays:
                continue
            ordered = all(x["order"] is not None for x in displays)
            if ordered:
                displays.sort(key=lambda x: x["order"])
            out["routes"].append(
                dict(
                    id=f"c{ci}/{pi}",
                    kind=group["kind"],
                    entry=group["target"],
                    events=group["events"],
                    chain=ci,
                    path=pi,
                    tests=path["inputs"],
                    answers=path["choices"],
                    steps=path["steps"],
                    assumptions=path["assumptions"],
                    opaque=path["opaque"],
                    stop=path["stop"],
                    ordered=ordered,
                    displays=displays,
                )
            )
    out["unboundReads"] = dict(miss)
    import rom_text_choices

    rom_text_choices.attach(out, world, index, by_entry, services, native)
    points = (world.get("scripts") or {}).get("points") or {}
    readers = {p["entry"]: p for p in points.get("readers", ())}
    events = defaultdict(list)
    for i, e in enumerate(world.get("events", ())):
        events[e["target"]].append(i)
    for room in points.get("rooms", ()):
        reader = readers.get(room["reader"])
        if (
            not reader
            or reader["service"] not in by_entry
            or links.target(b, reader["data"]) != reader["service"]
        ):
            continue
        pool = by_entry[reader["service"]]
        for s in room["rows"]:
            if s.get("kind") != "parameters" or not s.get("values"):
                continue
            r = index.by_key.get((pool, s["values"][0]))
            if r is not None:
                out["points"].append(
                    dict(
                        events=events[room["target"]],
                        entry=room["target"],
                        source=s["offset"],
                        pair=s["at"],
                        requiresZero=s["requiresZero"],
                        reader=reader["entry"],
                        call=reader["data"],
                        values=s["values"],
                        record=r["id"],
                    )
                )


def actor_locations(b, loader, selector):
    """Bind world position fields by following load/shift/store pairs."""
    result = []
    start = loader.get("loop")
    if start is None:
        return result
    for coord in selector.get("offsets", ()):
        for p in range(start, min(len(b) - 9, loader["end"]), 2):
            load = word(b, p)
            r = load >> 9 & 7
            if (
                load & 0xF1FF == 0x3028 + (loader["cursor"] & 7)
                and word(b, p + 4) & 0xF1FF == 0xE148 + r
                and word(b, p + 6) == 0x3140 + ((loader["record"] & 7) << 9) + r
                and word(b, p + 8) == coord
                and 0 <= word(b, p + 2) <= loader["stride"] - 2
            ):
                result.append(
                    dict(
                        at=p,
                        field=word(b, p + 2),
                        shift=(b[p + 4] >> 1) & 7 or 8,
                        destination=coord,
                    )
                )
                break
    return result if len(result) == 2 else []


def objects(out, world, index):
    d = world.get("dialogue") or {}
    if not d.get("blocks"):
        return
    b = out["_bytes"]
    loader = d.get("sourceLoader", {})
    selector = d.get("selector", {})
    coords = actor_locations(b, loader, selector)
    out["objectReader"] = dict(
        loader=loader,
        selector=selector,
        position=coords,
        link=d.get("link"),
        scope=d.get("scope"),
        limited=d.get("limited"),
        initial=d.get("initial"),
        banks=d.get("bankSelectors"),
    )
    rows = defaultdict(list)
    for i, r in enumerate(d.get("rows", ())):
        p = r["source"]
        if not 0 <= p < len(b) or b[p] != r["value"]:
            out["issues"].append(f"object-selector:{p:x}")
            continue
        obj = dict(r, id=f"o{i}")
        if "field" in loader:
            start = p - loader["field"]
            if 0 <= start <= len(b) - loader["stride"]:
                obj.update(
                    start=start, rawHex=b[start : start + loader["stride"]].hex()
                )
                if coords:
                    obj["position"] = [
                        (word(b, start + z["field"]) << z["shift"]) & 65535
                        for z in coords
                    ]
        out["objects"].append(obj)
        rows[r["block"]].append(i)
    for i, block in enumerate(d["blocks"]):
        r = index.at(block["start"])
        if not r or r["start"] != block["start"] or r["role"] != "message":
            out["issues"].append(f"object-bank:{block['start']:x}")
            continue
        arms = []
        for choice in block["choices"]:
            loc = index.destination(choice["target"], r["pool"])
            if loc["boundary"] == "outside":
                out["issues"].append(f"object-target:{choice['target']:x}")
            arms.append(dict(choice, to=loc))
        out["interactions"].append(
            dict(
                id=f"b{i}",
                block=i,
                record=r["id"],
                at=r["start"],
                selector=block["index"],
                objects=[f"o{x}" for x in rows[i]],
                arms=arms,
                resources=block.get("resources", []),
                limited=block.get("limited"),
                unresolved=block.get("unresolved"),
            )
        )
    rules = (d.get("coordinateLists") or {}).get("rules", [])
    for e in out["events"]:
        if e["kind"] != "coordinate-command":
            continue
        if 0 <= e["room"] < len(rules):
            table = rules[e["room"]]
            if 0 <= e["arm"] < len(table["arms"]):
                arm = table["arms"][e["arm"]]
                e.update(
                    tests=arm["tests"],
                    quiet=table.get("quiet"),
                    orderPCs=arm.get("order"),
                )
    queue = {(x["record"], x["at"]): x for x in out["queue"]}
    for block in out["interactions"]:
        for arm in block["arms"]:
            if arm["kind"] != "queued":
                continue
            ptr = arm["to"]
            tag = queue.get((ptr.get("record"), ptr["at"]))
            if tag is not None and "dispatch" in arm:
                tag.setdefault("dispatches", []).append(
                    dict(
                        block=block["id"],
                        tests=arm["tests"],
                        target=arm["dispatch"]["target"],
                    )
                )


def enrich(out, world=None):
    if world is not None and (
        world.get("format") != "rea.rom-events/1"
        or world.get("origin") != "rom-only"
        or world.get("rom") != out["rom"]
        or world.get("system") != out["platform"]
    ):
        raise ValueError("剧情控制流与本次只读 ROM 分析不匹配")
    world = world or {}
    out.update(
        events=[dict(t) for t in world.get("events", ())],
        routes=[],
        interactions=[],
        queue=[],
        objects=[],
        points=[],
        branches=[],
        questions=[],
        leads=[],
        actorTables=[],
        displayBindings=[],
        codeSelections=[],
        textRooms=[],
        eventSource=dict(
            origin=world.get("origin"),
            complete=world.get("complete"),
            pathWork=world.get("pathWork"),
            assumptions=world.get("pathAssumptions"),
        ),
    )
    index = Records(out["records"])
    branches(out, index)
    out.update(actors=[], rosters=[])
    if out["platform"] == "nes":
        import rom_text_nintendo

        rom_text_nintendo.actors(out)
    if out["platform"] != "md":
        return
    actors.roster(out, world)
    actors.portraits(out)
    actors.placeholders(out)
    vm_paths(out, world, index)
    objects(out, world, index)
    if (world.get("commands") or {}).get("display"):
        from rom_text_commands import link

        link(out, world, index)
