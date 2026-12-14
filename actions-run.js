/* GitHub – Mes repos : sur la page Actions d'un repo, un bouton ▶ par workflow lançable à la main
   (workflow_dispatch). Le clic ouvre le formulaire « Run workflow » de GitHub, déjà déplié : on choisit
   branche et inputs puis on valide. Rien n'est lancé sans ce dernier clic (deploy.yml = production par défaut). */
(() => {
  'use strict';
  if (window.__ghrfRunLoaded) return;
  window.__ghrfRunLoaded = true;

  const ACTIONS_PAGE = /^\/([^/]+\/[^/]+)\/actions\/?$/;
  // "actions.workflow_dispatch.open" ou "…open_dialog" selon la page
  const OPEN_FORM = 'button[data-telemetry-action^="actions.workflow_dispatch.open"]';
  const HASH = '#ghrf-run';
  const dispatchable = new Map();   // "/o/r/actions/workflows/x.yml" → Promise<boolean>

  const style = document.createElement('style');
  style.textContent = `
    #ghrf-run-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-right: 8px; }
    #ghrf-run-bar:empty { display: none; }
    #ghrf-run-bar a { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: 6px;
      font-size: 14px; font-weight: 500; white-space: nowrap; text-decoration: none;
      color: var(--button-default-fgColor-rest, #f0f6fc); background: var(--button-default-bgColor-rest, #212830);
      border: 1px solid var(--button-default-borderColor-rest, #3d444d); }
    #ghrf-run-bar a:hover { background: var(--button-default-bgColor-hover, #262c36); }
    #ghrf-run-bar b { color: var(--fgColor-success, #3fb950); }
  `;

  // Le bouton « Run workflow » est rendu côté serveur sur la page du workflow : sa présence = workflow_dispatch.
  function isDispatchable(path) {
    if (!dispatchable.has(path)) {
      dispatchable.set(path, fetch(path, { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.text() : ''))
        .then((html) => html.includes('actions.workflow_dispatch.open'))
        .catch(() => { dispatchable.delete(path); return false; }));
    }
    return dispatchable.get(path);
  }

  let building = '';
  async function renderBar(repo) {
    const actions = document.querySelector('[class*="PageHeader-Actions"]');
    const bar = document.getElementById('ghrf-run-bar');
    if (!actions || (bar?.dataset.repo === repo && bar.isConnected) || building === repo) return;
    building = repo;
    try {
      const links = [...document.querySelectorAll('nav[aria-label="Workflows"] a[href*="/actions/workflows/"]')]
        .map((a) => ({ path: new URL(a.href).pathname, name: a.textContent.trim() }));
      if (!links.length) return;   // barre latérale pas encore chargée
      const ok = await Promise.all(links.slice(0, 30).map((l) => isDispatchable(l.path)));
      const box = Object.assign(document.createElement('div'), { id: 'ghrf-run-bar' });
      box.dataset.repo = repo;
      links.filter((_, i) => ok[i]).forEach(({ path, name }) => {
        const a = Object.assign(document.createElement('a'), { href: path + HASH, title: `Lancer « ${name} »…` });
        a.append(Object.assign(document.createElement('b'), { textContent: '▶' }), name);
        box.append(a);
      });
      document.getElementById('ghrf-run-bar')?.remove();
      if (location.pathname.match(ACTIONS_PAGE)?.[1] === repo) {
        document.querySelector('[class*="PageHeader-Actions"]')?.prepend(box);
      }
    } finally { building = ''; }
  }

  // Arrivée sur la page du workflow via un bouton ▶ : on déplie le formulaire dès qu'il est là.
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
