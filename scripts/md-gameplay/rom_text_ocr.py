"""Optional local readings for cartridge glyphs. No networking or saved profiles.

Only PNG contact sheets made from recognized bitmaps reach the OS OCR engine.
The binary mask, ROM address and code remain authoritative on every OS.
"""

from collections import Counter, defaultdict
from hashlib import sha256
import json
from math import ceil
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import zlib

MAX_PAGES = 160
ACROSS = 20
DOWN = 20
PER_PAGE = ACROSS * DOWN
BORDER = 8


def chunk(name, blob):
    return (
        struct.pack(">I", len(blob))
        + name
        + blob
        + struct.pack(">I", zlib.crc32(name + blob))
    )


def png(width, height, gray):
    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    rows = b"".join(b"\0" + gray[j : j + width] for j in range(0, len(gray), width))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(rows, 3))
        + chunk(b"IEND", b"")
    )


def sheet(cells, n, style):
    """Each cell has a deterministic rectangle independent of OCR boxes."""
    dx = n + 1 + style
    dy = n + 6
    w = ACROSS * dx + 2 * BORDER
    h = dy * ceil(len(cells) / ACROSS) + 2 * BORDER
    scale = 3 if n < 16 else 2
    gray = bytearray(b"\xff") * (w * h)
    for i, (_, bits) in enumerate(cells):
        x0 = BORDER + (i % ACROSS) * dx
        y0 = BORDER + (i // ACROSS) * dy
        for j, ink in enumerate(f"{bits:0{n * n}b}"):
            if ink == "1":
                gray[(y0 + j // n) * w + x0 + j % n] = 0
    scale_px = (b"\0" * scale, b"\xff" * scale)
    pixels = b"".join(
        b"".join(scale_px[bool(c)] for c in gray[p : p + w]) * scale
        for p in range(0, len(gray), w)
    )
    return (w, h, dx, dy, n), png(w * scale, h * scale, pixels)


def positions(rows, cells, metrics):
    w, h, dx, dy, n = metrics
    found = defaultdict(list)
    for line in rows:
        for item in line["letters"]:
            x, y, width, height = item["box"]
            if not item["text"].strip() or len(item["text"]) != 1:
                continue
            # Reject spans over adjacent columns instead of shifting a line
            # when the OCR omits a punctuation mark or splits a glyph.
            u = ((x + width / 2) * w - BORDER - n / 2) / dx
            v = ((y + height / 2) * h - BORDER - n / 2) / dy
            col, row = round(u), round(v)
            pos = row * ACROSS + col
            if (
                0 <= col < ACROSS
                and 0 <= pos < len(cells)
                and abs(u - col) < 0.46
                and abs(v - row) < 0.45
                and width * w < dx * 1.75
            ):
                found[pos].append(item)
    for pos, bucket in found.items():
        if len(bucket) == 1:
            yield cells[pos][0], bucket[0]


def recognize(pages, votes, issues):
    if not pages:
        return dict(status="no-glyphs")
    tool = Path(__file__).with_name("rom_text_vision.m")
    if sys.platform != "darwin" or not Path("/usr/bin/clang").is_file():
        issues.append("local-ocr-unavailable")
        return dict(status="unavailable")
    adapter = dict(
        provider="macOS Vision",
        source=sha256(tool.read_bytes()).hexdigest(),
        pages=len(pages),
        succeeded=0,
    )
    try:
        with tempfile.TemporaryDirectory(prefix="rea-letters-") as tmp:
            exe = Path(tmp) / "recognize"
            cmd = [
                "/usr/bin/clang",
                "-fobjc-arc",
                "-framework",
                "Foundation",
                "-framework",
                "CoreGraphics",
                "-framework",
                "Vision",
                str(tool),
                "-o",
                str(exe),
            ]
            compile_result = subprocess.run(
                cmd, timeout=90, capture_output=True, cwd=tmp
            )
            if compile_result.returncode:
                issues.append("local-ocr-adapter-unavailable")
                return dict(
                    adapter, status="unavailable", exit=compile_result.returncode
                )
            groups = {}
            for i, (cells, n, style) in enumerate(pages):
                metrics, data = sheet(cells, n, style)
                path = Path(tmp) / f"{i}.png"
                path.write_bytes(data)
                groups[path.name] = (metrics, cells)
            # Cap the child's report per call. Its only arguments are our
            # own generated filenames. No cartridge paths or user scripts.
            for start in range(0, len(groups), 16):
                names = list(groups)[start : start + 16]
                out = subprocess.run(
                    [str(exe), *names], cwd=tmp, capture_output=True, timeout=120
                )
                if out.returncode:
                    issues.append("local-ocr-request-failed")
                    continue
                for line in out.stdout.splitlines():
                    res = json.loads(line)
                    if res.get("page") not in names or "rows" not in res:
                        issues.append("local-ocr-page-skipped")
                        continue
                    metrics, cells = groups[res["page"]]
                    for key, result in positions(res["rows"], cells, metrics):
                        if key is not None:
                            votes[key].append(result)
                    adapter["succeeded"] += 1
                    adapter["revision"] = res["revision"]
    except (OSError, subprocess.TimeoutExpired, ValueError, TypeError, KeyError) as err:
        issues.append("local-ocr-incomplete")
        adapter["error"] = type(err).__name__
    adapter["status"] = "ok" if adapter["succeeded"] == len(pages) else "partial"
    return adapter


def build_pages(b, fonts, used, issues):
    pages = []
    for style in (0, 1):
        for i, font in enumerate(fonts):
            for variant in range(len(font.tables)):
                cells = []
                for code in sorted(used.get(font.first, ())):
                    if font.contains(code):
                        bits = font.pixels(b, code, variant)
                        if bits:
                            cells.append(((i, variant, code), bits))
                # The second pass changes neighbors without random seeds.
                if style:
                    cells = cells[::2] + cells[1::2]
                for p in range(0, len(cells), PER_PAGE):
                    if len(pages) >= MAX_PAGES:
                        issues.append("ocr-page-budget")
                        return pages
                    pages.append((cells[p : p + PER_PAGE], font.size, style))
    return pages


def prefer(votes, fonts):
    # A lower density of traditional-only forms suggests a simplified
    # variant. Preserve every alternative and the measured differences.
    changes = Counter()
    for (i, v, code), rows in votes.items():
        if any(r["text"] != r["simplified"] for r in rows):
            changes[i, v] += 1
    return {
        i: min(range(len(f.tables)), key=lambda v: changes[i, v])
        for i, f in enumerate(fonts)
    }


def select(items, expected):
    scores = Counter()
    readings = {}
    for item in items:
        symbol = item["text"]
        reading = item.get("pinyin", "")
        if reading.endswith("VE") and reading not in expected:
            reading = reading[:-2] + "UE"
        readings[symbol] = reading
        scores[symbol] += 1 + item["confidence"] * 0.2
        if expected and readings[symbol] in expected:
            scores[symbol] += 2
    if not scores:
        return dict(text=None, status="unread")
    best = scores.most_common()[0][0]
    result = dict(text=best, status="ocr", votes=sum(r["text"] == best for r in items))
    if len(scores) > 1:
        result["alternatives"] = [x for x, z in scores.most_common()[1:]]
        result["status"] = "disputed"
    if expected:
        result["pronunciationMatch"] = readings[best] in expected
        if not result["pronunciationMatch"]:
            result["status"] = "check-reading"
    return result


def read(b, fonts, used, issues, enabled=True, contexts=()):
    votes = defaultdict(list)
    adapter = (
        recognize(build_pages(b, fonts, used, issues), votes, issues)
        if enabled
        else dict(status="disabled")
    )
    primary = prefer(votes, fonts)
    if contexts and adapter.get("status") == "ok":
        retry = context_pages(b, fonts, contexts, primary, votes)
        if retry:
            adapter["contextPass"] = recognize(retry, votes, issues)
    rows = {}
    for first, codes in sorted(used.items()):
        for code in sorted(codes):
            alts = []
            expected = set()
            for i, f in enumerate(fonts):
                if first != f.first or not f.contains(code):
                    continue
                expected.update(f.readings.get(code, ()))
                for v, base in enumerate(f.tables):
                    alts.append(
                        dict(
                            font=i,
                            variant=v,
                            at=base + (code - first) * f.stride,
                            bitmap=f"{f.pixels(b, code, v):0{ceil(f.size * f.size / 4)}x}",
                        )
                    )
            if not alts:
                continue
            observed = [
                item
                for a in alts
                if primary[a["font"]] == a["variant"]
                for item in votes[a["font"], a["variant"], code]
            ]
            guess = select(observed, expected)
            if not any(int(a["bitmap"], 16) for a in alts):
                guess = dict(text="　", status="blank")
            rows[first, code] = dict(
                code=code,
                first=first,
                **guess,
                forms=alts,
                **(dict(readings=sorted(expected)) if expected else {}),
            )
    adapter["alphabets"] = alphabet(rows)
    for first, group in groups(rows):
        if any(f.first == first and len(f.readings) == 6763 for f in fonts):
            adapter["alphabets"].append(
                normalize_repertoire(group, first, votes, primary)
            )
        for item in group:
            secondary(item, primary, votes)
    strokes(rows, contexts, fonts, primary)
    return rows, primary, adapter


def alphabet(rows):
    """Use verified consecutive digit/letter anchors to restore punctuation.

    Candidate ranges come from standard character encodings. A proposed
    shift must predict independently detected, disjoint classes of glyphs.
    """
    import unicodedata

    results = []
    for first in sorted({k[0] for k in rows}):
        items = {c: v for (f, c), v in rows.items() if f == first}
        offsets = Counter()
        for c, d in items.items():
            txt = unicodedata.normalize("NFKC", d.get("text") or "")
            if len(txt) == 1 and txt.isascii() and txt.isalnum():
                offsets[c - ord(txt)] += 1
        for delta, count in offsets.most_common(4):
            if count < 8:
                break
            anchors = [
                c
                for c, d in items.items()
                if 0x21 <= c - delta <= 0x7E
                and chr(c - delta).isalnum()
                and unicodedata.normalize("NFKC", d.get("text") or "") == chr(c - delta)
            ]
            if (
                sum(chr(c - delta).isdigit() for c in anchors) < 3
                or sum(chr(c - delta).isalpha() for c in anchors) < 4
            ):
                continue
            punctuation = sum(
                unicodedata.normalize("NFKC", d.get("text") or "") == chr(c - delta)
                for c, d in items.items()
                if 0x21 <= c - delta <= 0x7E and not chr(c - delta).isalnum()
            )
            if punctuation < 2:
                continue
            results.append(
                dict(first=first, kind="ASCII", offset=delta, anchors=anchors)
            )
            for c, d in items.items():
                if not 0x21 <= c - delta <= 0x7E:
                    continue
                expected = chr(c - delta)
                if not expected.isalnum() and first > 255:
                    expected = chr(0xFF01 + c - delta - 33)
                remap(d, expected, "ordered-alphabet")
            break
        # The GBK mapping of GB 2312 row 1 is also present as a subset in many custom
        # input methods. Stop at the last supported pair instead of
        # extending the sequence past a deletion or an inserted symbol.
        gb = "".join(bytes((161, k)).decode("gbk", "replace") for k in range(161, 255))
        for start, d in items.items():
            if d.get("status") != "blank":
                continue
            aligned = [
                i
                for i in range(len(gb))
                if (item := items.get(start + i))
                and item.get("text") == gb[i]
                and gb[i] != "�"
            ]
            if len(aligned) < 6 or max(aligned) < 12:
                continue
            limit = max(aligned)
            results.append(
                dict(
                    first=first,
                    kind="GBK-row-1",
                    offset=start,
                    anchors=[start + i for i in aligned],
                )
            )
            for i in range(1, limit + 1):
                if (row := items.get(start + i)) and gb[i] != "�":
                    remap(row, gb[i], "ordered-alphabet")
            break
    return results


def remap(item, text, source):
    if item["text"] != text:
        item["ocrText"] = item["text"]
    item.update(text=text, status=source)


def context_pages(b, fonts, records, primary, votes):
    """Take a second reading in the actual line, with shared code identity.

    Include unresolved, disputed or frequent glyphs. Preserve ordering and
    never synthesize a missing glyph from a neighboring line. A retry sees
    only its raster and cannot alter the discovered grammar.
    """
    lines = defaultdict(list)
    pools = {f.first: i for i, f in reversed(list(enumerate(fonts)))}
    for first, values in records:
        i = pools[first]
        f = fonts[i]
        for p in range(0, len(values), ACROSS):
            seq = values[p : p + ACROSS]
            if len(seq) >= 2:
                lines[i].append(seq)
    pages = []
    for i, rows in lines.items():
        f = fonts[i]
        variant = primary[i]
        counts = Counter(c for row in rows for c in row)
        attention = {}
        for c, total in counts.items():
            obs = [
                r
                for j, t in enumerate(fonts)
                if t.first == f.first
                for r in votes[j, primary[j], c]
            ]
            best = select(obs, f.readings.get(c, ()))
            if (
                best["status"] != "ocr"
                or not f.readings.get(c)
                and total >= 16
                or total >= 64
            ):
                attention[c] = 4 if best["status"] != "ocr" else 2
        cells = []
        for line in sorted(rows, key=len, reverse=True):
            if not any(attention.get(c, 0) > 0 for c in line):
                continue
            for code in line:
                need = attention.get(code, 0) > 0
                if need:
                    attention[code] -= 1
                # Non-target glyphs give context only. Do not give a
                # repeating line unlimited votes for a common character.
                handle = (i, variant, code) if need else None
                cells.append((handle, f.pixels(b, code, variant)))
            cells.extend([(None, 0)] * (ACROSS - len(line)))
            if len(cells) >= PER_PAGE * 14:
                break
        for p in range(0, len(cells), PER_PAGE):
            pages.append((cells[p : p + PER_PAGE], f.size, 1))
            if len(pages) >= MAX_PAGES:
                return pages
    return pages


def groups(rows):
    buffers = defaultdict(list)
    for (first, _), item in rows.items():
        buffers[first].append(item)
    return buffers.items()


def in_hanzi(c):
    try:
        raw = c.encode("gb2312")
    except UnicodeEncodeError:
        return False
    return len(raw) == 2 and 176 <= raw[0] <= 247


def normalize_repertoire(group, first, votes, primary):
    """A full pinyin index of GB 2312 cardinality is testable evidence.

    Use it only if independent readings agree. This constrains a candidate
    set, not the order within a syllable. No dictionary is imported.
    """
    items = [d for d in group if d.get("readings") and d.get("text")]
    eligible = sum(in_hanzi(x["text"]) for x in items)
    result = dict(
        kind="GB2312-repertoire",
        first=first,
        matched=eligible,
        examined=len(items),
        applied=0,
    )
    if eligible < 64 or eligible * 100 < len(items) * 95:
        return result
    unique = Counter(x["text"] for x in items)
    for row in items:
        old = row["text"]
        if in_hanzi(old):
            if unique[old] <= 1 or row.get("pronunciationMatch"):
                continue
            # A different OCR candidate must itself match a reading, be
            # unique, and not displace an independently recognized letter.
            options = {
                x["text"]
                for f in row["forms"]
                if primary[f["font"]] == f["variant"]
                for x in votes[f["font"], f["variant"], row["code"]]
                if x["pinyin"] in row["readings"]
                and x["text"] != old
                and in_hanzi(x["text"])
                and not unique[x["text"]]
            }
        else:
            options = {
                x["simplified"]
                for f in row["forms"]
                if primary[f["font"]] == f["variant"]
                for x in votes[f["font"], f["variant"], row["code"]]
                if x["text"] == old
                and in_hanzi(x["simplified"])
                and not unique[x["simplified"]]
            }
        if len(options) == 1:
            option = next(iter(options))
            remap(row, option, "repertoire-candidate")
            unique[option] += 1
            result["applied"] += 1
    return result


def secondary(item, primary, votes):
    """Record independent readings from a parallel bank, never silently swap it in."""
    other = [
        x
        for a in item["forms"]
        if primary[a["font"]] != a["variant"]
        for x in votes[a["font"], a["variant"], item["code"]]
    ]
    if not other:
        return
    readings = Counter(x["simplified"] for x in other)
    item["parallelReading"] = readings.most_common(1)[0][0]
    if (
        item["text"] != item["parallelReading"]
        and item["status"] == "disputed"
        and item["parallelReading"] in item.get("alternatives", [])
        and len(readings) == 1
        and len(other) >= 2
        and item["votes"] <= len(other)
    ):
        remap(item, item["parallelReading"], "parallel-candidate")


def strokes(rows, contexts, fonts, primary):
    """Use run structure to distinguish a repeated dash from a numeral.

    Require two distinct codes with OCR readings of one, and evidence of
    a horizontal line in each. Avoid learning substitutions from prose.
    """
    counts = Counter()
    doubled = Counter()
    for first, codes in contexts:
        counts.update((first, c) for c in codes)
        doubled.update((first, x) for x, y in zip(codes, codes[1:]) if x == y)
    for first, group in groups(rows):
        lines = []
        for d in group:
            if d["text"] != "一" or d.get("readings"):
                continue
            for form in d["forms"]:
                f = fonts[form["font"]]
                if primary[form["font"]] != form["variant"]:
                    continue
                raw = int(form["bitmap"], 16)
                n = f.size
                if raw.bit_count() >= n // 2 and any(
                    raw == (raw & (((1 << n) - 1) << (n * k)))
                    for k in range(n // 3, 2 * n // 3)
                ):
                    lines.append(d)
                    break
        if len(lines) < 2 or not any(
            counts[first, x["code"]] >= 8
            and doubled[first, x["code"]] * 10 < counts[first, x["code"]]
            for x in lines
        ):
            continue
        for d in lines:
            q = first, d["code"]
            if doubled[q] >= 4 and 3 * doubled[q] > counts[q]:
                remap(d, "—", "punctuation-candidate")
