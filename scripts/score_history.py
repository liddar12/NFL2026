"""Canonical JSON for season-long MY and anytime TD score histories.

Keep a complete card on one line so weekly additions stay diffable without
the per-field indentation that pushes these two files past GitHub's limit.
"""

import json
import os
import stat
import tempfile
from pathlib import Path


def _encode(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(",", ":"))


def lines(doc):
    """Preserve the producer's field order, every card, and the final newline."""
    if not isinstance(doc.get("cards"), list):
        raise ValueError("score history must include a cards array")
    yield "{\n"
    for index, (key, value) in enumerate(doc.items()):
        if not isinstance(key, str):
            raise ValueError("score history fields must have string names")
        if index:
            yield ",\n"
        yield "  " + _encode(key) + ": "
        if key == "cards" and value:
            yield "[\n"
            for row, card in enumerate(value):
                if row:
                    yield ",\n"
                yield "    " + _encode(card)
            yield "\n  ]"
        else:
            yield _encode(value)
    yield "\n}\n"


def write_history(doc, path):
    """A failed encode must leave the last publishable history intact."""
    target = Path(path)
    mode = stat.S_IMODE(target.stat().st_mode) if target.exists() else 0o644
    temp = tempfile.NamedTemporaryFile(dir=target.parent, mode="w", encoding="ascii",
                                       newline="\n", delete=False)
    try:
        with temp:
            temp.writelines(lines(doc))
        os.chmod(temp.name, mode)
        os.replace(temp.name, target)
    except BaseException:
        Path(temp.name).unlink(missing_ok=True)
        raise
