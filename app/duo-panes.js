/* The router owns #view. Duo owns only the two scroll containers and a
 * compact index of the cards. Details, including delegated listeners, stay
 * inside the original list. A fold changes grid placement, never the route. */
const labels = {
  slate: ['Weeks and games', 'Game detail'],
  players: ['Filters and players', 'Player detail'],
  parlays: ['Scope and parlays', 'Parlay detail'],
  team: ['Team builder', 'Recommendations and summary'],
  lineup: ['Week and starting lineup', 'Start or sit, waivers and bench'],
  league: ['League and scoring', 'Roster and sync history'],
  grade: ['Grade a league', 'Grade pasted teams'],
  model: ['Model dashboard', 'Model details'],
  compare: ['First player', 'Second player and comparison'],
};

const cardSelector = '.card.game, .card.player, .card.parlay';

function make(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function region(node, pane, label) {
  if (pane) {
    node.dataset.duoPane = pane;
    node.setAttribute('role', 'region');
    node.setAttribute('aria-label', label);
    node.tabIndex = 0;
  } else {
    delete node.dataset.duoPane;
    for (const attr of ['role', 'aria-label', 'tabindex']) node.removeAttribute(attr);
  }
}

// Index only information already on the cards. No second feed, price
// calculation, projection, or grade. The detail card remains authoritative.
function describe(card) {
  const text = s => card.querySelector(s)?.textContent.trim();
  const join = parts => parts.filter(Boolean).join(' · ');
  if (card.dataset.gameId) {
    const teams = [...card.querySelectorAll('.team-ab')].map(el => el.textContent).join(' at ');
    const result = card.querySelector('.rv-dot')?.getAttribute('aria-label');
    return [teams, text('.g-time'), result || text('.ph--fav')];
  }
  if (card.dataset.gsis) {
    return [text('.p-name'), text('.p-pos'), text('.rv-chip') || text('.p-num')];
  }
  return [text('.p-head .lbl') || 'Parlay',
    join([text('.legcount'), text('.leg-nm')]), text('.rv-pchip') || card.querySelector('.pay')?.firstChild?.textContent];
}

function activeList(view) {
  return [...view.querySelectorAll('#slate-list, #players-list, #parlays-list, #atd-list, #mp-list')]
    .find(list => !list.closest('[hidden]'));
}

function identity(card) {
  return card.dataset.gameId || card.dataset.gsis || card.dataset.parlayId || card.dataset.mp
    || [...card.querySelectorAll('.leg-nm')].map(leg => leg.textContent).join('\n');
}

function cardIndex(view, controls, detail) {
  const choices = make('div', 'duo-choices');
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-label', 'Choose detail');
  controls.append(choices);
  const selected = new Map();
  let cards = [], list, previous, current;
  function select(index, fromList) {
    const card = cards[index];
    if (!card) return;
    if (current && current !== card) {
      current.removeAttribute('data-duo-current');
      choices.children[cards.indexOf(current)]?.setAttribute('aria-pressed', 'false');
    }
    current = card;
    selected.set(list.id, identity(card));
    current.setAttribute('data-duo-current', '');
    choices.children[index]?.setAttribute('aria-pressed', 'true');
    if (fromList) detail.scrollTop = 0;
  }

  choices.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.matches('.load-more')) {
      // The view delegates pagination to its own list. Leave that contract
      // in place, even though the visible control belongs with the choices.
      const next = cards.length;
      list.querySelector('.load-more')?.click();
      queueMicrotask(() => choices.children[next]?.focus());
    } else select(Number(button.dataset.index), true);
  };

  function remember(event) {
    const index = cards.indexOf(event.target.closest(cardSelector));
    if (index >= 0 && current !== cards[index]) select(index, false);
  }
  view.addEventListener('focusin', remember);
  view.addEventListener('click', remember, true);
  function refresh(split) {
    const host = activeList(view);
    const next = host ? [...host.children].filter(child => child.matches(cardSelector)) : [];
    const changed = list !== host || cards.length !== next.length || next.some((c, i) => c !== cards[i]);
    if (changed) {
      current?.removeAttribute('data-duo-current');
      list = host;
      cards = next;
      current = null;
      previous = null;
    }
    if (!cards.length) {
      if (choices.childElementCount) choices.replaceChildren();
      return;
    }
    const match = cards.findIndex(c => identity(c) === selected.get(list.id));
    const expanded = cards.findIndex(c => c.contains(document.activeElement)
      || c.querySelector('details[open], [aria-expanded="true"]'));
    const index = match >= 0 ? match : Math.max(0, expanded);
    if (split) {
      const rows = cards.map(describe);
      const more = host.querySelector(':scope > .load-more');
      const signature = JSON.stringify([rows, more?.textContent]);
      if (signature !== previous) {
        const focus = choices.contains(document.activeElement);
        previous = signature;
        choices.replaceChildren(...rows.map(([title, meta, value], i) => {
          const button = make('button', 'duo-row');
          button.type = 'button';
          button.dataset.index = String(i);
          button.setAttribute('aria-controls', detail.id);
          button.setAttribute('aria-pressed', 'false');
          const line = make('span', 'duo-row-text');
          line.append(make('strong', '', title), make('span', '', meta));
          button.append(line);
          if (value) button.append(make('span', 'duo-value', value));
          return button;
        }));
        if (more) choices.append(more.cloneNode(true));
        if (focus) choices.children[index].focus({ preventScroll: true });
      }
    }
    select(index, false);
  }

  return {
    refresh,
    destroy() {
      view.removeEventListener('focusin', remember);
      view.removeEventListener('click', remember, true);
      view.querySelectorAll('[data-duo-current]').forEach(node => node.removeAttribute('data-duo-current'));
      choices.remove();
    },
  };
}

