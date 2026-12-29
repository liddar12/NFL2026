/* Optional Duo controller. No routing, data requests or platform detection by name. */
import { watchView } from './duo-panes.js';

const postures = ['closed', 'open', 'book', 'tabletop'];

// DOMRect on shipping runtimes, plain rectangles in previews and tests.
export function segmentGeometry(segments) {
  if (segments?.length !== 2 || !segments[0] || !segments[1]) return null;
  const [a, b] = Array.from(segments, rect => {
    const x = rect.left ?? rect.x, y = rect.top ?? rect.y;
    return { x, y, right: rect.right ?? x + rect.width, bottom: rect.bottom ?? y + rect.height };
  });
  const [left, right] = a.x < b.x ? [a, b] : [b, a];
  const [top, bottom] = a.y < b.y ? [a, b] : [b, a];
  if (left.right > left.x && left.right <= right.x && right.right > right.x)
    return { state: 'book', start: left.right, end: right.x };
  if (top.bottom > top.y && top.bottom <= bottom.y && bottom.bottom > bottom.y)
    return { state: 'tabletop', start: top.bottom, end: bottom.y };
  return null;
}

export function classifyLayout({ width, height, posture = 'auto', segments, horizontal = 1, vertical = 1 }) {
  if (postures.includes(posture)) return posture;
  const geometry = segmentGeometry(segments);
  if (geometry) return geometry.state;
  if (horizontal === 2) return 'book';
  if (vertical === 2) return 'tabletop';
  return width >= 900 || (width >= 640 && height >= width) ? 'open' : 'closed';
}

function optional(read) {
  try { return read(); } catch { return undefined; }
}

export function startDuo(initial, onStatus, interactive = false) {
  const root = document.documentElement;
  const horizontal = window.matchMedia('(horizontal-viewport-segments: 2)');
  const vertical = window.matchMedia('(vertical-viewport-segments: 2)');
  const folded = window.matchMedia('(device-posture: folded)');
  const events = new AbortController();
  let posture = initial;
  let previous = interactive ? 'off' : undefined;
  let view, sizes, frame;

  function announce(text) {
    const live = document.getElementById('announce');
    if (live) live.textContent = text;
  }

  function measure() {
    const segments = optional(() => window.viewport?.segments);
    const width = window.innerWidth;
    const height = window.innerHeight;
    const state = classifyLayout({ width, height, posture, segments,
      horizontal: horizontal.matches ? 2 : 1, vertical: vertical.matches ? 2 : 1 });
    const geometry = segmentGeometry(segments);
    const rows = state === 'tabletop';
    const middle = (rows ? height : width) / 2;
    const useGeometry = geometry?.state === state;
    // Leave room for the crease even when the reported segments touch.
    const start = useGeometry ? Math.min(geometry.start, middle - 16) : middle - 16;
    const end = useGeometry ? Math.max(geometry.end, middle + 16) : middle + 16;
    const styles = getComputedStyle(root);
    const inset = side => parseFloat(styles.getPropertyValue('--safe-' + side)) || 0;
    const rail = state === 'open' && width > height && start - inset('left') >= 376;
    const fits = start - inset('left') - (rail ? 76 : 0) >= 300 && width - end - inset('right') >= 300;
    const split = rows ? 'rows' : state === 'closed' ? 'single' : fits ? 'columns' : 'stack';

    // Applying the single-column CSS removes the individual scroll boxes.
    // Record their offsets before either the attribute or the rail changes.
    if (root.dataset.duoSplit !== split) view?.capture();
    root.dataset.duoState = state;
    root.dataset.duoSplit = split;
    root.toggleAttribute('data-duo-rail', rail && fits);
    for (const [name, value] of [['start', start], ['end', end]]) {
      if (useGeometry) root.style.setProperty('--duo-' + name, value + 'px');
      else root.style.removeProperty('--duo-' + name);
    }
    if (rows && view) {
      root.style.setProperty('--duo-top', document.getElementById('view').getBoundingClientRect().top + 'px');
    }
    view?.setLayout(split);
    if (state !== previous) {
      if (previous !== undefined) announce('Duo layout changed to ' + state + '.');
      previous = state;
      onStatus();
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; measure(); });
  }

  const listen = (target, type) => target?.addEventListener?.(type, schedule, { signal: events.signal });
  listen(window, 'resize');
  listen(window, 'orientationchange');
  listen(window.visualViewport, 'resize');
  listen(optional(() => navigator.devicePosture), 'change');
  for (const query of [horizontal, vertical, folded]) listen(query, 'change');

  function mount() {
    view = watchView(document.querySelector('.app'));
    if (typeof ResizeObserver === 'function') {
      sizes = new ResizeObserver(schedule);
      for (const selector of ['.topbar', '#health', '.app']) sizes.observe(document.querySelector(selector));
    }
    measure();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true, signal: events.signal });
  } else mount();

  return {
    update(next) { posture = next; measure(); },
    destroy() {
      events.abort();
      sizes?.disconnect();
      cancelAnimationFrame(frame);
      view?.destroy();
      delete root.dataset.duoSplit;
      delete root.dataset.duoRail;
      for (const key of ['start', 'end', 'top']) root.style.removeProperty('--duo-' + key);
      announce('Standard layout. Duo off.');
    },
  };
}
