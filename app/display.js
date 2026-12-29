/* Display preferences. This small, classic script can read a saved layout
 * before paint without adding the optional layout engine to the boot graph. */
const displayOptions = (() => {
  const key = 'nfl2026.display.duo.v1';
  const defaults = { mode: 'off', posture: 'auto' };
  const names = { closed: 'Closed', open: 'Open', book: 'Book', tabletop: 'Tabletop' };
  const root = document.documentElement;
  let settings = defaults;
  let preview = false;
  let style, layout, sheet;
  let failure = '';

  function readSettings() {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      if (value && Object.keys(value).length === 2 && ['off', 'auto'].includes(value.mode)
          && ['auto', ...Object.keys(names)].includes(value.posture)) return value;
    } catch { /* Storage may be blocked or the saved value malformed. */ }
    return defaults;
  }

  function status() {
    if (!sheet) return;
    sheet.querySelector('#duo-mode').value = settings.mode;
    const select = sheet.querySelector('#duo-posture');
    select.disabled = settings.mode === 'off';
    select.value = settings.posture;
    const source = settings.posture === 'auto' ? 'detected' : 'set manually';
    const label = names[root.dataset.duoState];
    sheet.querySelector('#duo-status').textContent = failure ||
      (label ? label + ' layout · ' + source : 'Standard layout · Duo off');
  }

  function apply(interactive = false) {
    if (settings.mode === 'off') {
      layout?.destroy();
      layout = null;
      style?.remove();
      style = null;
      delete root.dataset.duo;
      delete root.dataset.duoState;
    } else if (layout) {
      layout.update(settings.posture);
    } else if (!style) {
      root.dataset.duo = 'on';
      // Before first paint. The engine refines this estimate using segments.
      root.dataset.duoState = settings.posture !== 'auto' ? settings.posture :
        (innerWidth >= 900 || (innerWidth >= 640 && innerHeight >= innerWidth) ? 'open' : 'closed');
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      if (!interactive) link.setAttribute('blocking', 'render');
      // Inherit the deploy's existing ?v= stamp, including local dev builds.
      link.href = document.querySelector('link[href*="/app/theme-hig.css"]').href
        .replace('theme-hig.css', 'theme-duo.css');
      style = link;
      function unavailable() {
        if (style !== link) return;
        failure = 'Duo could not load. Standard layout is active.';
        settings = defaults;
        apply();
      }
      link.onerror = unavailable;
      document.head.append(link);
      import('./duo.js').then(({ startDuo }) => {
        if (style === link) layout = startDuo(settings.posture, status, interactive);
      }).catch(unavailable);
    }
    status();
  }

  function save(next) {
    failure = '';
    try {
      if (!preview) localStorage.setItem(key, JSON.stringify(next));
      settings = next;
    } catch {
      settings = defaults;
      failure = 'Storage unavailable. Standard layout is active.';
    }
    apply(true);
  }

  function open() {
    if (sheet) return;
    const trigger = document.getElementById('display-options');
    sheet = document.getElementById('display-template').content.firstElementChild.cloneNode(true);
    document.body.append(sheet);
    const mode = sheet.querySelector('#duo-mode');
    const posture = sheet.querySelector('#duo-posture');
    sheet.onchange = () => save({ mode: mode.value, posture: posture.value });
    sheet.querySelector('#duo-reset').onclick = () => save(defaults);
    sheet.onkeydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        sheet.close();
      } else if (event.key === 'Tab') {
        const tabs = sheet.querySelectorAll('select:enabled,button:enabled');
        const edge = event.shiftKey ? 0 : tabs.length - 1;
        if (document.activeElement === tabs[edge]) {
          event.preventDefault();
          tabs[event.shiftKey ? tabs.length - 1 : 0].focus();
        }
      }
    };
    sheet.onclose = () => {
      sheet.remove();
      sheet = null;
      trigger.focus({ preventScroll: true });
    };
    status();
    sheet.showModal();
  }

  function restore() {
    document.addEventListener('DOMContentLoaded', () => {
      document.getElementById('display-options').addEventListener('click', open);
    }, { once: true });
    settings = readSettings();
    const mode = new URLSearchParams(location.search).get('duo');
    preview = mode === 'auto' || mode === 'off';
    if (preview) settings = { mode, posture: 'auto' };
    if (settings.mode === 'auto') apply();
  }
  return { restore, readSettings };
})();
