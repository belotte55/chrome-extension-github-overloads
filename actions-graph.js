/* GitHub – Mes repos : graph des runs GitHub Actions plus lisible (couleurs par type / environnement,
   matrices dépliées, durées, alerte en cas d'échec). Retouche seulement le DOM de la page du run. */
(() => {
  'use strict';
  if (window.__ghrfGraphLoaded) return;
  window.__ghrfGraphLoaded = true;

  const RUN_PAGE = /^\/[^/]+\/[^/]+\/actions\/runs\/\d+(\/attempts\/\d+)?\/?$/;
  // Type d'un job d'après l'emoji (ou un mot-clé) de la fin de son nom : [regex, couleur, type].
  const TYPES = [
    [/🖥️|🚀|📤|deploy/i, '#3fb950', 'deploy'],
    [/🏗️|🔨|📦|build|compile/i, '#d29922', 'build'],
    [/🔍|🧪|lint|test|check/i, '#a371f7', 'check'],
    [/📋|⏭️|🔗|⚙️|prepare|setup|resolve/i, '#6e7681', 'setup'],
  ];
  const ENV = (s) => (/🔴|production/i.test(s) ? 'prod' : /🔵|development|staging/i.test(s) ? 'dev' : '');

  const style = document.createElement('style');
  style.textContent = `
    .WorkflowJob[data-ghrf-type] { border-left: 4px solid var(--ghrf-type) !important; }
    .WorkflowJob[data-ghrf-env=prod] { background-image: linear-gradient(90deg, rgba(248,81,73,.16), transparent 70%) !important; }
    .WorkflowJob[data-ghrf-env=dev] { background-image: linear-gradient(90deg, rgba(56,139,253,.16), transparent 70%) !important; }
    .WorkflowJob[data-ghrf-skipped] { opacity: .45; }
    .WorkflowJob[data-ghrf-failed] { outline: 2px solid var(--fgColor-danger, #f85149); animation: ghrf-pulse 1.6s ease-in-out infinite; }
    @keyframes ghrf-pulse { 50% { outline-color: transparent; } }
    .ghrf-bar { position: absolute; left: 0; bottom: 0; height: 3px; border-radius: 0 2px 2px 0;
      background: var(--ghrf-type, #6e7681); opacity: .8; pointer-events: none; }
    #ghrf-fail { margin: 0 0 16px; padding: 14px 18px; border-radius: 6px; font-size: 16px; line-height: 1.5;
      color: var(--fgColor-danger, #f85149); background: var(--bgColor-danger-muted, rgba(248,81,73,.15));
      border: 2px solid var(--borderColor-danger-emphasis, #f85149); }
    #ghrf-fail strong { font-size: 20px; display: block; margin-bottom: 4px; }
    #ghrf-fail a { color: inherit; font-weight: 600; text-decoration: underline; margin-right: 14px; }
  `;

  // "1h 2m 3s" → secondes
  const seconds = (t) => [...(t || '').matchAll(/(\d+)\s*([hms])/g)].reduce((n, [, v, u]) => n + v * { h: 3600, m: 60, s: 1 }[u], 0);

  function decorate() {
    const graph = document.querySelector('action-graph');
    if (!graph) return;

    // Matrices dépliées une fois (si on les replie à la main, on ne les rouvre pas).
    graph.querySelectorAll('.MatrixComponent-collapse--title').forEach((t) => {
      const card = t.closest('.WorkflowCard');
      if (card && !card.dataset.ghrfOpened) { card.dataset.ghrfOpened = '1'; t.closest('button')?.click(); }
    });

    // Titres de matrice : sans le template ${{ … }} brut ni le job appelant.
    graph.querySelectorAll('.WorkflowCard-heading--content').forEach((h) => {
      const raw = h.textContent.trim();
      if (!raw.startsWith('Matrix:')) return;
      const parts = raw.slice(7).replace(/\$\{\{[\s\S]*$/, '').split(' / ').map((s) => s.trim()).filter(Boolean);
      const txt = `Matrix: ${(parts.length > 1 ? parts.slice(1) : parts).join(' / ')}`;
      if (raw !== txt) h.textContent = txt;
    });

    const jobs = [];
    graph.querySelectorAll('.WorkflowJob').forEach((j) => {
      const full = j.querySelector('tool-tip')?.textContent.trim();
      const label = j.querySelector('.css-truncate-overflow');
      if (!full || !label) return;   // matrice encore repliée
      const last = full.split(' / ').pop();
      const env = ENV(full);
      // Le chemin "Appelant / Workflow / …" est coupé par GitHub : on garde la fin, avec l'emoji d'environnement.
      const envEmoji = full.match(/🔴|🔵/)?.[0];
      const txt = envEmoji && !last.includes(envEmoji) ? `${envEmoji} ${last}` : last;
      if (label.textContent !== txt) label.textContent = txt;

      const type = TYPES.find(([re]) => re.test(last));
      if (type) { j.dataset.ghrfType = type[2]; j.style.setProperty('--ghrf-type', type[1]); }
      if (env) j.dataset.ghrfEnv = env;
      const icon = j.querySelector('svg.octicon')?.classList;
      j.toggleAttribute('data-ghrf-skipped', !!icon?.contains('octicon-skip'));
      const failed = !!icon?.contains('octicon-x-circle-fill');
      j.toggleAttribute('data-ghrf-failed', failed);
      jobs.push({ j, txt, failed, href: j.querySelector('a.WorkflowJob-title')?.href, secs: seconds(j.querySelector('.text-small')?.textContent) });
    });

    // Barre de durée, proportionnelle au job le plus long.
    const max = Math.max(1, ...jobs.map((x) => x.secs));
    jobs.forEach(({ j, secs }) => {
      let bar = j.querySelector(':scope > .ghrf-bar');
      if (!secs) { bar?.remove(); return; }
      if (!bar) { bar = document.createElement('div'); bar.className = 'ghrf-bar'; j.append(bar); }
      const w = `${Math.max(2, Math.round((secs / max) * 100))}%`;
      if (bar.style.width !== w) bar.style.width = w;
    });

    // Gros bandeau rouge au-dessus du graph si un job a échoué (y compris dans une matrice encore repliée).
    const failed = jobs.filter((x) => x.failed);
    const anyFailed = failed.length > 0 || !!graph.querySelector('svg.octicon-x-circle-fill');
    const zone = graph.closest('.js-updatable-content') || graph;
    let banner = document.getElementById('ghrf-fail');
    if (!anyFailed) {
      banner?.remove();
      if (document.title.startsWith('❌ ')) document.title = document.title.slice(2);
    } else {
      const key = failed.map((x) => x.txt + x.href).join('|') || '?';
      if (!banner || banner.dataset.key !== key || banner.nextElementSibling !== zone) {
        banner ??= document.createElement('div');
        banner.id = 'ghrf-fail';
        banner.setAttribute('role', 'alert');
        banner.dataset.key = key;
        banner.replaceChildren(Object.assign(document.createElement('strong'),
          { textContent: `❌ ${failed.length > 1 ? `${failed.length} jobs en échec` : 'Un job a échoué'}` }));
        failed.forEach((x) => banner.append(Object.assign(document.createElement('a'), { href: x.href, textContent: x.txt })));
        zone.before(banner);
      }
      if (!document.title.startsWith('❌ ')) document.title = `❌ ${document.title}`;
    }
  }

  // Le graph arrive en différé, se met à jour en direct (websocket) et GitHub navigue sans recharger (Turbo).
  let queued = false;
  new MutationObserver(() => {
    if (queued || !RUN_PAGE.test(location.pathname)) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!style.isConnected) document.documentElement.appendChild(style);
      decorate();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
