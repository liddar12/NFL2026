import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { classifyLayout, segmentGeometry } from '../../app/duo.js';

// Exercise the real pre-paint reader, including browsers that deny access
// to the storage property itself. No layout engine is needed when off.
const script = readFileSync(new URL('../../app/display.js', import.meta.url), 'utf8');
const defaults = { mode: 'off', posture: 'auto' };
function read(value) {
  const localStorage = { getItem(key) {
    assert.equal(key, 'nfl2026.display.duo.v1');
    return value;
  } };
  return { ...runInNewContext(script + '\ndisplayOptions.readSettings()', {
    document: { documentElement: {} },
    get localStorage() {
      if (value instanceof Error) throw value;
      return localStorage;
    },
  }) };
}

test('Duo preferences accept only the versioned mode and posture values', () => {
  for (const mode of ['off', 'auto']) {
    for (const posture of ['auto', 'closed', 'open', 'book', 'tabletop']) {
      const pair = { mode, posture };
      assert.deepEqual(read(JSON.stringify(pair)), pair);
    }
  }
});

test('missing, corrupt, incomplete or blocked storage starts in standard mode', () => {
  for (const value of [null, '', 'not json', 'true', '[]', '{}', 'null', '{"mode":"auto"}',
    '{"mode":"auto","posture":null}', '{"mode":true,"posture":"open"}',
    '{"mode":"auto","posture":"folded"}', '{"mode":"auto","posture":"auto","unknown":1}',
    new Error('Storage disabled')]) {
    assert.deepEqual(read(value), defaults);
  }
});

test('size fallback covers the Duo displays, Split View and breakpoints', () => {
  for (const [width, height, expected] of [
    [382, 580, 'closed'], [594, 368, 'closed'], [385, 571, 'closed'],
    [669, 867, 'open'], [951, 585, 'open'], [639, 850, 'closed'],
    [640, 850, 'open'], [899, 950, 'open'], [899, 585, 'closed'], [900, 585, 'open'],
  ]) assert.equal(classifyLayout({ width, height }), expected, width + '×' + height);
});

const book = [{ x: 510, y: 0, width: 441, height: 585 }, { x: 0, y: 0, width: 441, height: 585 }];
const table = [{ top: 0, bottom: 270, left: 0, right: 951 }, { top: 315, bottom: 585, left: 0, right: 951 }];

test('segments in either order and media-query counts identify the fold axis', () => {
  const viewport = { width: 951, height: 585 };
  assert.deepEqual(segmentGeometry(book), { state: 'book', start: 441, end: 510 });
  assert.deepEqual(segmentGeometry(table), { state: 'tabletop', start: 270, end: 315 });
  for (const [options, expected] of [
    [{ segments: book }, 'book'], [{ segments: table }, 'tabletop'],
    [{ horizontal: 2 }, 'book'], [{ vertical: 2 }, 'tabletop'],
    [{ segments: [] }, 'open'], [{ segments: [null, {}] }, 'open'],
    [{ segments: [book[0], book[0]] }, 'open'],
  ]) assert.equal(classifyLayout({ ...viewport, ...options }), expected);
});

test('manual posture wins over viewport, segments and preview media queries', () => {
  for (const posture of ['closed', 'open', 'book', 'tabletop']) {
    for (const segments of [book, table]) {
      assert.equal(classifyLayout({ posture, width: 382, height: 580, segments, horizontal: 2 }), posture);
    }
  }
});
