"""Read, check or follow a local rea.rom-narrative/1 handoff. Python 3.10+."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys


DATA = "ROM剧本.json"
DATA_LIMIT = 128 * 1024**2
FORMAT = "rea.rom-narrative/1"


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def unique(rows, key="id"):
    obj = {row[key]: row for row in rows}
    require(len(obj) == len(rows), f"重复标识符 {key}")
    return obj


def by_id(rows, key):
    item = next((r for r in rows if r["id"] == key), None)
    require(item is not None, f"未找到 {key}")
    return item


def load(folder):
    p = folder / DATA
    require(
        p.is_file() and p.stat().st_size <= DATA_LIMIT, "剧本数据缺失或超出读取上限"
    )
    book = json.loads(p.read_text(encoding="utf8"))
    require(
        book.get("format") == FORMAT and book.get("origin") == "rom-only-static",
        "剧本格式或来源不匹配",
    )
    return book


def check_stream(data, table, plain, bits):
    """Follow serialized codes, independently of the generator's tree walker."""
    end = table["terminator"]
    require(
        0 <= bits <= len(data) * 8
        and ((len(data) * 8 - bits) // 8) == table["paddingOctets"]
        and plain
        and plain[-1] == end
        and end not in plain[:-1],
        "码流长度或结束符无效",
    )
    require(table["bitOrder"] == "msb", "位序不匹配")
    symbol = end
    pos = 0
    for expected in plain:
        alphabet = table["codewords"][str(symbol)]
        word = ""
        while word not in alphabet:
            require(pos < bits and len(word) < 255, "截断或无效的前缀码")
            word += str((data[pos // 8] >> (7 - pos % 8)) & 1)
            pos += 1
        symbol = alphabet[word]
        require(symbol == expected, "前缀码与明文符号不匹配")
    require(pos == bits, "码流尾部位置不匹配")


def verify(book):
    """Check the exported graph, without the ROM or generator."""
    require(book["format"] == FORMAT and book["complete"] is False, "未知覆盖状态")
    require(len(bytes.fromhex(book["rom"])) == 32, "镜像摘要无效")
    pools = unique(book["pools"])
    actors = unique(book["actors"])
    rows = unique(book["records"])
    streams = unique(book["streams"])
    triggers = unique(book["routes"])
    blocks = unique(book["interactions"])
    objects = unique(book["objects"])
    unique(book["branches"], "at")
    unique(book["questions"], "at")
    require(not rows.keys() & streams.keys(), "压缩流与文本共用了编号")
    require(book["index"]["byText"].keys() == rows.keys(), "文本索引不完整")
    require(book["index"]["byActor"].keys() == actors.keys(), "人物索引不完整")
    semantic = book.get("semantic")
    if semantic is not None:
        require(semantic.get("format") == "rea.rom-semantics/1", "语义层格式不匹配")
        speaker = semantic.get("speakerResolution", {})
        relations = semantic.get("dialogueRelations", [])
        statuses = Counter(x.get("speakerStatus") for x in relations)
        require(
            speaker.get("resolvedUtterances", 0)
            == statuses.get("index-candidate", 0) + statuses.get("cache-candidate", 0),
            "说话人统计不一致",
        )
        require(
            speaker.get("unresolvedUtterances", 0)
            == statuses.get("unresolved-portrait", 0),
            "未决说话人统计不一致",
        )
        usage = semantic.get("recordUsage", {}).get("records", {})
        require(set(usage) == rows.keys(), "文本用途索引不完整")
        dynamic = semantic.get("dynamicSubstitutions", {})
        require(dynamic.get("count", 0) == len(dynamic.get("items", [])), "动态代入统计不一致")
        events = semantic.get("eventConditions", [])
        require(
            [x.get("event") for x in events] == list(range(len(events))),
            "事件语义索引不连续",
        )
        static = book.get("staticMechanics")
        if static is not None:
            require(static.get("format") == "rea.rom-static-mechanics/1", "静态机制格式不匹配")
            for category in ("battle", "growth", "ai"):
                row = static.get(category, {})
                require(row.get("count", 0) == len(row.get("candidates", [])), f"静态机制统计不一致 {category}")
            growth = static.get("growth", {})
            require(isinstance(growth.get("ruleCandidates", []), list), "成长规则索引无效")
            if growth.get("cacheGrowth") is not None:
                cache_growth = growth["cacheGrowth"]
                require(cache_growth.get("format") == "rea.rom-growth-cache/1", "缓存成长格式不匹配")
                formula = cache_growth.get("formula", {})
                require(formula.get("statTriplet", {}).get("fields") == ["curve", "base", "goal"], "成长三元组语义无效")
                require(formula.get("statGrowth", {}).get("status") == "derived", "属性成长公式缺失")
                require(formula.get("level", {}).get("status") == "derived", "等级规则缺失")
                require(formula.get("experience", {}).get("status") == "derived", "经验规则缺失")
            equipment = static.get("equipment")
            if equipment is not None:
                require(equipment.get("format") == "rea.rom-equipment-cache/1", "装备缓存格式不匹配")
                require(equipment.get("formula", {}).get("status") == "derived", "装备公式缺失")
                require(equipment.get("coverage", {}).get("itemRows", 0) >= 0, "装备统计无效")
            skills = static.get("skills", {})
            if skills.get("effectFormula") is not None:
                require(skills["effectFormula"].get("format") == "rea.rom-skill-effect/1", "技能效果格式不匹配")
                require(skills["effectFormula"].get("status") == "derived", "技能效果公式缺失")
            combat = static.get("combatFormulas")
            if combat is not None:
                require(combat.get("format") == "rea.rom-combat-formulas/1", "战斗公式格式不匹配")
                require(combat.get("status") == "derived", "战斗公式缺失")
                coverage = combat.get("coverage", {})
                require(isinstance(coverage.get("statusEntryRows", 0), int), "异常状态覆盖统计无效")
                require(isinstance(combat.get("statusEffects", []), list), "异常状态表无效")
                require(combat.get("directDamage") is not None or combat.get("skillResolution") is not None, "战斗公式没有规则")
            ai_combat = static.get("aiCombat")
            if ai_combat is not None:
                require(ai_combat.get("format") == "rea.rom-ai-combat/1", "AI 战斗格式不匹配")
                require(ai_combat.get("status") == "derived", "AI 战斗规则缺失")
                require(isinstance(ai_combat.get("pipeline"), dict), "AI 决策管线缺失")
                require(isinstance(ai_combat.get("outcome", {}).get("settlements", []), list), "战役结算表无效")
                turn_order = ai_combat.get("turnOrder")
                if turn_order is not None:
                    require(turn_order.get("format") == "rea.rom-turn-order/1", "行动顺序格式不匹配")
                    require(turn_order.get("status") in {"partial", "derived", "unknown"}, "行动顺序状态无效")
                    for field in ("globalActorOrder", "roundTransition", "withinActor", "forcedActionPriority", "settlementOrder"):
                        require(isinstance(turn_order.get(field), dict), f"行动顺序字段缺失: {field}")
                    for field in ("queuePreemption", "reinforcementCurrentRound"):
                        if turn_order.get(field) is not None:
                            require(isinstance(turn_order[field], dict), f"行动顺序字段无效: {field}")
                            require(turn_order[field].get("status") in {"derived", "unknown"}, f"{field} 状态无效")
                    native_scan = turn_order.get("nativeScriptScan")
                    if native_scan is not None:
                        require(isinstance(native_scan, dict), "原生脚本扫描字段无效")
                        require(native_scan.get("status") in {"derived", "unknown"}, "原生脚本扫描状态无效")
                    if turn_order.get("initiative") is not None:
                        require(turn_order["initiative"].get("status") in {"derived", "unknown"}, "initiative 状态无效")
                    require(isinstance(turn_order.get("coverage"), dict), "行动顺序覆盖统计无效")
    glyphs = {(g["first"], g["code"]): g for g in book["glyphs"]}
    require(len(glyphs) == len(book["glyphs"]), "同一字库重复字码")
    for key, g in glyphs.items():
        for item in g["forms"]:
            i = item["font"]
            require(0 <= i < len(book["fonts"]), "未找到字库")
            f = book["fonts"][i]
            pos = key[1] - f["first"]
            v = item["variant"]
            require(
                key[0] == f["first"]
                and 0 <= pos < f["count"]
                and 0 <= v < len(f["tables"]),
                "字形索引越界",
            )
            require(
                item["at"] == f["tables"][v] + pos * f["stride"]
                and 0 <= item["at"] <= book["size"] - f["stride"],
                "字形地址不一致",
            )
            require(
                len(item["bitmap"]) == (f["size"] ** 2 + 3) // 4
                and 0 <= int(item["bitmap"], 16) < 1 << (f["size"] ** 2),
                "字形位图不完整",
            )
    totals = Counter()
    for r in (*rows.values(), *streams.values()):
        p, e, off = r["start"], r["end"], r["payload"]
        table = pools[r["pool"]]
        data = bytes.fromhex(r["rawHex"])
        require(
            0 <= p <= off <= e <= book["size"]
            and e - p == len(data)
            and table["start"] <= p < e <= table["end"]
            and r["id"] == f"t{p:06X}",
            "记录范围错误",
        )
        totals[r["pool"]] += 1
        if "decodedHex" in r:
            plain = bytes.fromhex(r["decodedHex"])
            if table["kind"] == "context-prefix":
                check_stream(data[off - p :], table, plain, r["bits"])
            if table["kind"] == "byte-pair":
                require(
                    check_pairs(data[off - p : -1], table["dictionary"], plain),
                    "字典与解码结果不同",
                )
            if table["kind"] in ("terminated-ascii", "referenced-ascii"):
                require(
                    plain == data[:-1] and data[-1] == table["terminator"], "明文不匹配"
                )
        if not r.get("tokens"):
            continue
        cursor = off
        for t in r["tokens"]:
            require(t["at"] == cursor, f"指令游标不连续 {p:X}")
            if t["kind"] == "glyphs":
                f = book["fonts"][table["fontIndex"]]
                seq = t["codes"]
                start = cursor - p
                blob = data[start : start + 2 * len(seq)]
                require(
                    seq
                    and len(blob) == len(seq) * 2
                    and ("sourceHex" not in t or t["sourceHex"] == blob.hex()),
                    "字码宽度错误",
                )
                chars = []
                for j, c in enumerate(seq):
                    x, y = blob[j * 2 : j * 2 + 2]
                    trans = f["lowByte"]
                    if (
                        trans["kind"] == "xor-high"
                        and x ^ y not in trans["exceptResults"]
                    ):
                        y ^= x
                    code = x * 256 + y
                    if trans["kind"] == "mask":
                        code = f["first"] + (code & trans["mask"])
                    require(c == code and (f["first"], c) in glyphs, "字码与字库不符")
                    chars.append(glyphs[f["first"], c]["text"] or f"⟦{c:04X}⟧")
                require(t["text"] == "".join(chars) == t["display"], "转写与字库不符")
                cursor += len(blob)
            else:
                raw = bytes([t["code"], *t.get("args", ())])
                require(
                    data[cursor - p : cursor - p + len(raw)] == raw,
                    "指令参数与原始数据不符",
                )
                cursor += len(raw)
            require(not t.get("actor") or t["actor"] in actors, "未找到发言者")
        require(
            data[cursor - p :] == bytes.fromhex(r.get("afterEndHex", "")),
            "尾部数据不符",
        )
        require(r["text"] == "".join(t["display"] for t in r["tokens"]), "正文不符")
    require(
        all(totals[p["id"]] == p["decoded"] for p in pools.values()), "分组计数不符"
    )
    for who in actors.values():
        require(not who.get("record") or who["record"] in rows, "姓名文本丢失")
        require(
            not who.get("nameCandidate") or who["nameCandidate"] in actors,
            "候选姓名丢失",
        )
    for r in rows.values():
        for part in r.get("utterances", ()):
            require(not part.get("actor") or part["actor"] in actors, "发言段关联缺失")
        for candidate in r.get("speakerCandidates", ()):
            require(candidate.get("record") == r["id"], "缓存说话人记录关联缺失")
            require(candidate.get("speakerStatus") == "cache-candidate", "缓存说话人状态丢失")
        use = book["index"]["byText"][r["id"]]
        require(
            all(x in triggers for x in use.get("routes", ()))
            and all(x in blocks for x in use.get("blocks", ())),
            "文本引用缺失",
        )
    for key, links in book["index"]["byActor"].items():
        require(all(x in rows for x in links), "人物引用缺失")
    for site in [*book["routes"], *book["points"]]:
        require(
            all(0 <= i < len(book["events"]) for i in site["events"]), "触发事件缺失"
        )
        for d in site.get("displays", [site]):
            require(d["record"] in rows, "事件所读文本缺失")
    for obj in objects.values():
        require(f"b{obj['block']}" in blocks or book["issues"], "对象关联缺失")
    for item in [*book["branches"], *blocks.values()]:
        require(item["record"] in rows, "分支的来源文本缺失")
        require(all(x in objects for x in item.get("objects", ())), "缺少场景对象")
        for arm in item["arms"]:
            dest = arm["to"]
            if dest["boundary"] == "outside":
                require(book["issues"], "缺少分支截断说明")
                continue
            r = rows[dest["record"]]
            require(
                dest["at"] == r["start"] + dest["offset"] < r["end"]
                and dest["offset"] >= 0,
                "跳转越出对应文本",
            )
    for q in book["questions"]:
        require(
            all(x in rows for x in q["records"])
            and all(0 <= a["to"] < book["size"] for a in q["arms"]),
            "选项引用缺失",
        )
    require(
        len(rows) == book["summary"]["records"]
        and len(streams) == book["summary"]["compressedStreams"],
        "摘要计数不符",
    )
    checks = arm_checks(book["interactions"])
    return dict(
        status="consistent",
        ramCases=checks,
        rom=book["rom"],
        records=len(rows),
        streams=len(streams),
        routes=len(triggers),
        branches=len(book["branches"]),
        questions=len(book["questions"]),
        blocks=len(blocks),
        complete=False,
    )


def check_pairs(raw, book, expected):
    # Compare directly to the output, never expand an untrusted dictionary.
    codes = bytes.fromhex(book["pairHex"])
    base = book["first"]
    require(0 < base < 256 and len(codes) == (256 - base) * 2, "替换表大小错误")
    pos = 0
    for value in raw:
        stack = [value]
        while stack:
            x = stack.pop()
            if x < base:
                if pos == len(expected) or expected[pos] != x:
                    return False
                pos += 1
            else:
                i = (x - base) * 2
                a, z = codes[i : i + 2]
                require(max(a, z) < x, "替换表含循环")
                stack.extend([z, a])
    return pos == len(expected)


def verify_package(folder):
    p = folder / "剧本清单.json"
    manifest = json.loads(p.read_text(encoding="utf8"))
    require(
        manifest["format"] == "rea.rom-narrative.files/1" and DATA in manifest["files"],
        "清单格式错误",
    )
    for name, ref in manifest["files"].items():
        path = Path(name)
        require(
            not path.is_absolute()
            and ".." not in path.parts
            and (folder / path).resolve().is_relative_to(folder.resolve()),
            "清单引用越界",
        )
        item = folder / path
        require(
            item.is_file() and item.stat().st_size == ref["bytes"],
            f"文件大小不符 {name}",
        )
        with item.open("rb") as f:
            h = sha256()
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        require(h.hexdigest() == ref["sha256"], f"文件摘要不符 {name}")
    return manifest


def matches(tests, ram, ranges=()):
    missing = []
    for t in tests:
        address = t["address"]
        if address not in ram:
            missing.append(t)
        elif ram[address] & t["mask"] != t["value"]:
            return "excluded", []
    for test in ranges:
        address = test["address"]
        if address not in ram:
            missing.append(test)
        elif not test["lo"] <= ram[address] <= test["hi"]:
            return "excluded", []
    return ("needs-ram", missing) if missing else ("matched", [])


def arm_checks(blocks):
    """Try both endpoints of each interval. Ambiguity is never resolved by list order."""
    examined = 0
    unique_matches = 0
    overlap = []
    for b in blocks:
        for i, arm in enumerate(b["arms"]):
            for side in ("lo", "hi") if arm.get("ranges") else ("lo",):
                state = {}
                for t in arm["tests"]:
                    a = t["address"]
                    state[a] = state.get(a, 0) | t["value"]
                for c in arm.get("ranges", ()):
                    state[c["address"]] = c[side]
                examined += 1
                options = [
                    (j, matches(z["tests"], state, z.get("ranges", ()))[0])
                    for j, z in enumerate(b["arms"])
                ]
                valid = [(j, kind) for j, kind in options if kind != "excluded"]
                if valid == [(i, "matched")]:
                    unique_matches += 1
                else:
                    overlap.append([b["id"], i, side])
    return dict(examined=examined, unique=unique_matches, ambiguous=overlap)


def interaction(book, key, ram):
    obj = by_id(book["objects"], key)
    block = by_id(book["interactions"], f"b{obj['block']}")
    results = []
    for i, arm in enumerate(block["arms"]):
        state, more = matches(arm["tests"], ram, arm.get("ranges", ()))
        if state != "excluded":
            results.append(dict(index=i, status=state, missing=more, **arm))
    return dict(
        object=obj,
        block=block["id"],
        status="conditional-on-loaded-object",
        options=results,
        limited=block["limited"],
        unresolved=block["unresolved"],
    )


def route(book, key, ram):
    r = by_id(book["routes"], key)
    state, missing = matches(r["tests"], ram)
    return dict(
        route=r,
        status=state,
        missing=missing,
        events=[book["events"][i] for i in r["events"]],
    )


def follow(book, record, ram=None, answers=None, at=None):
    """Follow only declared bytecode edges. Never concatenate alternate arms."""
    ram = ram or {}
    answers = answers or {}
    records = unique(book["records"])
    edges = unique(book["branches"], "at")
    require(record in records, "文本编号不存在")
    current = records[record]
    pc = current["payload"] if at is None else at
    items = []
    viewed = set()

    def stop(status, **extra):
        return dict(status=status, record=current["id"], at=pc, segments=items, **extra)

    def push(t, s):
        items.append(
            dict(
                kind=t["kind"],
                at=pc,
                text=s,
                record=current["id"],
                **{
                    k: t[k]
                    for k in (
                        "actor",
                        "portrait",
                        "substitution",
                        "args",
                        "handler",
                        "code",
                    )
                    if k in t
                },
            )
        )

    while True:
        tokens = current["tokens"]
        if not tokens:
            require(pc == current["payload"], "此条目不支持从内部跳转")
            return stop(
                "literal",
                text=current["text"],
                utterances=current.get("utterances", []),
            )
        if pc == current["start"]:
            pc = current["payload"]
        offset = next((i for i, t in enumerate(tokens) if t["at"] == pc), None)
        if offset is None:
            return stop("unresolved-address")
        jump = False
        for i in range(offset, len(tokens)):
            t = tokens[i]
            pc = t["at"]
            if pc in viewed:
                return stop("cycle")
            viewed.add(pc)
            kind = t["kind"]
            if pc in edges:
                opts = edges[pc]["arms"]
                if kind == "choice":
                    if pc not in answers:
                        return stop("choice", options=opts)
                    selected = [a for a in opts if a["when"]["value"] == answers[pc]]
                    require(len(selected) == 1, "无效选项")
                else:
                    if any("address" not in a["when"] for a in opts):
                        return stop("unresolved-flag", options=opts)
                    selected = [
                        a for a in opts if matches([a["when"]], ram)[0] == "matched"
                    ]
                    if len(selected) != 1:
                        return stop("needs-ram", options=opts)
                dest = selected[0]["to"]
                if dest["boundary"] not in ("token", "entry"):
                    return stop("unresolved-target", target=dest)
                current = records[dest["record"]]
                pc = dest["at"]
                jump = True
                break
            if kind == "end":
                return stop(
                    "end",
                    questions=book["index"]["byText"][current["id"]].get(
                        "questions", []
                    ),
                )
            if kind in (
                "event",
                "transfer",
                "return",
                "unknown",
                "truncated",
                "possible-tag",
                "conditional",
                "skip",
            ) or t.get("unresolvedSize"):
                return stop(
                    kind,
                    command=t,
                    continuation=tokens[i + 1]["at"] if i + 1 < len(tokens) else None,
                )
            push(t, t["display"])
        if not jump:
            return stop("boundary")


def parse_map(src, byte=False):
    data = json.loads(src)
    require(isinstance(data, dict), "状态需要 JSON 对象")
    out = {}
    for k, v in data.items():
        address = int(k, 0)
        require(
            address >= 0
            and address not in out
            and type(v) is int
            and v >= 0
            and (not byte or v < 256),
            "状态值或地址无效",
        )
        out[address] = v
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__)
    g = p.add_mutually_exclusive_group()
    for key in ("record", "actor", "route", "object", "follow", "search"):
        g.add_argument("--" + key)
    g.add_argument("--question", type=lambda s: int(s, 0))
    g.add_argument("--verify", action="store_true")
    p.add_argument("--ram", default="{}")
    p.add_argument("--answers", default="{}")
    p.add_argument("--at", type=lambda s: int(s, 0))
    args = p.parse_args()
    folder = Path(__file__).resolve().parent
    manifest = verify_package(folder) if args.verify else None
    book = load(folder)
    ram = parse_map(args.ram, True)
    if args.verify:
        require(book["rom"] == manifest["rom"], "清单所指镜像不一致")
        result = verify(book)
        result["files"] = len(manifest["files"])
    elif args.object:
        result = interaction(book, args.object, ram)
    elif args.route:
        result = route(book, args.route, ram)
    elif args.actor:
        result = dict(
            actor=by_id(book["actors"], args.actor),
            records=book["index"]["byActor"][args.actor],
        )
    elif args.record:
        result = dict(
            record=by_id(book["records"], args.record),
            uses=book["index"]["byText"][args.record],
        )
    elif args.question is not None:
        result = unique(book["questions"], "at")[args.question]
    elif args.follow:
        result = follow(book, args.follow, ram, parse_map(args.answers), args.at)
    elif args.search is not None:
        result = [
            dict(id=r["id"], text=r["text"], role=r["role"])
            for r in book["records"]
            if args.search.casefold() in r["text"].casefold()
        ]
    else:
        result = book["summary"]
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, IndexError, TypeError, OSError) as exc:
        print(json.dumps(dict(error=str(exc)), ensure_ascii=False), file=sys.stderr)
        raise SystemExit(2)
