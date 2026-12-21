"""Strict inclusive-frame runs. Only the first pad is present in these witnesses."""

import hashlib
import re
from pathlib import Path

PAD = {"B": 1, "A": 2, "S": 8, "U": 16, "D": 32, "L": 64, "R": 128, "C": 256}


def mask(key):
    if type(key) is int:
        if key < 0 or key & ~507:
            raise ValueError("Bad pad mask")
        return key
    if (
        not isinstance(key, str)
        or len(set(key)) != len(key)
        or any(k not in PAD for k in key)
    ):
        raise ValueError("Bad key sequence")
    return sum(PAD[k] for k in key)


def keys(m):
    return "".join(k for k, v in PAD.items() if mask(m) & v)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def file_digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as source:
        for piece in iter(lambda: source.read(1 << 20), b""):
            h.update(piece)
    return h.hexdigest()


def rows(path):
    with Path(path).open("rb") as f:
        prev = 0
        while True:
            line = f.readline(48)
            if not line:
                break
            if not re.fullmatch(
                rb"[1-9][0-9]{0,9},[1-9][0-9]{0,9},(?:0|[1-9][0-9]{0,2})\r?\n", line
            ):
                raise ValueError(f"Invalid run at frame {prev + 1}")
            start, end, k = map(int, line.split(b","))
            if start != prev + 1 or end < start or end > 0xFFFFFFFF:
                raise ValueError(f"Frame range at {prev + 1}")
            yield start, end, mask(k)
            prev = end
        if not prev:
            raise ValueError("Empty movie")


def read_movie(path):
    for a, b, k in rows(path):
        yield k, b - a + 1


def span(path, start, end):
    if start < 1 or end < start:
        raise ValueError("Invalid interval")
    for a, b, k in rows(path):
        if b < start:
            continue
        yield max(start, a), min(b, end), k
        if b >= end:
            return
    raise ValueError("Movie shorter than requested interval")


def first_change(left, right):
    """First divergent input frame, irrespective of run-length encoding."""
    i = j = 0
    while i < len(left) and j < len(right):
        a, b, k = left[i]
        c, d, other = right[j]
        if k != other:
            return max(a, c)
        i += int(b <= d)
        j += int(d <= b)
    return min(left[-1][1], right[-1][1]) + 1