function workspace(view, route) {
  const holder = make('div', 'duo-workspace');
  holder.dataset.section = route;
  const controls = make('div', 'duo-controls');
  const detail = make('div', 'duo-detail');
  detail.id = 'duo-detail';
  holder.append(controls, detail);
  const focus = document.activeElement;
  const nested = new Map();
  // A marker preserves the exact place of a nested column for Reset / Off.
  function move(column, target = detail) {
    if (!column) return;
    const marker = document.createComment('Duo column');
    column.before(marker);
    nested.set(column, marker);
    target.append(column);
  }

  // Keep the most-used filters and a few choices on screen together. These
  // are the original controls, so open disclosures, handlers and form values
  // survive a posture change and Reset can restore the standard view.
  function options(label, selector) {
    const nodes = [...controls.querySelectorAll(selector)];
    if (!nodes.length) return;
    const group = make('details', 'duo-options');
    group.append(make('summary', '', label));
    group.open = nodes.some(n => n.contains(focus) || n.matches('details[open]'));
    nodes[0].before(group);
    for (const node of nodes) move(node, group);
  }

  const children = [...view.children];
  const splitAt = {
    slate: '.rv-strip, #slate-list',
    players: '#players-list',
    parlays: '#portfolio-risk, .rv-strip, #parlays-list',
    lineup: '#lineup-body',
    compare: '.state',
  }[route];
  let boundary = splitAt ? children.findIndex(child => child.matches(splitAt)) : -1;
  if (route === 'model' || route === 'grade') boundary = Math.ceil(children.length / 2);
  children.forEach((child, i) => (boundary < 0 || i < boundary ? controls : detail).append(child));
  if (route === 'team') move(controls.querySelector('.team-col--side'));
  if (route === 'league') {
    const sections = controls.querySelectorAll('.lgv > section');
    for (const section of [...sections].slice(2)) move(section);
  }
  if (route === 'compare') {
    move(controls.querySelector('.cmp-col:last-child'));
    move(controls.querySelector('#cmp-mid'));
  }

  let search, tools;
  if (route === 'players') {
    search = make('input', 'finder-input duo-search');
    search.type = 'search';
    search.id = 'duo-player-search';
    search.placeholder = 'Search players or teams';
    search.setAttribute('aria-label', 'Search players');
    controls.querySelector('.view-head')?.after(search);
    options('Scoring, rookies and guide', '.legend, .scoreseg, .aiseg, .rookie-filter');
  }
  if (route === 'parlays') options('Bet types and guide', '#td-controls, .legend');
  if (route === 'players' || route === 'parlays') {
    tools = make('div', 'duo-tools');
    tools.append(...controls.childNodes);
    controls.append(tools);
  }

  view.append(holder);
  if (focus && view.contains(focus)) focus.focus({ preventScroll: true });
  const index = ['slate', 'players', 'parlays'].includes(route) ? cardIndex(view, controls, detail) : null;
  let layout;
  const scroll = new Map();
  const panes = [holder, controls, detail, tools].filter(Boolean);
  let focused, transferred;
  function focusCard(card) {
    transferred = card;
    card.tabIndex = -1;
    card.addEventListener('blur', () => {
      card.removeAttribute('tabindex');
      queueMicrotask(() => {
        if (transferred === card && card.isConnected) transferred = null;
      });
    }, { once: true });
    card.focus({ preventScroll: true });
  }

  function capture() {
    if (layout) scroll.set(layout, panes.map(pane => pane.scrollTop));
    focused = document.activeElement;
  }

  function refresh(split) {
    if (route === 'lineup') {
      // paint(wk) replaces the lineup body on week changes. Only the
      // read-only starters move. Waiver buttons still bubble to that body.
      for (const [column, marker] of nested) {
        if (!marker.isConnected) {
          column.remove();
          nested.delete(column);
        }
      }
      const starters = detail.querySelector('#lineup-body > .lu-card:first-child');
      if (starters?.querySelector('.lu-total')) move(starters, controls);
    }
    const single = split === 'single';
    if (layout !== split) {
      const [left, right] = labels[route];
      region(holder, single && 'single', left + ' and ' + right);
      region(controls, !single && 'controls', left);
      region(detail, !single && 'detail', right);
      layout = split;
      index?.refresh(!single);
      const positions = scroll.get(layout);
      if (positions) panes.forEach((pane, i) => { pane.scrollTop = positions[i]; });
      if (single || split === 'rows') {
        // Keep the selected week in the short horizontal rail without
        // scrolling either pane vertically.
        const chip = controls.querySelector('.wkbar .wk-chip--active');
        if (chip) requestAnimationFrame(() => {
          if (!chip.isConnected || layout !== split || !holder.isConnected) return;
          const bar = chip.parentElement;
          const rail = bar.getBoundingClientRect(), item = chip.getBoundingClientRect();
          if (item.left < rail.left || item.right > rail.right) {
            bar.scrollLeft += item.left - rail.left - (rail.width - item.width) / 2;
          }
        });
      }
      // The compact index is hidden when folded. Carry keyboard focus to
      // its actual card and back, without changing focus inside a card.
      if (single && focused?.matches('.duo-row')) {
        const card = detail.querySelector('[data-duo-current]');
        if (card) {
          focusCard(card);
          card.scrollIntoView({ block: 'nearest' });
        }
      } else if (!single && focused?.matches('[data-duo-current]')) {
        controls.querySelector('.duo-row[aria-pressed=true]')?.focus({ preventScroll: true });
      }
      focused = null;
    } else {
      index?.refresh(!single);
      // Players may repaint after idle estimates arrive. Replace the focus
      // lost with that node only if the user hasn't gone somewhere else.
      if (transferred && !transferred.isConnected) {
        const old = transferred;
        transferred = null;
        const card = detail.querySelector('[data-duo-current]');
        if (single && document.activeElement === document.body && card && identity(card) === identity(old)) {
          focusCard(card);
        }
      }
    }
  }

  return {
    holder, refresh, capture,
    destroy() {
      index?.destroy();
      if (!view.isConnected || !view.contains(holder)) return;
      if (search?.value) {
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
      }
      search?.remove();
      for (const [column, marker] of nested) marker.replaceWith(column);
      controls.querySelector('.duo-options')?.remove();
      if (tools) tools.replaceWith(...tools.childNodes);
      holder.replaceWith(...controls.childNodes, ...detail.childNodes);
    },
  };
}

