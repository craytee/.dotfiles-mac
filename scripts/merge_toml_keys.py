"""Set the keys of OWNED in DEST, keeping every other line of DEST as it is.

Usage: merge_toml_keys.py OWNED DEST [--check]

OWNED holds single-line `key = value` entries, top-level or under [table]
headers. The app that owns DEST keeps writing its own keys there; this sets
only ours, so running it again changes nothing. --check exits 1 when DEST
differs from the merge instead of writing it. Python 3.9 stdlib (stock macOS).
"""

from __future__ import annotations

import os
import re
import sys
import tempfile
from pathlib import Path

HEADER_RE = re.compile(r"^\s*\[\[?\s*(.+?)\s*\]\]?\s*(#.*)?$")
KEY_RE = re.compile(r"""^\s*("[^"]*"|'[^']*'|[A-Za-z0-9_-]+)\s*=\s*(.*)$""")


def unquote(key: str) -> str:
    return key[1:-1] if key[:1] in "\"'" else key


def opens_multiline(value: str) -> bool:
    v = value.strip()
    if v.startswith(('"""', "'''")):
        return v.count(v[:3]) < 2
    return v.startswith("[") and v.count("[") > v.count("]")


def sections(text: str) -> list[tuple[str | None, list[str]]]:
    out: list[tuple[str | None, list[str]]] = [(None, [])]
    pending = ""
    for line in text.splitlines():
        if pending:
            pending += "\n" + line
            if not opens_multiline(pending):
                pending = ""
            out[-1][1].append(line)
            continue
        key = KEY_RE.match(line)
        header = None if key else HEADER_RE.match(line)
        if header:
            out.append((re.sub(r"\s+", "", header.group(1)), [line]))
            continue
        if key and opens_multiline(key.group(2)):
            pending = key.group(2)
        out[-1][1].append(line)
    return out


def owned_entries(text: str) -> list[tuple[str | None, str, str]]:
    entries = []
    for name, lines in sections(text):
        for line in lines[1:] if name else lines:
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            m = KEY_RE.match(line)
            if not m or opens_multiline(m.group(2)):
                raise ValueError(f"owned file needs single-line `key = value` entries: {line!r}")
            entries.append((name, unquote(m.group(1)), line.strip()))
    return entries


def strip_section_keys(lines: list[str], keys: set[str], sec_name: str | None) -> list[str]:
    kept = []
    for line in lines:
        m = KEY_RE.match(line)
        key = unquote(m.group(1)) if m else None
        if m and key in keys:
            if opens_multiline(m.group(2)):
                raise ValueError(f"cannot replace multi-line value of {key!r} in [{sec_name}]")
            continue
        kept.append(line)
    return kept


def remove_owned_keys(
    secs: list[tuple[str | None, list[str]]],
    entries: list[tuple[str | None, str, str]],
) -> None:
    by_section: dict[str | None, set[str]] = {}
    for name, key, _ in entries:
        by_section.setdefault(name, set()).add(key)
    for sec_name, lines in secs:
        keys = by_section.get(sec_name)
        if keys:
            lines[:] = strip_section_keys(lines, keys, sec_name)


def insert_owned_entries(
    secs: list[tuple[str | None, list[str]]],
    entries: list[tuple[str | None, str, str]],
) -> None:
    by_name: dict[str | None, list[str]] = {}
    for sec_name, lines in secs:
        by_name.setdefault(sec_name, lines)
    for name, _, line in entries:
        target = by_name.get(name)
        if target is None:
            target = [f"[{name}]"]
            secs.append((name, target))
            by_name[name] = target
        end = len(target)
        while end > (1 if name else 0) and not target[end - 1].strip():
            end -= 1
        target.insert(end, line)


def merge(owned_text: str, dest_text: str) -> str:
    entries = owned_entries(owned_text)
    secs = sections(dest_text)
    remove_owned_keys(secs, entries)
    insert_owned_entries(secs, entries)
    chunks = []
    for _, lines in secs:
        while lines and not lines[-1].strip():
            lines.pop()
        if lines:
            chunks.append("\n".join(lines))
    merged = "\n\n".join(chunks) + "\n"
    try:
        import tomllib
    except ModuleNotFoundError:
        return merged
    tomllib.loads(merged)
    return merged


def main(argv: list[str]) -> int:
    if len(argv) not in (3, 4) or (len(argv) == 4 and argv[3] != "--check"):
        print(__doc__.strip().splitlines()[2], file=sys.stderr)
        return 2
    owned, dest = Path(argv[1]), Path(argv[2])
    current = dest.read_text() if dest.exists() else ""
    merged = merge(owned.read_text(), current)
    if len(argv) == 4:
        return 0 if merged == current else 1
    if merged != current:
        dest.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=dest.parent, prefix=f".{dest.name}.")
        with os.fdopen(fd, "w") as f:
            f.write(merged)
        if dest.exists():
            os.chmod(tmp, dest.stat().st_mode & 0o777)
        os.replace(tmp, dest)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
