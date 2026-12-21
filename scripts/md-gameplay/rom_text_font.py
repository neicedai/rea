"""Match glyph indexing in a cartridge to measured bitmap layouts.

Discovery returns hypotheses with file offsets and rendering sites. It never
consults a game catalogue or an OCR reading to decide where the data is.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from math import isqrt
import re

from rom_text_prefix import number

# Sample before expanding any font; keep only tables with distinct masks.
SAMPLE = 112
MAX_FONTS = 32
MAX_GLYPHS = 16384


def word(b, p):
    return number(b, p, 2)


def lea(b, p):
    ins = word(b, p)
    if ins & 0xF1FF == 0x41F9:
        address = number(b, p + 2, 4)
        if 0 <= address < len(b):
            return (ins >> 9) & 7, address


def shift(ins):
    if ins & 0xF1F8 in (0xE148, 0xE188):
        return (ins >> 9) & 7 or 8


def select_tables(b, start, end, cursor):
    rows = []
    for pc in range(max(0, start), min(len(b) - 5, end), 2):
        reg = lea(b, pc)
        if reg and reg[0] == cursor:
            rows.append((pc, reg[1]))
    if len(rows) > 1:
        # Alternatives must be assignments to the same cursor separated
        # by a short conditional path that rejoins just after the second.
        pairs = [
            (p, q)
            for p, q in zip(rows, rows[1:])
            if p[0] + 6 <= q[0] - 2
            and b[q[0] - 2] in range(0x62, 0x70)
            and b[q[0] - 1] == 6
        ]
        if len(pairs) == 1:
            return list(pairs[0])
        return []
    return rows


def low_byte(b, p, reg):
    """Detect captured high octet XOR low octet with guarded exceptions."""
    shift_read = None
    for q in range(max(0, p - 60), p - 2, 2):
        if (
            shift(word(b, q)) == 8
            and word(b, q) & 7 == reg
            and word(b, q + 2) & 0xFFF8 == 0x1018 + (reg << 9)
        ):
            shift_read = q
    if shift_read is None:
        return
    q = shift_read
    keep = word(b, q - 2)
    if keep & 0xF1FF != 0x1000 + reg:
        return dict(kind="plain", read=q + 2)
    temp = keep >> 9 & 7
    if temp == reg:
        return dict(kind="plain", read=q + 2)
    for ins in range(q + 4, p, 2):
        if (
            word(b, ins) != 0xB100 + (reg << 9) + temp
            or word(b, p - 2) != 0x1000 + (reg << 9) + temp
        ):
            continue
        exceptions = []
        for t in range(ins + 2, p - 4, 2):
            if (
                word(b, t) == 0xC00 + temp
                and b[t + 4] == 0x67
                and t + 6 + b[t + 5] == p
            ):
                exceptions.append(b[t + 3])
        return dict(
            kind="xor-high", read=q + 2, operation=ins, exceptResults=exceptions
        )


def mul_sites(b):
    for match in re.finditer(
        rb"\x04[\x40-\x47]..[\xc0\xc2\xc4\xc6\xc8\xca\xcc\xce]\xfc..", b, re.S
    ):
        p = match.start()
        reg = b[p + 1] & 7
        first = word(b, p + 2)
        stride = word(b, p + 6)
        if p & 1 or b[p + 4] != 0xC0 + (reg << 1) or not 8 <= stride <= 128:
            continue
        for t in range(p + 8, min(p + 32, len(b) - 1), 2):
            add = word(b, t)
            if add & 0xF1FF != 0xD1C0 + reg:
                continue
            cursor = (add >> 9) & 7
            tables = select_tables(b, p + 8, t, cursor) or select_tables(
                b, p - 80, p, cursor
            )
            trans = low_byte(b, p, reg)
            if trans is None and word(b, p - 2) & 0xFFF8 == 0x3018 + (reg << 9):
                trans = dict(kind="plain", read=p - 2)
            if tables and trans and first > 255:
                yield p, first, stride, tables, trans
            break


def shift_sites(b):
    """Double-byte reader -> mask -> scale -> indexed bitmap address."""
    for m in re.finditer(rb"\x0c[\x00-\x07]\0.\x65.", b, re.S):
        p = m.start()
        r = b[p + 1]
        if p & 1 or p + 16 > len(b) or not b[p + 3]:
            continue
        if not (
            shift(word(b, p + 6)) == 8
            and b[p + 7] & 7 == r
            and word(b, p + 8) & 0xFFF8 == 0x1018 + (r << 9)
            and word(b, p + 10) == 0x240 + r
        ):
            continue
        mask = word(b, p + 12)
        if mask & (mask + 1) or mask < 255:
            continue
        first = b[p + 3] << 8
        if first & mask:
            continue
        end = min(p + 6 + b[p + 5], len(b) - 1)
        for t in range(p + 14, end, 2):
            n = shift(word(b, t))
            dest = b[t + 1] & 7
            if (
                not n
                or not 3 <= n <= 7
                or (r != dest and word(b, t - 2) != 0x3000 + (dest << 9) + r)
            ):
                continue
            for u in range(t + 2, end, 2):
                add = word(b, u)
                if add & 0xF1FF != 0xD1C0 + dest:
                    continue
                tables = select_tables(b, t + 2, u, (add >> 9) & 7)
                if tables:
                    yield (
                        p,
                        first,
                        1 << n,
                        tables,
                        dict(kind="mask", read=p + 8, mask=mask),
                    )


def romanization(b):
    """Length-prefixed ASCII reading -> (code,run length) tuples.

    Retain overlapping ranges for polyphonic characters. Accept only clusters
    with many distinct readings and contiguous coverage of the same alphabet.
    """
    pattern = rb"(?=([\x05-\xff])([\x01-\x0a])([A-Za-z]{1,10})(?=[\x80-\xff]))"
    chunks = []
    group = []
    last = -1
    for m in re.finditer(pattern, b):
        p = m.start()
        size = b[p]
        chars = b[p + 1]
        begin = p + 2 + chars
        if (
            len(m[3]) != chars
            or p + size > len(b)
            or size < chars + 5
            or (size - 2 - chars) % 3
        ):
            continue
        if p != last and not (
            last >= 0 and last < p <= last + 8 and not any(b[last:p])
        ):
            if len(group) >= 8:
                chunks.append(group)
            group = []
        group.append((p, m[3].decode("ascii").upper(), begin, p + size))
        last = p + size
        if len(group) > 4096 or len(chunks) > 256:
            break
    if len(group) >= 8:
        chunks.append(group)
    for rows in chunks:
        codes = defaultdict(set)
        total = 0
        for pc, name, a, e in rows:
            for j in range(a, e, 3):
                count = b[j + 2]
                start = word(b, j)
                if start < 256 or not count or start + count > 65536:
                    break
                total += count
                if total > MAX_GLYPHS * 2:
                    break
                for v in range(start, start + count):
                    codes[v].add(name)
            else:
                continue
            break
        else:
            if (
                len(codes) >= 64
                and len({r[1] for r in rows}) >= 8
                and len(codes) * 10 >= (max(codes) - min(codes) + 1) * 9
            ):
                yield (
                    dict(
                        start=rows[0][0],
                        end=rows[-1][-1],
                        entries=len(rows),
                        first=min(codes),
                        count=len(codes),
                    ),
                    dict(codes),
                )


@dataclass
class Font:
    first: int
    stride: int
    size: int
    tables: tuple
    layout: str
    transform: dict
    sources: list
    count: int
    scores: dict
    evidence: str
    readings: dict = field(default_factory=dict)
    aliases: list = field(default_factory=list)
    reading_table: dict | None = None

    def code(self, x, y):
        t = self.transform
        if t["kind"] == "xor-high":
            new = x ^ y
            if new not in t["exceptResults"]:
                y = new
        val = x * 256 + y
        if t["kind"] == "mask":
            val = self.first + (val & t["mask"])
        return val

    def contains(self, v):
        return self.first <= v < self.first + self.count

    def pixels(self, b, code, variant=0):
        if not self.contains(code):
            raise ValueError("字码超出已识别范围")
        p = self.tables[variant] + (code - self.first) * self.stride
        return unpack(b[p : p + self.stride], self.size, self.layout)

    def describe(self):
        return dict(
            first=self.first,
            stride=self.stride,
            size=self.size,
            tables=list(self.tables),
            layout=self.layout,
            lowByte=self.transform,
            sources=self.sources,
            count=self.count,
            layoutScores=self.scores,
            extentEvidence=self.evidence,
            aliases=self.aliases,
            readingTable=self.reading_table,
        )


def unpack(raw, n, style):
    if style == "tile-row":
        w = n // 8
        raw = bytes(
            raw[(y // 8 * w + x) * 8 + y % 8] for y in range(n) for x in range(w)
        )
    elif style == "tile-column":
        w = n // 8
        raw = bytes(raw[x * n + y] for y in range(n) for x in range(w))
    elif style.startswith("invert-"):
        period, offset = map(int, style[7:].split("-"))
        raw = bytes(v ^ 255 if i % period == offset else v for i, v in enumerate(raw))
    skip = len(raw) * 8 - n * n
    bits = int.from_bytes(raw, "big")
    if style == "pad-tail":
        bits >>= skip
    mask = (1 << (n * n)) - 1
    if style == "width-word":
        bits &= (1 << (n * n - 16)) - 1
    return bits & mask


def propose(b, addr, stride, *, width_word=False):
    n = isqrt(stride * 8)
    if not 8 <= n <= 32 or stride * 8 - n * n >= 8:
        return
    sample = [
        b[p : p + stride]
        for p in range(addr, min(len(b) - stride + 1, addr + stride * SAMPLE), stride)
    ]
    if len(set(sample)) < min(32, len(sample) // 2) or len(sample) < 16:
        return
    layouts = ["packed"]
    if width_word:
        layouts = ["width-word"]
    elif stride * 8 != n * n:
        layouts = ["pad-head", "pad-tail"]
    elif n > 8 and not n % 8:
        layouts += ["tile-row", "tile-column"]
    else:
        # Inverted octets are selected by lane bias, not a fixed period.
        for period in range(2, min(9, stride + 1)):
            if stride % period:
                continue
            ratios = [
                sum(c.bit_count() for record in sample for c in record[j::period])
                / (len(sample) * stride * 8 / period)
                for j in range(period)
            ]
            for j, r in enumerate(ratios):
                if r > 0.55 and r - min(ratios) > 0.22:
                    layouts.append(f"invert-{period}-{j}")
    scores = {}
    for name in layouts:
        shapes = [unpack(row, n, name) for row in sample]
        total = len(shapes)
        fill = sum(x.bit_count() for x in shapes) / (total * n * n)
        if not 0.04 <= fill <= 0.58:
            continue
        margin = sum(
            (
                (g & ((1 << n) - 1)).bit_count()
                + (g >> (n * (n - 1))).bit_count()
                + sum(
                    ((g >> j) & 1) + ((g >> (j + n - 1)) & 1)
                    for j in range(0, n * n, n)
                )
            )
            for g in shapes
        )
        score = (4 * n * total * fill - margin) / (4 * n * total)
        if name == "pad-head" and not any(
            r[0] >> (8 - (stride * 8 - n * n)) for r in sample
        ):
            score += 0.25
        elif name == "pad-tail" and not any(
            r[-1] & ((1 << (stride * 8 - n * n)) - 1) for r in sample
        ):
            score += 0.25
        scores[name] = round(score, 5)
    if scores:
        top = max(scores, key=scores.get)
        if scores[top] > 0.025:
            return n, top, scores


def siblings(b):
    """A variable-width word-prefixed font accessed via a shifted index.

    The data register carrying the high-byte check must feed the scale.
    Validate the address, cell header and occupancy as separate facts.
    """
    for m in re.finditer(
        rb"[\xe1\xe3\xe5\xe7\xe9\xeb\xed\xef][\x88-\x8f][\x20\x22\x24\x26\x28\x2a\x2c]\x79....",
        b,
        re.S,
    ):
        p = m.start()
        stride = 1 << shift(word(b, p))
        if p & 1 or not 16 <= stride <= 128:
            continue
        r = b[p + 1] & 7
        ptr = number(b, p + 4, 4)
        addr = number(b, ptr, 4)
        if not 0 <= addr <= len(b) - 32 * stride:
            continue
        n = isqrt(stride * 8)
        width = word(b, addr)
        if not 1 <= width <= n:
            continue
        for q in range(p - 40, p, 2):
            if q < 0 or word(b, q) != 0xC00 + r or b[q + 2] or not b[q + 3]:
                continue
            count = 0
            for x in range(
                addr, min(len(b) - stride + 1, addr + MAX_GLYPHS * stride), stride
            ):
                if word(b, x) != width:
                    break
                count += 1
            if count >= 32 and (layout := propose(b, addr, stride, width_word=True)):
                yield b[q + 3] << 8, p, ptr, addr, stride, count, layout


def parallel_extent(b, tables, stride, limit):
    """Shared glyphs recur at identical indices across alternative alphabets."""
    last = matches = 0
    left, right = tables
    for i in range(limit):
        a = left + stride * i
        z = right + stride * i
        same = b[a : a + stride] == b[z : z + stride]
        if same and len(set(b[a : a + stride])) >= 3:
            last = i + 1
            matches += 1
        if i - last > 128:
            break
    if last >= 32 and matches * 8 >= last:
        return last


def discover(b, issues):
    sources = {}
    for pc, first, stride, loads, formula in (*mul_sites(b), *shift_sites(b)):
        tables = tuple(t for site, t in loads)
        key = (first, stride, tables, formula["kind"])
        if key in sources:
            sources[key].sources.append(pc)
            continue
        if len(sources) >= MAX_FONTS:
            issues.append("font-candidate-budget")
            break
        choices = [propose(b, t, stride) for t in tables]
        if not choices or not all(choices) or len({c[0:2] for c in choices}) > 1:
            continue
        size, name, scores = choices[0]
        capacity = min(
            65536 - first,
            MAX_GLYPHS,
            (len(b) - max(tables)) // stride,
            formula.get("mask", 65535) + 1,
        )
        evidence = "measured-sample"
        count = min(capacity, SAMPLE)
        if len(tables) == 2:
            length = parallel_extent(b, tables, stride, capacity)
            if not length:
                continue
            count = length
            evidence = "last-aligned-bitmap"
        elif name in ("pad-head", "pad-tail"):
            pad = stride * 8 - size * size
            for i in range(count, capacity):
                x = tables[0] + stride * i
                if (
                    b[x] >> (8 - pad)
                    if name == "pad-head"
                    else b[x + stride - 1] & ((1 << pad) - 1)
                ):
                    break
                count += 1
            evidence = "constant-padding"
        sources[key] = Font(
            first, stride, size, tables, name, formula, [pc], count, scores, evidence
        )
    fonts = list(sources.values())
    for first, pc, ptr, addr, stride, count, (size, name, scores) in siblings(b):
        if len(fonts) >= MAX_FONTS:
            issues.append("font-candidate-budget")
            break
        if any(addr in font.tables for font in fonts) or count + first > 65536:
            continue
        if not any(f.first == first for f in fonts):
            continue
        fonts.append(
            Font(
                first,
                stride,
                size,
                (addr,),
                name,
                dict(kind="plain", pointer=ptr),
                [pc],
                count,
                scores,
                "cell-width-word",
            )
        )
    if fonts:
        for info, readings in romanization(b):
            for f in fonts:
                if f.first == info["first"] and max(readings) < f.first + f.count:
                    f.readings = readings
                    f.reading_table = info
    # Alternative dimensions associated with the same code range are
    # independent OCR witnesses. Keep the broadest layout as the default.
    return sorted(fonts, key=lambda f: (f.first, -f.count, f.stride))
