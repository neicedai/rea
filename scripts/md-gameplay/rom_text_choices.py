"""Choice uses in a word VM and related native callers.

Derive result tests from the call and branches. The accepted UI answer is
the observed CPU comparison (zero, nonzero, bit or sign), not a guessed
yes/no label. Preserve any unproved clobber between call and comparison.
"""

from collections import defaultdict
import re

from rom_text_actors import indirect_entry
from rom_text_controls import target
from rom_text_font import word


def vm_choices(out, world):
    vm = (world.get("scripts") or {}).get("vm") or {}
    nodes = {q["pc"]: q for q in vm.get("nodes", ())}
    pred = defaultdict(list)
    for item in nodes.values():
        for q in item["next"]:
            pred[q].append(item)
    by_site = defaultdict(set)
    for r in out["routes"]:
        for d in r["displays"]:
            if d["program"] == "script":
                by_site[d["pc"]].add(d["record"])
    for p, q in nodes.items():
        op = q.get("effect") or {}
        if op.get("kind") != "choice" or len(q["next"]) != 1:
            continue
        guard = nodes.get(q["next"][0], {})
        test = guard.get("effect", {})
        if test.get("kind") != "guard" or len(guard.get("next", ())) != 2:
            continue
        arms = []
        for opt in op["options"]:
            if (
                opt["address"] != test["address"]
                or opt["mask"] != test["mask"]
                or opt["kind"] not in ("set", "clear")
            ):
                break
            val = opt["mask"] if opt["kind"] == "set" else 0
            dest = guard["next"][0 if test["expected"] == val else 1]
            arms.append(
                dict(
                    when=opt["condition"],
                    to=dest,
                    write=dict(
                        address=opt["address"],
                        mask=opt["mask"],
                        value=val,
                        at=opt["access"],
                    ),
                )
            )
        if len(arms) != 2:
            continue
        prior = p
        for _ in range(len(pred)):
            # A retry loop can enter the question after its prompt.
            # Only use the lexical fall-through predecessor here.
            prior_nodes = [
                n
                for n in pred.get(prior, ())
                if n["pc"] + 2 + 2 * len(n.get("words", ())) == prior
                and n["next"] == [prior]
            ]
            if len(prior_nodes) != 1:
                break
            prev = prior_nodes[0]
            prior = prev["pc"]
            if prev.get("effect", {}).get("kind") != "word-store":
                break
        yield dict(
            kind="script",
            at=p,
            handler=q["handler"],
            call=op["call"],
            entry=op["target"],
            test=guard["pc"],
            records=sorted(by_site.get(prior, ())),
            arms=arms,
            basis="choice-write-and-guard",
            register=op["register"],
        )


def variants(b, entry, reg):
    """Accept an adjacent jump slot only if it rejoins the very same body."""
    yield entry
    dest = indirect_entry(b, entry)
    if dest == entry or dest < 0 or dest + 12 > len(b):
        return
    for p in (entry - 4, entry + 4):
        if p < 0 or word(b, p) != 0x4EFA:
            continue
        other = indirect_entry(b, p)
        if (
            word(b, dest) == 0x4240 + reg
            and word(b, dest + 2) == 0x1038 + (reg << 9)
            and b[dest + 6] == 0x60
            and target(b, dest + 6) == other + 2
            and word(b, other) == 0x4240 + reg
            and word(b, other + 2) == 0x48E7
        ):
            yield p


def prompt(b, pc, services, by_entry, index):
    table = services.get(word(b, pc - 4))
    if table:
        n = word(b, pc - 2)
        if n != table["exclude"] and (r := index.by_key.get((table["pool"], n))):
            return pc - 4, r["id"]
    for width, op in ((4, 0x4EB8), (6, 0x4EB9)):
        if word(b, pc - width) != op:
            continue
        dest = target(b, pc - width)
        if dest not in by_entry or word(b, pc - width - 4) != 0x303C:
            continue
        if r := index.by_key.get((by_entry[dest], word(b, pc - width - 2))):
            return pc - width - 4, r["id"]


