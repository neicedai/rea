"""Build a portable, evidence-preserving narrative model from cartridge bytes."""

from collections import Counter, defaultdict
import rom_text_extract as extract
import rom_text_events as events
import rom_text_ocr as ocr


def contexts(out):
    fonts = {p["id"]: p.get("fontFirst") for p in out["pools"]}
    return [
        (fonts[r["pool"]], t["codes"])
        for r in out["records"]
        for t in r["tokens"]
        if t["kind"] == "glyphs"
    ]


def read_glyphs(out, enabled):
    return ocr.read(
        out["_bytes"],
        out["_fonts"],
        out["_used"],
        out["issues"],
        enabled,
        contexts(out),
    )


def symbol(t):
    return "⟦" + bytes([t["code"], *t.get("args", ())]).hex().upper() + "⟧"


def content(t):
    if t["kind"] == "glyphs":
        return t["text"]
    if t["kind"] == "line":
        return "\n"
    if t["kind"] == "page":
        return "\n\n"
    if t["kind"] == "single":
        return symbol(t)
    if "substitution" in t:
        tag = t["substitution"]
        what = "人名" if tag["role"] == "actor" else "名称"
        mode = tag["mode"]
        value = (
            str(t["args"][0])
            if mode == "inline"
            else f"RAM {tag['address']:06X}"
            if mode == "ram-byte"
            else "参数"
        )
        return f"〔{what}·{value}〕"
    if t["kind"] in (
        "unknown",
        "control",
        "argument",
        "possible-tag",
        "truncated",
        "tile-argument",
    ):
        return symbol(t)
    return ""


def render(out, rows):
    """A search view. Keep non-printing commands and branch positions in tokens."""
    tables = {p["id"]: p for p in out["pools"]}
    for r in out["records"]:
        if not r["tokens"]:
            continue
        first = tables[r["pool"]]["fontFirst"]
        parts = []
        review = set()
        for t in r["tokens"]:
            if "codes" in t:
                letters = []
                for c in t["codes"]:
                    item = rows.get((first, c))
                    if not item or item["status"] not in (
                        "ocr",
                        "ordered-alphabet",
                        "blank",
                    ):
                        review.add(c)
                    letters.append((item or {}).get("text") or f"⟦{c:04X}⟧")
                t["text"] = "".join(letters)
            t["display"] = content(t)
            parts.append(t["display"])
        r["text"] = "".join(parts)
        if review:
            r["review"] = sorted(review)


def turns(out):
    for r in out["records"]:
        if not any(t["kind"] == "portrait-candidate" for t in r["tokens"]):
            continue
        spans = []
        start = 0
        for j, t in enumerate(r["tokens"]):
            if t["kind"] != "portrait-candidate":
                continue
            if j > start:
                spans.append((start, j))
            start = j
        spans.append((start, len(r["tokens"])))
        parts = []
        for start, end in spans:
            seq = r["tokens"][start:end]
            row = seq[0]
            text = "".join(t["display"] for t in seq)
            if not text.strip():
                continue
            part = dict(
                start=row["at"],
                end=r["tokens"][end]["at"] if end < len(r["tokens"]) else r["end"],
                firstToken=start,
                endToken=end,
                text=text,
                basis="unassigned",
            )
            if "actor" in row:
                part.update(actor=row["actor"], basis="portrait-candidate")
            if row.get("clearCandidate"):
                part["basis"] = "portrait-clear"
            parts.append(part)
        if parts:
            r["utterances"] = parts


def relationships(out):
    """Keep origins distinct. A conditional path is not a witnessed scene."""
    by_text = {r["id"]: {} for r in out["records"]}
    by_actor = defaultdict(set)

    def add(record, kind, value):
        by_text[record].setdefault(kind, set()).add(value)

    for r in out["records"]:
        key = r["id"]
        for t in r.get("utterances", ()):
            if t.get("actor"):
                by_actor[t["actor"]].add(key)
        if r.get("names"):
            by_actor[r["names"]].add(key)
        for t in r["tokens"]:
            if actor := t.get("substitution", {}).get("nameCandidate"):
                add(key, "mentions", actor)
    for route in out["routes"]:
        for m in route["displays"]:
            key = m["record"]
            add(key, "routes", route["id"])
            if actor := m.get("speaker", {}).get("nameCandidate"):
                by_actor[actor].add(key)
    for t in out["interactions"]:
        add(t["record"], "blocks", t["id"])
        for arm in t["arms"]:
            if r := arm["to"].get("record"):
                add(r, "blocks", t["id"])
    for i, p in enumerate(out["points"]):
        add(p["record"], "points", i)
    for q in out["questions"]:
        for key in q["records"]:
            add(key, "questions", q["at"])
    for item in out["branches"]:
        add(item["record"], "branches", item["at"])
        for arm in item["arms"]:
            if r := arm["to"].get("record"):
                add(r, "incoming", item["at"])
    for e in out["leads"]:
        add(e["record"], "leads", e["pc"])
    for i, s in enumerate(out.get("codeSelections", ())):
        for target in s.get("texts", ()):
            add(target, "code", i)
    out["index"] = dict(
        byText={
            k: {f: sorted(v) for f, v in group.items()} for k, group in by_text.items()
        },
        byActor={a["id"]: sorted(by_actor[a["id"]]) for a in out["actors"]},
    )


