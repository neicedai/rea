"""Publish a portable script only from the current static analysis stage."""

import json
from pathlib import Path
import shutil
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from local_json import read_json
from movie import file_digest
import rom_text_model as model
import rom_text_query as query


HTML = "ROM剧本.html"
DOC = "ROM剧本.md"
GUIDE = "编程交接.md"
BUNDLE = "剧本交接包.zip"
MANIFEST = "剧本清单.json"
WORLD = "ROM剧情证据.json"
CHECK = "rom_text_query.py"
TEMPLATE = "rom_text_reader.html"
LINKS = {
    "自动剧本": HTML,
    "自动剧本文本": DOC,
    "自动剧本数据": query.DATA,
    "剧本交接包": BUNDLE,
    "剧本编程交接": GUIDE,
    "剧本清单": MANIFEST,
}
ROLES = {
    "message": "消息与事件",
    "label": "名称表",
    "short-text": "短文本",
    "interface": "界面文字",
    "dialogue-candidate": "对白候选",
    "literal": "字面量",
}
PLATFORMS = {"md": "MD", "nes": "FC", "snes": "SFC"}


def encode(item):
    return json.dumps(item, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def headline(book):
    s = book["summary"]
    tag = PLATFORMS[book["platform"]]
    if not s["records"] and not s["compressedStreams"]:
        return f"{tag} 在现有识别范围内未确定可解码的文本表。空结果不代表镜像没有剧情。"
    info = [f"{tag} 共提取 {s['records']:,} 条文本"]
    if s["messageEntries"]:
        info.extend(
            [
                f"其中 {s['messageEntries']:,} 条为消息或控制记录",
                f"{s['directEntries']:,} 条找到直接关联",
            ]
        )
    if s["compressedStreams"]:
        info.append(f"另保留 {s['compressedStreams']:,} 条独立解压的符号流")
    return "，".join(info) + "。"


def actor_label(a, actors):
    row = actors.get(a, {})
    name = row.get("name")
    if not name and row.get("nameCandidate"):
        name = actors.get(row["nameCandidate"], {}).get("name")
    return (str(name) + "？ · " if name else "") + a


def transcript(book):
    yield "# ROM 剧本索引"
    yield headline(book)
    yield "按存放顺序列出。分支可能互斥，逐段阅读请打开同目录的 ROM剧本.html。人名和文字识别结果需与原字形核对。"
    yield "镜像 SHA-256  `" + book["rom"] + "`"
    actors = {a["id"]: a for a in book["actors"]}
    pool = None
    for r in book["records"]:
        if pool != r["pool"]:
            pool = r["pool"]
            yield "## " + pool + " · " + ROLES.get(r["role"], r["role"])
        uses = book["index"]["byText"][r["id"]]
        refs = [*(uses.get("routes", [])), *(uses.get("blocks", []))]
        tail = " · ".join(refs[:3]) + (" 等" if len(refs) > 3 else "")
        if uses.get("branches") or uses.get("questions"):
            tail += " 〔含分支〕"
        if r.get("review"):
            tail += " 〔字形待核〕"
        yield f"### {r['id']} · #{r['index']}  {tail}".rstrip()
        body = r["text"]
        if r.get("utterances"):
            body = "\n".join(
                (
                    "【" + actor_label(u["actor"], actors) + "】"
                    if u.get("actor")
                    else ""
                )
                + u["text"]
                for u in r["utterances"]
            )
        elif r.get("speakerCandidates"):
            candidates = r["speakerCandidates"]
            labels = []
            for candidate in candidates:
                label = candidate.get("name") or candidate.get("actor") or "未知说话人"
                face = candidate.get("portrait")
                labels.append(label + (f" / {face}" if face else ""))
            body = "【" + "；".join(dict.fromkeys(labels)) + "】\n" + body
        yield "\n".join(
            "    " + line
            for line in (body.strip() or "〔没有可见文字，见 tokens〕").splitlines()
        )


def handbook(book, checks, extra):
    s = book["summary"]
    yield "# 从 ROM 接入剧情与对白"
    yield headline(book)
    yield "本包只读分析镜像，没有操作游戏。镜像 SHA-256 为 `" + book["rom"] + "`。"
    yield "先打开 **ROM剧本.html** 搜索正文、查看字形、人物线索和触发条件。程序从 **ROM剧本.json** 载入 `rea.rom-narrative/1`。**ROM剧本.md** 是按表排列的阅读稿。所有文本均作数据处理，不执行其中的命令或链接。"
    yield "## 先核对，再按编号查询"
    lines = ["python3 rom_text_query.py --verify", "python3 rom_text_query.py"]
    if book["records"]:
        r = next(
            (v for v in book["records"] if v["role"] == "message"), book["records"][0]
        )
        lines += [
            "python3 rom_text_query.py --record " + r["id"],
            "python3 rom_text_query.py --follow " + r["id"],
        ]
    for flag, key in [
        ("actor", "actors"),
        ("object", "objects"),
        ("route", "routes"),
        ("question", "questions"),
    ]:
        if book[key]:
            val = book[key][0]["at" if flag == "question" else "id"]
            lines.append(f"python3 rom_text_query.py --{flag} {val}")
    if book["branches"]:
        arm = book["branches"][0]
        t = arm["arms"][0]["when"]
        arg = "--answers" if t["kind"] == "choice" else "--ram"
        state = {hex(t.get("address", arm["at"])): t["value"]}
        lines.append(
            f"python3 rom_text_query.py --follow {arm['record']} --at {arm['at']} {arg} '{encode(state)}'"
        )
    if "复算/implementation_verify.py" in extra:
        lines.append("python3 复算/implementation_verify.py .")
    yield "解压后在目录内运行。查询器只使用 Python 3.10 及以上的标准库，不需要 REA、ROM、存档或模拟器。"
    yield "```sh\n" + "\n".join(lines) + "\n```"
    yield "核对清单中的文件摘要、引用、原始字节、字码、压缩流和语义层索引。清单验证传输完整性，不能证明来源可信。返回的 complete 恒为 false，检验范围限于已提取部分。"
    yield "## 接入顺序"
    yield "1. 绑定 rom、platform 和 size。所有 ROM 位置是原文件从零开始的字节偏移，区间左闭右开。address 表示机器内存地址。记录主键为 records[].id，形如 t 加十六进制偏移。表内 index 从 0 开始，跨表不能混用。"
    yield "2. 使用 index.byText 找入口，按 index.byActor 查关联句。routes 以事件为入口，events 指向 events 数组下标。满足 tests 后仍需核对事件的区域、开关、答案、steps 和 assumptions。依照 displays.order 播放，ordered 为假时顺序未定。遇到 opaque、未决调用或提前停止时保留缺口。points 为坐标触发候选。leads 仅供追查。"
    yield "3. 对已加载的 objects 按 block 对应 interactions。每个 arm 要同时满足所有 tests 和 ranges，前者要求 (RAM[address] & mask) == value，后者要求 lo ≤ RAM[address] ≤ hi。缺值时返回 needs-ram。只在唯一命中且其他前提已满足时提交 writes 或 changes。queued 交回事件分发器，勿直接当成对白。"
    yield "4. 从 to.record 和 to.at 进入正文，不能丢掉条内偏移。按 tokens 顺序解释。branches[].arms[].when 表示开关或选项值。原生 questions 的 arms[].to 是代码或脚本地址，zero、nonzero 等只表示返回值条件。题意、选项文字和跳转目的地须分别处理。"
    yield "5. --follow 只沿已知的文本指令跳转。--ram 和 --answers 接受以十进制或 0x 开头地址为键的 JSON 对象。答案按选项指令位置索引。遇到待选、状态不全、队列、转移、返回、循环或边界时停止。调用方负责维护状态和返回栈。不能顺接相邻记录，也不能把互斥文本拼成同一场景。"
    yield "6. actor、speaker.slot、portrait 和 nameCandidate 分开存。actors 的 identity 表示识别依据，人物、姓名表项和头像可能重叠。utterances 表示局部切分。substitution 是动态代入，按 mode 使用立即数、内存或输入参数。缺少槽位绑定时显示编号，别给人物编造姓名或对白。"
    yield "## 数据与证据"
    yield "- records 中 start 到 end 对应 rawHex，payload 为正文首字节。text 是检索稿。tokens 保存原指令、参数和处理程序。afterEndHex 是终止指令后的原数据。⟦…⟧ 表示待解码值，〔…〕表示占位符。控制指令可能没有可见文字。"
    yield "- pools 表示文本区。streams 为另行解压的符号串，decodedHex 保持原字母表。context-prefix 从 terminator 上下文出发，按 MSB 读 codewords，以本次输出为下一上下文。byte-pair 的 dictionary 自低至高定义替换对。解压成功只说明符号结构可读。"
    yield "- 字库通过 pools[].fontIndex 关联。按 (fontFirst, code) 查 glyphs。forms[].font、variant、at 给出来源。bitmap 是正方形点阵，十六进制左补零至 size² 位，按行从高位读，1 为前景。OCR、字表顺序与人物对应均属推断。review 标出部分不一致，未标记的字也可能读错。"
    yield "- 直接关联只统计有显示路径、对象回应、坐标、选项或代码选择的消息。未关联、截断、未知命令和未走通的分支保留原编号，不能据此判定废弃、唯一主线或真实可达。"
    if book.get("semantic"):
        sem = book["semantic"]
        sp = sem.get("speakerResolution", {})
        cache_note = ""
        if sp.get("cacheResolvedUtterances"):
            cache_note = f"其中 {sp['cacheResolvedUtterances']:,} 段来自哈希和地址均匹配的静态缓存候选，仍标为候选。"
        location_events = sum(1 for e in sem.get("eventConditions", ()) if e.get("status") == "location-proven")
        intrinsic_events = sum(1 for e in sem.get("eventConditions", ()) if e.get("status") == "intrinsic-proven")
        usage = sem.get("recordUsage", {}).get("counts", {})
        dyn = sem.get("dynamicSubstitutions", {})
        glyphs = sem.get("glyphEvidence", {}).get("counts", {})
        yield f"- 语义归并层把 {sp.get('resolvedUtterances', 0):,} 段头像对白连接到姓名候选，另保留 {sp.get('unresolvedUtterances', 0):,} 段未确认头像对白。{cache_note}触发条件按标志、交互对象、显示路径、代码选择和问题分开保存，另有 {location_events:,} 个地图位置入口和 {intrinsic_events:,} 个带原生事件表谓词的入口，真正未确认事件为 {len(sem.get('unresolvedConditions', [])):,} 个。"
        yield f"- 文本用途分类为 {usage.get('linked', 0):,} 条已关联、{usage.get('empty-sentinel', 0):,} 条空哨兵、{usage.get('control-only-unlinked', 0):,} 条控制型未关联、{usage.get('unlinked-text-candidate', 0):,} 条未关联文本候选。动态代入 {dyn.get('count', 0):,} 处，字形证据保留 {sum(v for k, v in glyphs.items() if k in ('disputed', 'parallel-candidate', 'punctuation-candidate', 'check-reading', 'repertoire-candidate')):,} 条待复核。"
        if book.get("staticMechanics"):
            mech = book["staticMechanics"]
            growth = mech.get('growth', {})
            coverage = growth.get('coverage', {})
            cache_growth = growth.get('cacheGrowth', {})
            yield f"- `staticMechanics` 保留静态战斗、成长和 AI 证据，当前可交接候选数为战斗 {mech['battle']['count']:,}、成长 {growth.get('count', 0):,}、AI {mech['ai']['count']:,}。成长规则另外列出 party、progression、initializer 和等级/经验公式覆盖标志，当前为 {coverage}。缓存成长表提供 {cache_growth.get('coverage', {})}，属性三元组按 ROM 的 curve、base、goal 保存，等级、经验、随机成长和转职步骤引用现有静态报告，仍保留来源与证据状态。"
            equipment = mech.get('equipment', {})
            eqcov = equipment.get('coverage', {})
            skills = mech.get('skills', {}).get('effectFormula', {})
            yield f"- 装备/道具缓存保留 {eqcov.get('itemRows', 0):,} 条物品、{eqcov.get('skillRows', 0):,} 条技能和 {eqcov.get('handlerRows', 0):,} 条处理器记录。装备允许职业位图、四槽首件有效武器、射程、属性加减、职业熟练度位和诅咒状态重算规则已写入公式。技能效果公式包含 {len(skills.get('entries', {})) if isinstance(skills.get('entries'), dict) else 0:,} 个静态处理表入口，未识别效果仍保留 unresolved。"
            combat = mech.get('combatFormulas', {})
            ccov = combat.get('coverage', {})
            yield f"- 战斗公式交接层使用 {combat.get('format', '未生成')}，保留普通攻击的闪避门槛、攻防差、地形倍率、类型修正、暴击表、模式修正、两次浮动和 HP 扣除程序，以及技能的抗性/随机字段。当前直接伤害规则={'已确认' if ccov.get('directDamageRule') else '未确认'}，技能规则={'已确认' if ccov.get('skillRule') else '未确认'}，异常/状态入口 {ccov.get('statusEntryRows', 0):,} 条，技能效果总入口 {ccov.get('effectEntryRows', 0):,} 条。"
            ai_combat = mech.get('aiCombat', {})
            acov = ai_combat.get('coverage', {})
            order = ai_combat.get('actionOrder', {})
            yield f"- 敌人 AI 交接层使用 {ai_combat.get('format', '未生成')}，已保留行为序列、物品/技能/普攻候选、48×48 地图地形代价扩展、武器射程、目标评分、行动组、最终选敌、支援和空路径重试。移动/候选覆盖={'已确认' if acov.get('movementAndCandidates') else '未确认'}，结算覆盖 {acov.get('battleSettlements', 0):,} 场。全局行动顺序明确标为 {order.get('status', 'unknown')}，未把缺失的 initiative 规则当作 ROM 事实。"
            turn_order = ai_combat.get('turnOrder', {})
            tcov = turn_order.get('coverage', {})
            global_order = turn_order.get('globalActorOrder', {})
            round_transition = turn_order.get('roundTransition', {})
            initiative = turn_order.get('initiative', {})
            forced = turn_order.get('forcedActionPriority', {})
            schedule = turn_order.get('campaignSchedule') or {}
            yield f"- 全局行动顺序交接层使用 {turn_order.get('format', '未生成')}，单个单位内部已确认行为序列、物品→技能→普攻命令优先级和候选评分顺序。全局单位排序={'已确认' if tcov.get('globalActorOrder') else '未确认'}，回合切换={'已确认' if tcov.get('roundTransition') else '未确认'}，特殊强制行动={'部分确认' if forced.get('status') == 'partial' else ('已确认' if tcov.get('forcedActionPriority') else '未确认')}。"
            if initiative.get('status') == 'derived':
                yield "- 行动权已由 ROM 静态循环还原为敏捷扰动权重，敌方额外生成第二权重，写入 64 槽表后按有符号 8 位权重降序排序。相同权重保持原扫描顺序，空槽使用 actor=255。"
            preemption = turn_order.get('queuePreemption', {})
            reinforcement = turn_order.get('reinforcementCurrentRound', {})
            if preemption.get('status') == 'derived' or reinforcement.get('status') == 'derived':
                yield f"- 特殊行动边界已静态拆开：索引到的普通派发路径不会抢占当前队列头部（抢占={'是' if preemption.get('preemptsCurrentQueue') else '否'}），本回合新增援单位在队列物化后写入，因此不会加入当前回合队列（加入当前回合={'是' if reinforcement.get('joinsCurrentQueue') else '否'}）。未索引的原生脚本若直接改写队列仍保留为待确认边界。"
            native_scan = turn_order.get('nativeScriptScan', {})
            if native_scan.get('status') == 'derived':
                yield f"- 未索引原生/剧情脚本扫描覆盖 {len(native_scan.get('scannedSections', []))} 个已导出的脚本区段，直接行动队列写入命中={len(native_scan.get('queueMutationSites', []))}。当前区段内{'未发现' if not native_scan.get('directQueueMutationFound') else '发现'}直接改写行动队列的操作，但区段外原生路径仍保留未知。"
            next_round = reinforcement.get('nextRoundRequeue', {})
            if next_round.get('status') == 'derived':
                yield "- 增援的下一回合入队路径已确认：当前队列耗尽后才重新进入回合构建，重新扫描可用单位并生成/排序 64 槽行动表，因此上一回合写入的增援会在下一回合纳入排序。"
            if schedule:
                yield f"- 战役选择表静态扫描已还原为 {schedule.get('count', 0)} 行、步长 {schedule.get('stride', '?')} 的顺序表，但它只决定可进入的战役，不被当作战斗单位 initiative。全局排序仍为 {global_order.get('status', 'unknown')}，回合切换仍为 {round_transition.get('status', 'unknown')}。"
    if WORLD in extra:
        yield "- ROM剧情证据.json 保存本次从镜像得到的脚本、程序与事件依据。玩法实现规格.json 使用同一镜像摘要，配套玩法验收用例.json。实现时分开处理已推导规则、候选和设计默认值。"
    cases = checks["ramCases"]
    yield "## 本次范围"
    yield (
        f"- 字库 {s['fonts']} 组，使用字形 {s['glyphs']:,} 个。识字状态为 {book['ocr'].get('status', '未使用')}。\n"
        f"- 显示路径 {s['routes']:,} 条，原生或脚本选项 {s['questions']} 处，文本内分支 {s['branches']} 处。\n"
        f"- 对象 {s['objects']:,} 个，回应路径 {s['alternatives']:,} 条。由条件合成的边界检查 {cases['examined']:,} 次，其中 {cases['unique']:,} 次唯一命中。\n"
        f"- 未定位入口的消息 {s['messageWithoutEntry']:,} 条，条件推断宽度 {s['conditionalWidth']} 处，对齐存疑 {s['unaligned']} 处。"
    )
    if book["issues"]:
        yield "以下报告原样保留在 issues。"
        yield "\n".join("    " + str(v) for v in book["issues"][:100])


def view(out, book):
    # No raw HTML from the cartridge, including inside a script element.
    template = Path(__file__).with_name(TEMPLATE).read_text(encoding="utf8")
    fields = (
        "platform",
        "rom",
        "summary",
        "ocr",
        "actors",
        "events",
        "routes",
        "branches",
        "questions",
        "interactions",
        "objects",
        "points",
        "queue",
        "index",
        "issues",
        "glyphs",
        "fonts",
        "records",
        "leads",
        "codeSelections",
        "calls",
        "commandPaths",
        "semantic",
        "staticMechanics",
    )
    display = {k: book[k] for k in fields if k in book}
    display["pools"] = [
        {
            k: p[k]
            for k in ("id", "kind", "fontFirst", "fontIndex", "start", "end", "decoded")
            if k in p
        }
        for p in book["pools"]
    ]
    display.update(
        title=headline(book), roleNames=ROLES, system=PLATFORMS[book["platform"]]
    )
    data = (
        encode(display)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )
    (out / HTML).write_text(template.replace("__BOOK__", data), encoding="utf8")


def archive(out, files):
    with ZipFile(out / BUNDLE, "w") as z:
        for name in sorted(files):
            info = ZipInfo(name)
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            with (out / name).open("rb") as src, z.open(info, "w") as dst:
                shutil.copyfileobj(src, dst, 1 << 20)


def publish(book, out):
    checks = query.verify(book)
    book["verification"]["portable"] = checks
    extra = [
        name
        for name in [
            WORLD,
            "玩法实现规格.json",
            "玩法实现规格.md",
            "玩法验收用例.json",
            "通用机制.json",
        ]
        if (out / name).is_file()
    ]
    if "玩法验收用例.json" in extra:
        extra.extend(
            p.relative_to(out).as_posix() for p in sorted((out / "复算").glob("*.py"))
        )
    data = encode(book).encode("utf8") + b"\n"
    if len(data) > query.DATA_LIMIT:
        raise ValueError("剧本数据超出便携查询器读取上限")
    (out / query.DATA).write_bytes(data)
    view(out, book)
    (out / DOC).write_text("\n\n".join(transcript(book)) + "\n", encoding="utf8")
    (out / GUIDE).write_text(
        "\n\n".join(handbook(book, checks, extra)) + "\n", encoding="utf8"
    )
    shutil.copyfile(Path(query.__file__), out / CHECK)
    files = {
        name: dict(bytes=(out / name).stat().st_size, sha256=file_digest(out / name))
        for name in [GUIDE, HTML, DOC, query.DATA, CHECK, *extra]
    }
    manifest = dict(format="rea.rom-narrative.files/1", rom=book["rom"], files=files)
    (out / MANIFEST).write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf8"
    )
    query.verify_package(out)
    archive(out, [*files, MANIFEST])


def attach(data, platform, out, report, *, enabled=True):
    """Read only analysis produced in this new staging directory."""
    world = read_json(out / WORLD) if (out / WORLD).is_file() else None
    book = model.analyze(data, platform, world, enabled=enabled)
    publish(book, out)
    report["romText"] = dict(
        book["summary"],
        origin=book["origin"],
        complete=book["complete"],
        ocr=book["ocr"]["status"],
        checks=book["verification"]["portable"],
    )
    report["links"].update(LINKS)
