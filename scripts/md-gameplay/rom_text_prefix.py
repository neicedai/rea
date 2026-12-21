"""Find indexed, length-framed text and previous-symbol prefix codes.

No alphabet is assumed. A table of relative tree offsets is structural only
if each full binary tree accounts exactly for the gap after the preceding
one, including a distinct octet for each leaf. Decode again from a fresh
context at each string. A plausible header alone never licenses a decode.
"""

from collections import Counter
from dataclasses import dataclass
import re

# Bound work and retained output even for overlapping, attacker-supplied indices.
MAX_FRAMES = 65536
MAX_CANDIDATES = 65536
MAX_PLAIN = 8 << 20
MAX_SYMBOLS = 8192


def number(b, p, size, order="big"):
    if 0 <= p <= len(b) - size:
        return int.from_bytes(b[p : p + size], order)
    return -1


@dataclass
class TreeSet:
    offset: int
    base: int
    end: int
    order: str
    trees: dict
    nodes: int


def tree(b, p):
    """MSB-first, preorder. Non-negative indices point at branches.

    Use explicit unfinished nodes so a skewed tree cannot overflow the stack.
    The leaf in the first slot lives directly before the first bit.
    """
    stack = []
    nodes = []
    used = set()
    for i in range(min(511, (len(b) - p) * 8)):
        if not b[p + i // 8] & (128 >> (i % 8)):
            stack.append(None)
            continue
        q = p - 1 - len(used)
        if q < 0 or b[q] in used:
            return
        value = ~b[q]
        used.add(b[q])
        while stack and stack[-1] is not None:
            nodes.append((stack.pop(), value))
            value = len(nodes) - 1
        if stack:
            stack[-1] = value
        else:
            if len(used) > 256:
                return
            return q, p + i // 8 + 1, (value, nodes)


def codebooks(b, starts, order):
    """Probe backwards from independently detected banks.

    Offsets can omit unused contexts. The byte alphabet places an absolute
    upper bound on both the table and each tree, independent of the title.
    """
    # A codebook can contain at most 256*(256+64) bytes. The last
    # 16-bit offset further bounds the distance to the first record.
    remaining = 1_000_000
    # Every full tree begins with a relative offset in [1,256]. Seed
    # from runs of increasing adjacent offsets. Check a table only once.
    if not starts:
        return
    seen = set()
    for end in sorted(starts):
        for p in range(max(0, end - 65535 - 320 - 512), end - 8):
            if p in seen or b[p + (order == "little")] > 1:
                continue
            first = number(b, p, 2, order)
            if not 1 <= first <= 256:
                continue
            off = []
            prev = 0
            for j in range(p, min(end - 1, p + 512), 2):
                v = number(b, j, 2, order)
                if v != 65535:
                    if not 1 <= v - prev <= 320:
                        break
                    prev = v
                off.append(v)
                remaining -= 1
                if not remaining:
                    return
            if len(off) < 4:
                continue
            seen.add(p)
            for count in range(len(off), 3, -1):
                base = p + count * 2
                if off[count - 1] == 65535:
                    continue
                if not 1 <= end - base - off[count - 1] <= 64:
                    continue
                last = base
                trees = {}
                for ctx, v in enumerate(off[:count]):
                    if v == 65535:
                        continue
                    found = tree(b, base + v)
                    if not found or found[0] != last:
                        break
                    _, last, trees[ctx] = found
                else:
                    if last == end and len(trees) >= 4:
                        yield TreeSet(
                            p,
                            base,
                            end,
                            order,
                            trees,
                            sum(len(r[1]) for r in trees.values()),
                        )
                        break


def codes(trees):
    """Serialize the derived transition alphabet for an independent reader."""
    alphabets = {}
    for context, (root, nodes) in trees.items():
        alphabet = {}
        stack = [("", root)]
        while stack:
            bits, index = stack.pop()
            if index < 0:
                alphabet[bits] = ~index
            else:
                left, right = nodes[index]
                stack.extend([(bits + "1", right), (bits + "0", left)])
        alphabets[str(context)] = alphabet
    return alphabets


def decode(data, trees, seed):
    """Return consumed bits too. Do not pad a truncated stream with zeroes."""
    q = 0
    prev = seed
    out = bytearray()
    seen = set()
    for _ in range(MAX_SYMBOLS):
        t = trees.get(prev)
        if t is None:
            return
        index, nodes = t
        if index < 0:
            if prev in seen:
                return
            seen.add(prev)
        else:
            seen.clear()
        while index >= 0:
            if q >= 8 * len(data):
                return
            index = nodes[index][(data[q >> 3] >> (7 - (q & 7))) & 1]
            q += 1
        prev = ~index
        out.append(prev)
        if prev == seed:
            return bytes(out), q


def infer_seed(b, book, sample):
    votes = []
    for seed in book.trees:
        slack = []
        for p, end in sample:
            row = decode(b[p + 1 : end], book.trees, seed)
            if row is None:
                break
            slack.append(((end - p - 1) * 8 - row[1]) // 8)
            if slack[-1] > 1:
                break
        else:
            if len(set(slack)) == 1:
                votes.append((seed, slack[0]))
    if len(votes) == 1:
        return votes[0]


def frames(b, start, stop, skip, max_count):
    p = start
    for _ in range(max_count):
        if p >= stop or not b[p]:
            break
        q = p + b[p] + skip
        if q > stop or q <= p + 1:
            break
        yield p, q
        p = q


def directories(b, order, issues):
    """Consecutive absolute pointers, equal populations, exact boundary.

    The last block may be shorter. No guess about the number of records
    in a bank is made from its byte size.
    """
    width = 4
    ptr = rb"\0[\0-\x3f].." if order == "big" else rb"..[\0-\x3f]\0"
    pattern = rb"(?=(" + ptr + rb"){3})"
    candidates = 0
    work = 0
    current = {}
    for m in re.finditer(pattern, b, re.S):
        p = m.start()
        x, y, z = (number(b, p + i * width, width, order) for i in range(3))
        if (
            not 0 <= x < y < z < len(b)
            or min(y - x, z - y) < 8
            or not (b[x] and b[y] and b[z])
        ):
            continue
        candidates += 1
        if candidates > MAX_CANDIDATES or work > MAX_FRAMES * 16:
            issues.append("length-directory-budget")
            break
        for skip in (0, 1):
            key = p, skip
            if key in current:
                continue
            if max(y - x, z - y) > 256 * 256:
                continue
            one = list(frames(b, x, y, skip, 256))
            work += len(one)
            if len(one) < 4 or one[-1][1] != y:
                continue
            # A valid next block must either reach its successor or
            # form an independently terminated tail.
            count = len(one)
            blocks = [one]
            for j in range(p + 4, len(b) - 3, 4):
                pos = number(b, j, width, order)
                if not pos == blocks[-1][-1][1] or len(blocks) * count >= MAX_FRAMES:
                    break
                next_pos = number(b, j + width, width, order)
                end = min([t for t in (next_pos, p, len(b)) if t > pos], default=pos)
                rows = list(frames(b, pos, end, skip, count))
                work += len(rows)
                if not rows:
                    break
                blocks.append(rows)
                current[j, skip] = 1
                if len(rows) != count or work > MAX_FRAMES * 16:
                    break
            if len(blocks) >= 3 and len(blocks[1]) == count:
                yield p, skip, blocks


def discover(b, order, issues):
    emitted = 0
    for table, skip, blocks in directories(b, order, issues):
        cells = [row for g in blocks for row in g]
        if len(cells) > MAX_FRAMES - emitted:
            issues.append("framed-text-budget")
            break
        terminators = Counter(b[e - 1] for p, e in cells)
        term, occ = terminators.most_common(1)[0]
        start = cells[0][0]
        spec = dict(
            kind="byte-length",
            table=table,
            byteOrder=order,
            stride=len(blocks[0]),
            extra=skip,
            banks=[g[0][0] for g in blocks],
            start=start,
            end=cells[-1][1],
        )
        decoded = []
        if occ >= len(cells) * 0.95 and len(terminators) <= max(2, len(cells) // 20):
            # Require multiple distinct payloads. Tail padding remains raw.
            if len({b[p + 1 : q] for p, q in cells[:32]}) < 4:
                continue
            spec.update(terminator=term)
            for p, e in cells:
                q = e if b[e - 1] == term else b.find(bytes([term]), p + 1, e) + 1
                if q <= p or any(b[q:e]):
                    issues.append(f"missing-end:{p:x}")
                    break
                decoded.append((p, e, b[p + 1 : q], None))
        else:
            for book in codebooks(b, {start}, order):
                seed = infer_seed(b, book, cells[: min(24, len(cells))])
                if seed is None:
                    continue
                term, slack = seed
                spec.update(
                    kind="context-prefix",
                    terminator=term,
                    offsets=book.offset,
                    trees=book.base,
                    treeEnd=book.end,
                    contexts=len(book.trees),
                    branches=book.nodes,
                    bitOrder="msb",
                    leafOrder="reverse",
                    paddingOctets=slack,
                    codewords=codes(book.trees),
                )
                total = 0
                for p, e in cells:
                    answer = decode(b[p + 1 : e], book.trees, term)
                    if not answer or ((e - p - 1) * 8 - answer[1]) // 8 != slack:
                        issues.append(f"prefix-incomplete:{p:x}")
                        break
                    total += len(answer[0])
                    if total > MAX_PLAIN:
                        issues.append("prefix-output-budget")
                        break
                    decoded.append((p, e, *answer))
                break
        if decoded:
            emitted += len(decoded)
            spec["decoded"] = len(decoded)
            spec["examined"] = len(cells)
            yield spec, decoded
