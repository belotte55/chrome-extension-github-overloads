/* GitHub – Mes repos : graph des runs GitHub Actions plus lisible (couleurs par type / environnement,
   matrices dépliées, durées, alerte en cas d'échec). Retouche seulement le DOM de la page du run. */
(() => {
  'use strict';
  if (window.__ghrfGraphLoaded) return;
  window.__ghrfGraphLoaded = true;

  const RUN_PAGE = /^\/[^/]+\/[^/]+\/actions\/runs\/\d+(\/|$)/;   // run, tentative ou job
  // Type d'un job d'après l'emoji de la fin de son nom, sinon un mot-clé : [emoji, mot-clé, couleur, type].
  const TYPES = [
    [/🖥️|🚀|📤/, /deploy/i, '#3fb950', 'deploy'],
    [/🏗️|🔨|📦/, /build|compile/i, '#d29922', 'build'],
    [/🔍|🧪/, /lint|test|check/i, '#a371f7', 'check'],
    [/📋|⏭️|🔗|⚙️/, /prepare|setup|resolve/i, '#6e7681', 'setup'],
  ];
  // L'emoji passe avant les mots-clés (« 🔗 Deploy link » est de la préparation), et le premier emoji du nom gagne.
  const typeOf = (name) => {
    const byEmoji = TYPES.map((t) => [name.search(t[0]), t]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0])[0];
    return byEmoji ? byEmoji[1] : TYPES.find((t) => t[1].test(name));
  };
  const ENV = (s) => (/🔴|production/i.test(s) ? 'prod' : /🔵|development|staging/i.test(s) ? 'dev' : '');

  const style = document.createElement('style');
  style.textContent = `
    .WorkflowJob[data-ghrf-type] { border-left: 4px solid var(--ghrf-type) !important; }
    .WorkflowJob[data-ghrf-env=prod] { background-image: linear-gradient(90deg, rgba(248,81,73,.16), transparent 70%) !important; }
    .WorkflowJob[data-ghrf-env=dev] { background-image: linear-gradient(90deg, rgba(56,139,253,.16), transparent 70%) !important; }
    .ghrf-label { display: flex; flex-direction: column; min-width: 0; line-height: 1.25; }
    .ghrf-label > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ghrf-sub { font-size: 13px; font-weight: 600; opacity: .9; color: var(--fgColor-default, #e6edf3);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .WorkflowJob[data-ghrf-skipped], .WorkflowCard[data-ghrf-skipped] { opacity: .45; }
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
    // Barre latérale « All jobs » : groupes (workflows appelés) dépliés une fois, ici et sur les pages de job.
    document.querySelectorAll('nav[aria-label="Workflow run"] li[data-has-subitem] > button[aria-expanded="false"]').forEach((b) => {
      const li = b.parentElement;
      if (!li.dataset.ghrfOpened) { li.dataset.ghrfOpened = '1'; b.click(); }
    });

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

    // Matrice jamais lancée (job ignoré par un `if:`) : GitHub la laisse en « Waiting for pending jobs »
    // même une fois le run terminé → grisée comme un job ignoré.
    const status = [...document.querySelectorAll('span.color-fg-muted')].find((s) => s.textContent.trim() === 'Status')?.nextElementSibling?.textContent.trim();
    const runDone = !!status && !/queued|progress|waiting|pending|requested/i.test(status);
    graph.querySelectorAll('.MatrixComponent-pending').forEach((p) => {
      p.closest('.WorkflowCard')?.toggleAttribute('data-ghrf-skipped', runDone);
      const msg = p.querySelector('span');
      if (runDone && msg && msg.textContent !== 'Ignoré') msg.textContent = 'Ignoré';
    });

    const jobs = [];
    graph.querySelectorAll('.WorkflowJob').forEach((j) => {
      const full = j.querySelector('tool-tip')?.textContent.trim();
      const label = j.querySelector('.css-truncate-overflow');
      if (!full || !label) return;   // matrice encore repliée
      // Le chemin "Appelant / Workflow / …" est coupé par GitHub : on garde la fin (l'environnement se lit au fond teinté).
      const txt = full.split(' / ').pop();
      const env = ENV(full);
      if (label.dataset.ghrf !== txt || !label.firstElementChild?.classList.contains('ghrf-label')) {
        label.dataset.ghrf = txt;
        // "🖥️ Deploy (ubuntu@1.2.3.4)" → "🖥️ Deploy" puis l'IP en petit sur une 2e ligne.
        const [, main, sub] = txt.match(/^(.*?)\s*\(([^()]+)\)$/) || [, txt];
        const box = Object.assign(document.createElement('span'), { className: 'ghrf-label' });
        box.append(Object.assign(document.createElement('span'), { textContent: main }));
        if (sub) box.append(Object.assign(document.createElement('span'), { className: 'ghrf-sub', textContent: sub }));
        label.replaceChildren(box);
      }

      const type = typeOf(txt);
      if (type) { j.dataset.ghrfType = type[3]; j.style.setProperty('--ghrf-type', type[2]); }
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
