/* GitHub – Mes repos : sur la page Actions d'un repo, un bouton ▶ par workflow lançable à la main
   (workflow_dispatch). Le clic ouvre, sur place, le même formulaire que « Run workflow » (branche + inputs,
   lus chez GitHub) : rien n'est lancé sans le clic sur « Lancer » (deploy.yml = production par défaut).
   Ctrl/⌘+clic : page du workflow avec le formulaire de GitHub déplié. */
(() => {
  'use strict';
  if (window.__ghrfRunLoaded) return;
  window.__ghrfRunLoaded = true;

  const ACTIONS_PAGE = /^\/([^/]+\/[^/]+)\/actions\/?$/;
  // "actions.workflow_dispatch.open" ou "…open_dialog" selon la page
  const OPEN_FORM = 'button[data-telemetry-action^="actions.workflow_dispatch.open"]';
  const HASH = '#ghrf-run';
  const KEY = 'ghrf:workflows';   // { "o/r": { ts, paths: [tous les workflows], list: [{ path, name } lançables] } }
  const KEY_BRANCHES = 'ghrf:runBranches';   // { "o/r": [dernières branches lancées] }
  const MAX_RECENT_BRANCHES = 5;
  const MAX_OPTIONS = 50;
  const TTL = 24 * 60 * 60 * 1000;   // un workflow qui gagne/perd workflow_dispatch sans changer de nom
  // Sans ces en-têtes, GitHub refuse le POST (CSRF) : ce sont ceux de ses propres appels fetch.
  const VERIFIED = { 'GitHub-Verified-Fetch': 'true', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' };

  const style = document.createElement('style');
  style.textContent = `
    #ghrf-run-bar { position: relative; display: flex; flex-wrap: wrap; gap: 8px; margin-right: 8px; }
    #ghrf-run-bar:empty { display: none; }
    #ghrf-run-bar > a { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: 6px;
      font-size: 14px; font-weight: 500; white-space: nowrap; text-decoration: none;
      color: var(--button-default-fgColor-rest, #f0f6fc); background: var(--button-default-bgColor-rest, #212830);
      border: 1px solid var(--button-default-borderColor-rest, #3d444d); }
    #ghrf-run-bar > a:hover, #ghrf-run-bar > a[aria-expanded=true] { background: var(--button-default-bgColor-hover, #262c36); }
    #ghrf-run-bar > a b { color: var(--fgColor-success, #3fb950); }
    #ghrf-run-pop { position: absolute; top: 40px; right: 0; z-index: 100; width: 340px; padding: 16px; border-radius: 12px;
      font-size: 14px; color: var(--fgColor-default, #f0f6fc); background: var(--overlay-bgColor, #151b23);
      border: 1px solid var(--borderColor-default, #3d444d); box-shadow: var(--shadow-floating-large, 0 8px 24px rgba(0,0,0,.5)); }
    #ghrf-run-pop h3 { font-size: 14px; margin: 0 0 12px; }
    #ghrf-run-pop label { display: block; width: fit-content; font-weight: 600; margin: 0 0 4px; }
    #ghrf-run-pop .ghrf-f { margin-bottom: 12px; }
    #ghrf-run-pop .ghrf-d { font-size: 12px; color: var(--fgColor-muted, #9198a1); margin-top: 2px; }
    #ghrf-run-pop select, #ghrf-run-pop input:not([type=checkbox]) { width: 100%; }
    #ghrf-run-pop .ghrf-a { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
    #ghrf-run-pop .ghrf-combo { position: relative; }
    #ghrf-run-pop .ghrf-list { position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 1; max-height: 260px; overflow-y: auto;
      padding: 4px; border-radius: 8px; background: var(--overlay-bgColor, #151b23); border: 1px solid var(--borderColor-default, #3d444d);
      box-shadow: var(--shadow-floating-large, 0 8px 24px rgba(0,0,0,.5)); }
    #ghrf-run-pop .ghrf-opt { display: flex; align-items: center; padding: 5px 8px; border-radius: 6px; cursor: pointer; white-space: nowrap; }
    #ghrf-run-pop .ghrf-opt > span { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    #ghrf-run-pop .ghrf-opt.sel { background: var(--bgColor-neutral-muted, rgba(101,108,118,.2)); }
    #ghrf-run-pop .ghrf-opt mark { background: transparent; color: var(--fgColor-accent, #4493f8); font-weight: 700; }
    #ghrf-run-pop .ghrf-opt i { font-style: normal; font-size: 11px; color: var(--fgColor-muted, #9198a1); margin-left: auto; padding-left: 8px; }
    #ghrf-run-pop .ghrf-empty { padding: 6px 8px; color: var(--fgColor-muted, #9198a1); }
    #ghrf-run-pop .ghrf-msg { margin-top: 10px; font-weight: 600; }
    #ghrf-run-pop .ghrf-msg.ok { color: var(--fgColor-success, #3fb950); }
    #ghrf-run-pop .ghrf-msg.err { color: var(--fgColor-danger, #f85149); }
  `;

  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const sget = (k = KEY) => new Promise((res) => {
    try { chrome.storage.local.get(k, (v) => res(chrome.runtime.lastError ? {} : v[k] || {})); } catch { res({}); }
  });
  const sset = (v, k = KEY) => { try { chrome.storage.local.set({ [k]: v }); } catch { /* contexte invalidé (extension rechargée) */ } };
  const getJSON = (url) => fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
    .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });

  // Le bouton « Run workflow » est rendu côté serveur sur la page du workflow : sa présence = workflow_dispatch.
  const isDispatchable = (path) => fetch(path, { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.text() : '')).then((html) => html.includes('actions.workflow_dispatch.open')).catch(() => false);

  // Liste des workflows lançables : en cache tant que la barre latérale liste les mêmes workflows (et < 24 h).
  async function dispatchableList(repo, links) {
    const paths = links.map((l) => l.path);
    const all = await sget();
    const c = all[repo];
    if (c && Date.now() - c.ts < TTL && c.paths.join('|') === paths.join('|')) return c.list;
    const ok = await Promise.all(links.slice(0, 30).map((l) => isDispatchable(l.path)));
    const list = links.filter((_, i) => ok[i]);
    sset({ ...(await sget()), [repo]: { ts: Date.now(), paths, list } });
    return list;
  }

  let building = '';
  async function renderBar(repo) {
    const bar = document.getElementById('ghrf-run-bar');
    if (!document.querySelector('[class*="PageHeader-Actions"]') || (bar?.dataset.repo === repo && bar.isConnected) || building === repo) return;
    const links = [...document.querySelectorAll('nav[aria-label="Workflows"] a[href*="/actions/workflows/"]')]
      .map((a) => ({ path: new URL(a.href).pathname, name: a.textContent.trim() }));
    if (!links.length) return;   // barre latérale pas encore chargée
    building = repo;
    try {
      const list = await dispatchableList(repo, links);
      const box = el('div', { id: 'ghrf-run-bar' });
      box.dataset.repo = repo;
      list.forEach(({ path, name }) => {
        const a = el('a', { href: path + HASH, title: `Lancer « ${name} »… (⌘/Ctrl+clic : page du workflow)` }, el('b', { textContent: '▶' }), name);
        a.addEventListener('click', (ev) => {
          if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return;
          ev.preventDefault();
          togglePop(repo, path, name, a);
        });
        box.append(a);
      });
      document.getElementById('ghrf-run-bar')?.remove();
      if (location.pathname.match(ACTIONS_PAGE)?.[1] === repo) document.querySelector('[class*="PageHeader-Actions"]')?.prepend(box);
    } finally { building = ''; }
  }

  // ---------------------------------------------------------------- formulaire sur place
  function closePop() {
    document.getElementById('ghrf-run-pop')?.remove();
    document.querySelectorAll('#ghrf-run-bar > a[aria-expanded]').forEach((a) => a.removeAttribute('aria-expanded'));
  }

  function field(input, value) {
    const id = `ghrf-in-${input.name}`;
    const type = input.type.replace('WORKFLOW_DISPATCH_INPUT_TYPE_', '');
    let ctl, wrap;
    if (type === 'BOOLEAN') {
      ctl = el('input', { type: 'checkbox', id, checked: String(value ?? input.defaultValue) === 'true' });
    } else if (input.options?.length) {
      // Une valeur gardée d'une autre branche peut ne plus exister dans les options de celle-ci.
      const initial = input.options.includes(value) ? value : input.defaultValue || input.options[0];
      const p = picker({ id, items: input.options, initial, tags: input.defaultValue ? { [input.defaultValue]: 'par défaut' } : {} });
      ctl = p.input;
      wrap = p.el;
    } else {
      ctl = el('input', { id, className: 'form-control', type: type === 'NUMBER' ? 'number' : 'text', value: value ?? input.defaultValue ?? '', required: input.required });
    }
    ctl.dataset.input = input.name;
    const lab = el('label', { htmlFor: id, textContent: input.description || input.name });
    if (input.required) lab.append(' *');
    const box = el('div', { className: 'ghrf-f' });
    if (type === 'BOOLEAN') { lab.prepend(ctl, ' '); box.append(lab); } else box.append(lab, wrap || ctl);
    if (input.description) box.append(el('div', { className: 'ghrf-d', textContent: input.name }));
    return box;
  }

  // Sélecteur façon menu des repos (branche et inputs à choix) : recherche floue (« dev ma » → feature/dev-match),
  // lettres trouvées en surbrillance, ↑ ↓ Entrée Échap. Sans recherche : les choix dans l'ordre donné.
  // La valeur retenue est dans input.dataset.value (le texte du champ peut être une recherche en cours).
  function picker({ id, items, initial, tags = {}, onPick = () => {} }) {
    let chosen = initial, results = [], sel = 0;
    const input = el('input', { id, className: 'form-control', value: initial, autocomplete: 'off', spellcheck: false });
    input.dataset.value = initial;
    input.setAttribute('role', 'combobox');
    const list = el('div', { className: 'ghrf-list', hidden: true });
    list.setAttribute('role', 'listbox');

    const search = (q) => {
      const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
      if (!terms.length) return items.map((b) => ({ b, hl: new Set() }));
      const fuzzy = globalThis.ghrfFuzzy || ((t, s) => (s.includes(t) ? { score: 1, pos: [] } : null));
      return items.map((b) => {
        let score = 0;
        const hl = new Set();
        for (const t of terms) {
          const m = fuzzy(t, b.toLowerCase());
          if (!m) return null;
          score += m.score;
          m.pos.forEach((p) => hl.add(p));
        }
        return { b, hl, score };
      }).filter(Boolean).sort((x, y) => y.score - x.score);
    };
    const render = () => {
      results = search(input.value === chosen ? '' : input.value).slice(0, MAX_OPTIONS);
      sel = Math.min(sel, Math.max(results.length - 1, 0));
      list.replaceChildren(...(results.length ? results.map(({ b, hl }, i) => {
        const opt = el('div', { className: `ghrf-opt${i === sel ? ' sel' : ''}` });
        opt.setAttribute('role', 'option');
        const label = el('span');
        [...b].forEach((c, k) => label.append(hl.has(k) ? el('mark', { textContent: c }) : c));
        opt.append(label);
        if (tags[b]) opt.append(el('i', { textContent: tags[b] }));
        opt.addEventListener('mousedown', (e) => { e.preventDefault(); pick(b); });
        return opt;
      }) : [el('div', { className: 'ghrf-empty', textContent: 'Aucun résultat.' })]));
    };
    const show = () => { list.hidden = false; render(); };
    const hide = () => { list.hidden = true; if (input.value !== chosen) input.value = chosen; };
    const pick = (b) => {
      const changed = b !== chosen;
      chosen = b; input.value = b; input.dataset.value = b; list.hidden = true;
      if (changed) onPick(b);
    };
    const setSel = (i) => {
      if (!results.length) return;
      sel = (i + results.length) % results.length;
      [...list.children].forEach((o, k) => o.classList.toggle('sel', k === sel));
      list.children[sel]?.scrollIntoView({ block: 'nearest' });
    };

    // La liste s'ouvre au clic dans le champ, à la frappe ou avec ↑ ↓, pas au simple focus (Tab…). mousedown et non
    // click : un clic sur le label renvoie un « click » au champ, jamais un mousedown.
    input.addEventListener('focus', () => input.select());
    input.addEventListener('mousedown', () => { if (list.hidden) show(); });
    input.addEventListener('input', () => { sel = 0; show(); list.scrollTop = 0; });
    input.addEventListener('blur', hide);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) show(); else setSel(sel + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) show(); else setSel(sel - 1); }
      else if (e.key === 'Enter') {
        e.preventDefault();   // jamais de lancement depuis un sélecteur
        if (!list.hidden && results[sel]) pick(results[sel].b);
      } else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); hide(); }
    });
    return { el: el('div', { className: 'ghrf-combo' }, input, list), input, get value() { return chosen; } };
  }

  async function togglePop(repo, path, name, btn) {
    const was = btn.getAttribute('aria-expanded') === 'true';
    closePop();
    if (was) return;
    btn.setAttribute('aria-expanded', 'true');
    const pop = el('div', { id: 'ghrf-run-pop', role: 'dialog', ariaLabel: `Lancer ${name}` }, el('h3', { textContent: `▶ ${name}` }));
    const msg = el('div', { className: 'ghrf-msg', textContent: 'Chargement…' });
    pop.append(msg);
    btn.parentElement.append(pop);

    const wf = `.github/workflows/${path.split('/').pop()}`;
    const specUrl = (branch) => `/${repo}/actions/manual?workflow=${encodeURIComponent(wf)}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`;
    let spec;
    try {
      const [s, refs, recentAll] = await Promise.all([getJSON(specUrl()), getJSON(`/${repo}/refs?type=branch`).catch(() => ({ refs: [] })), sget(KEY_BRANCHES)]);
      spec = s;
      if (!pop.isConnected) return;
      const known = new Set(refs.refs || []);
      const recent = (recentAll[repo] || []).filter((b) => known.has(b) && b !== spec.defaultRef);
      const branches = [...new Set([spec.defaultRef, ...recent, spec.selectedRef, ...known])].filter(Boolean);
      const tags = Object.fromEntries([...recent.map((b) => [b, 'récente']), [spec.defaultRef, 'par défaut']]);
      const inputs = el('div');
      const fill = () => inputs.replaceChildren(...(spec.inputs || []).map((i) => field(i, values()[i.name])));
      const values = () => Object.fromEntries([...inputs.querySelectorAll('[data-input]')].map((c) => [c.dataset.input, c.type === 'checkbox' ? String(c.checked) : c.dataset.value ?? c.value]));
      fill();
      // Les inputs peuvent différer d'une branche à l'autre : on relit le formulaire, en gardant les valeurs saisies.
      const branch = picker({ id: 'ghrf-in-branch', items: branches, initial: spec.selectedRef, tags, onPick: async (b) => {
        try { spec = await getJSON(specUrl(b)); fill(); } catch (e) { msg.className = 'ghrf-msg err'; msg.textContent = `❌ ${e.message}`; }
      } });
      const run = el('button', { type: 'submit', className: 'btn btn-primary', textContent: 'Lancer' });
      const cancel = el('button', { type: 'button', className: 'btn', textContent: 'Annuler', onclick: closePop });
      const form = el('form', {}, el('div', { className: 'ghrf-f' }, el('label', { htmlFor: 'ghrf-in-branch', textContent: 'Branche' }), branch.el),
        inputs, el('div', { className: 'ghrf-a' }, cancel, run));
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        run.disabled = true;
        msg.className = 'ghrf-msg'; msg.textContent = 'Lancement…';
        const fd = new FormData();
        fd.append('workflow', spec.workflowPath || wf);
        fd.append('branch', branch.value);
        fd.append('show_workflow_tip', '');
        Object.entries(values()).forEach(([k, v]) => fd.append(`inputs[${k}]`, v));
        try {
          const r = await fetch(spec.triggerPath || `/${repo}/actions/manual`, { method: 'POST', body: fd, credentials: 'same-origin', headers: VERIFIED });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          msg.className = 'ghrf-msg ok'; msg.textContent = `✓ Lancé sur ${branch.value}`;
          const all = await sget(KEY_BRANCHES);
          sset({ ...all, [repo]: [branch.value, ...(all[repo] || []).filter((b) => b !== branch.value)].slice(0, MAX_RECENT_BRANCHES) }, KEY_BRANCHES);
          setTimeout(() => location.reload(), 1500);   // la liste des runs ne montre le nouveau run qu'après rechargement
        } catch (e) {
          run.disabled = false;
          msg.className = 'ghrf-msg err'; msg.textContent = `❌ Échec du lancement (${e.message})`;
        }
      });
      msg.textContent = '';
      pop.insertBefore(form, msg);
      branch.input.focus();   // taper suffit pour chercher une branche
    } catch (e) {
      msg.className = 'ghrf-msg err';
      msg.textContent = `❌ Formulaire indisponible (${e.message})`;
    }
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.getElementById('ghrf-run-pop')) closePop(); });
  document.addEventListener('click', (e) => { if (!e.target.closest?.('#ghrf-run-bar')) closePop(); });

  // Arrivée sur la page du workflow via ⌘/Ctrl+clic sur un bouton ▶ : on déplie le formulaire de GitHub.
  function openForm() {
    const btn = document.querySelector(OPEN_FORM);
    if (!btn) return;
    history.replaceState(history.state, '', location.pathname + location.search);
    btn.click();
  }

  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (location.hash === HASH) { openForm(); return; }
      const repo = location.pathname.match(ACTIONS_PAGE)?.[1];
      if (!repo) return;
      if (!style.isConnected) document.documentElement.appendChild(style);
      renderBar(repo);
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