def origin_check(out):
    """Check encodings against ROM bytes, including headers and opaque tails."""
    b = out["_bytes"]
    pools = {s["id"]: s for s in out["pools"]}
    counts = Counter()
    intervals = Counter()
    for r in out["records"] + out["streams"]:
        meta = pools[r["pool"]]
        p = r["start"]
        e = r["end"]
        off = r["payload"]
        if not 0 <= p <= off <= e <= len(b) or bytes.fromhex(r["rawHex"]) != b[p:e]:
            raise ValueError(f"原始字节不匹配 {p:x}")
        intervals[meta["id"]] += e - p
        if r.get("tokens"):
            f = out["_fonts"][meta["fontIndex"]]
            data = extract.reconstruct(r["tokens"], f) + bytes.fromhex(
                r.get("afterEndHex", "")
            )
            if data != b[off:e]:
                raise ValueError(f"字码与指令无法还原字节 {p:x}")
            counts["tokenRoundTrips"] += 1
        if meta["kind"] in ("terminated-ascii", "referenced-ascii"):
            if (
                b[p : e - 1] != bytes.fromhex(r["decodedHex"])
                or b[e - 1] != meta["terminator"]
            ):
                raise ValueError(f"字面量不匹配 {p:x}")
        if (
            meta["kind"] in ("byte-length", "context-prefix")
            and p + b[p] + meta["extra"] != e
        ):
            raise ValueError(f"记录长度不匹配 {p:x}")
        counts["rawSpans"] += 1
    for pool in out["pools"]:
        if pool["kind"] == "context-prefix":
            # Enough data to rebuild these codes in a portable reader.
            pool["bookHex"] = b[pool["offsets"] : pool["treeEnd"]].hex()
        elif pool["kind"] == "byte-pair":
            book = pool["dictionary"]
            start = book["table"]
            book["pairHex"] = b[start : start + 2 * (256 - book["first"])].hex()
        pool["recordBytes"] = intervals[pool["id"]]
        if (
            pool.get("storage") != "non-contiguous"
            and intervals[pool["id"]] != pool["end"] - pool["start"]
        ):
            out["issues"].append(f"partial-bank:{pool['start']:x}")
    return dict(counts)


def summary(out):
    counts = Counter(t["kind"] for r in out["records"] for t in r["tokens"])
    uses = out["index"]["byText"]
    messages = [r for r in out["records"] if r["role"] == "message"]
    display_keys = {"routes", "points", "blocks", "questions", "code"}
    referenced = {r["id"] for r in messages if uses[r["id"]].keys() & display_keys}
    return dict(
        records=len(out["records"]),
        roles=dict(Counter(r["role"] for r in out["records"])),
        pools=dict(Counter(t["kind"] for t in out["pools"])),
        messageEntries=len(messages),
        directEntries=len(referenced),
        messageWithoutEntry=len(messages) - len(referenced),
        routeEntries=sum(bool(uses[r["id"]].get("routes")) for r in messages),
        compressedStreams=len(out["streams"]),
        fonts=len(out["fonts"]),
        tileFonts=len(out.get("tileFonts", [])),
        glyphs=len(out["glyphs"]),
        glyphStatus=dict(Counter(t["status"] for t in out["glyphs"])),
        characters=sum(
            len(t["codes"]) for r in out["records"] for t in r["tokens"] if "codes" in t
        ),
        tokens=dict(counts),
        substitutions=sum(
            "substitution" in t for r in out["records"] for t in r["tokens"]
        ),
        utterances=sum(len(r.get("utterances", ())) for r in out["records"]),
        actors=dict(Counter(a["kind"] for a in out["actors"])),
        nameCandidates=sum("nameCandidate" in a for a in out["actors"]),
        eventEntries=len(out["events"]),
        routes=len(out["routes"]),
        points=len(out["points"]),
        questions=len(out["questions"]),
        branches=len(out["branches"]),
        interactions=len(out["interactions"]),
        choices=counts["choice"],
        queue=len(out["queue"]),
        objects=len(out["objects"]),
        alternatives=sum(len(t["arms"]) for t in out["interactions"]),
        conditionalWidth=sum(
            "conditionalWidth" in t for r in out["records"] for t in r["tokens"]
        ),
        issues=len(out["issues"]),
        unmapped=sum(counts[k] for k in ("unknown", "truncated", "possible-tag")),
        unaligned=sum(
            arm["to"]["boundary"] in ("outside", "unaligned")
            for item in out["branches"]
            for arm in item["arms"]
        ),
    )


def analyze(b, platform, world=None, *, enabled=True):
    out = extract.scan(b, platform)
    rows, primary, engine = read_glyphs(out, enabled)
    out.update(
        fonts=[
            dict(f.describe(), variant=primary.get(i, 0))
            for i, f in enumerate(out["_fonts"])
        ],
        glyphs=list(rows.values()),
        ocr=engine,
    )
    render(out, rows)
    if (
        platform == "md"
        and world
        and world.get("dialogue")
        and world.get("commands")
        and not world["commands"].get("display")
    ):
        from rom_text_commands import collect

        display = collect(b, world["dialogue"])
        if display:
            world = dict(world)
            world["commands"] = dict(world["commands"], display=display)
    events.enrich(out, world)
    # The code pass can bind an otherwise opaque token to a label source.
    for r in out["records"]:
        if any("substitution" in t for t in r["tokens"]):
            for t in r["tokens"]:
                if "substitution" in t:
                    t["display"] = content(t)
            r["text"] = "".join(t["display"] for t in r["tokens"])
    turns(out)
    relationships(out)
    from rom_text_semantics import enrich
    enrich(out, world)
    from rom_gameplay_static import enrich as enrich_static
    enrich_static(out, (world or {}).get("mechanicsEvidence") if isinstance(world, dict) else None)
    out["verification"] = origin_check(out)
    out["summary"] = summary(out)
    for key in list(out):
        if key.startswith("_"):
            del out[key]
    return out