def continuation(b, p, reg):
    cmp = word(b, p)
    mode = "result"
    if cmp == 0x4A40 + reg:
        p += 2
    elif cmp in (0x0C40 + reg, 0x0800 + reg) and word(b, p + 2) == 0:
        mode = "low-bit" if cmp == 0x800 + reg else mode
        p += 4
    elif 0 <= p < len(b) and b[p] in (0x66, 0x67):
        mode = "return-flags"
    else:
        return
    if p + 2 > len(b) or b[p] not in (0x66, 0x67, 0x6A, 0x6B):
        return
    addr = target(b, p)
    after = p + (2 if b[p + 1] else 4)
    if not 0 <= addr < len(b) or addr & 1 or after >= len(b):
        return
    labels = {
        0x66: ("nonzero", "zero"),
        0x67: ("zero", "nonzero"),
        0x6A: ("nonnegative", "negative"),
        0x6B: ("negative", "nonnegative"),
    }
    on, off = labels[b[p]]
    return dict(
        test=p, compare=mode, arms=[dict(when=on, to=addr), dict(when=off, to=after)]
    )


def native_choices(b, entry, reg, services, by_entry, index):
    if not 0 <= entry < len(b):
        return
    for m in re.finditer(b"\x4e\xb9" + re.escape(entry.to_bytes(4, "big")), b):
        pc = m.start()
        if pc & 1:
            continue
        lookup = prompt(b, pc, services, by_entry, index)
        assumptions = []
        if not lookup and word(b, pc - 6) == 0x4EB9:
            lookup = prompt(b, pc - 6, services, by_entry, index)
            assumptions.append(
                dict(pc=pc - 6, call=target(b, pc - 6), requires="prompt-retained")
            )
        if not lookup:
            continue
        p = pc + 6
        skip = services.get(word(b, p))
        if skip and word(b, p + 2) == skip["exclude"]:
            assumptions.append(
                dict(pc=p, handler=skip["handler"], requires="result-preserved")
            )
            p += 4
        elif word(b, p) == 0x4EB9:
            assumptions.append(
                dict(pc=p, call=target(b, p), requires="result-preserved")
            )
            p += 6
        prompts = [lookup[1]]
        sources = [lookup[0]]
        for q in (lookup[0] - 2, lookup[0] - 4):
            if word(b, q) in (0x6000, 0x6000 + pc - lookup[0]) and target(b, q) == pc:
                other = prompt(b, q, services, by_entry, index)
                if other and any(
                    0x62 <= b[j] <= 0x6F and target(b, j) == lookup[0]
                    for j in range(max(0, other[0] - 32), other[0], 2)
                ):
                    prompts.append(other[1])
                    sources.append(other[0])
        if cont := continuation(b, p, reg):
            yield dict(
                kind="native",
                at=pc,
                entry=entry,
                register=reg,
                records=prompts,
                sources=sources,
                source=lookup[0],
                assumptions=assumptions,
                basis="same-input-body",
                **cont,
            )


def attach(out, world, index, by_entry, services, native):
    b = out["_bytes"]
    choices = list(vm_choices(out, world))
    calls = {(r["entry"], r["register"]) for r in choices}
    traps = {
        0x4E40 + n["vector"] - 32: services[n["handler"]]
        for n in native.values()
        if n["handler"] in services
    }
    for entry, reg in sorted(
        {(dest, r) for addr, r in calls for dest in variants(b, addr, r)}
    ):
        choices.extend(native_choices(b, entry, reg, traps, by_entry, index))
    out["questions"] = sorted(choices, key=lambda s: s["at"])
    for op, handler in traps.items():
        handler["inlineOpcode"] = op
        seen = {n["pc"] for n in native.values() if n["handler"] == handler["handler"]}
        # Outside established CFGs these are syntactic leads only. Do not
        # treat an aligned word pair as a proven event or playable line.
        for match in re.finditer(re.escape(op.to_bytes(2, "big")), b):
            pc = match.start()
            if pc & 1 or pc in seen:
                continue
            arg = word(b, pc + 2)
            if arg == handler["exclude"]:
                continue
            if r := index.by_key.get((handler["pool"], arg)):
                out["leads"].append(
                    dict(
                        kind="inline-word",
                        pc=pc,
                        record=r["id"],
                        entry=handler["handler"],
                        basis="unverified-opcode",
                    )
                )
                if len(out["leads"]) >= 65536:
                    out["issues"].append("inline-word-budget")
                    return