// A route can finish loading, replace its own markup (unlock/sync), or
// repaint just a list. Only a new root or a full repaint needs new panes.
export function watchView(app) {
  let view, mounted, split;
  function refresh() {
    if (!view || !split) return;
    if (!mounted || !view.contains(mounted.holder)) {
      mounted?.destroy();
      mounted = null;
      if (!view.childElementCount || view.querySelector(':scope > .state--loading')) return;
      const name = location.hash.slice(2).split('?')[0];
      mounted = workspace(view, Object.hasOwn(labels, name) ? name : 'slate');
    }
    mounted.refresh(split);
  }

  const content = new MutationObserver(records => {
    if (records.some(record => !record.target.closest('.duo-choices'))) refresh();
  });
  function bind() {
    const next = app.querySelector('#view');
    if (next === view) return;
    content.disconnect();
    mounted?.destroy();
    mounted = null;
    view = next;
    if (view) content.observe(view, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'data-rv-result', 'data-rv-bucket'] });
    refresh();
  }
  const shell = new MutationObserver(bind);
  shell.observe(app, { childList: true });
  bind();
  return {
    capture() { mounted?.capture(); },
    setLayout(value) {
      if (split === value) return;
      split = value;
      refresh();
    },
    destroy() { shell.disconnect(); content.disconnect(); mounted?.destroy(); },
  };
}
