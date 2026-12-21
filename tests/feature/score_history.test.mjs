import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const python = (code) => execFileSync('python3', ['-c', code], {cwd: root, encoding: 'utf8'});

test('score history keeps field order, duplicates, null grades and one line per card', () => {
  const raw = python(String.raw`
from scripts.score_history import lines
card = {"z": "García\n\"WR\"", "a": [False, None, 0.25]}
print("".join(lines({"season": 2026, "cards": [card, card], "skipped": None})), end="")
`);
  const row = String.raw`    {"z":"Garc\u00eda\n\"WR\"","a":[false,null,0.25]}`;
  assert.equal(raw, ['{', '  "season": 2026,', '  "cards": [', row + ',', row,
    '  ],', '  "skipped": null', '}', ''].join('\n'));
  assert.equal(JSON.parse(raw).cards.length, 2);
});

test('a new grade changes only its card, even across repeated refreshes', () => {
  python(`
from scripts.resolve_my_cards import write
from scripts.score_history import lines
from pathlib import Path
from tempfile import TemporaryDirectory
with TemporaryDirectory() as folder:
    file = Path(folder) / "scores.json"
    write({"cards": [], "skipped": "pending"}, file)
    assert '"cards": [],' in file.read_text()
    doc = {"cards": [{"id": n, "legs": [{"hit": None}]} for n in range(1000)]}
    write(doc, file)
    before = file.read_bytes().splitlines()
    doc["cards"][404]["legs"][0]["hit"] = True
    write(doc, file)
    updated = file.read_bytes()
    after = updated.splitlines()
    assert len(before) == len(after) and sum(a != b for a,b in zip(before, after)) == 1
    write(doc, file)
    assert file.read_bytes() == updated == "".join(lines(doc)).encode("ascii")
`);
});

test('a failed refresh leaves the last complete score file and no partial output', () => {
  python(`
from pathlib import Path
from tempfile import TemporaryDirectory
from scripts.score_history import write_history
with TemporaryDirectory() as folder:
    file = Path(folder) / "scores.json"
    write_history({"cards": [{"hit": True}]}, file)
    before = file.read_bytes()
    for doc in ({}, {"cards": None}, {"cards": [], 2: True},
                {"cards": [{"hit": False}, {"prob": float("nan")}]},
                {"cards": [{"hit": set()}]}):
        try:
            write_history(doc, file)
        except (ValueError, TypeError):
            pass
        else:
            raise AssertionError("accepted invalid input")
        assert list(file.parent.iterdir()) == [file] and file.read_bytes() == before
`);
});

test('both published score files fit the GitHub per-file limit', () => {
  for (const file of ['my_card_scores.json', 'atd_card_scores.json']) {
    const bytes = statSync(new URL('../../data/' + file, import.meta.url)).size;
    assert.ok(bytes < 100 * 1024 * 1024, file + ' is too large for GitHub');
  }
});
