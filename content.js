/* GitHub – Mes repos : menu flottant pour chercher / ouvrir ses repos (perso + orgas), sans token. */
(() => {
  'use strict';
  if (window.__ghrfLoaded) return;
  window.__ghrfLoaded = true;

  // ---------------------------------------------------------------- config
  const K = { cache: 'ghrf:cache', pins: 'ghrf:pins', recent: 'ghrf:recent', filter: 'ghrf:filter', fab: 'ghrf:fabLeft' };
  const TTL = 15 * 60 * 1000;   // fraîcheur du cache
  const MAX_RENDER = 150;
  const MAX_RECENT = 25;
  const SEP = /[\/\-_. ]/;

  // ---------------------------------------------------------------- utils
  const getLogin = () => document.querySelector('meta[name="user-login"]')?.content || '';
  const sget = (k) => new Promise((res) => {
    try { chrome.storage.local.get(k, (v) => res(chrome.runtime.lastError ? undefined : v[k])); }
    catch { res(undefined); }
  });
  const sset = (k, v) => { try { chrome.storage.local.set({ [k]: v }); } catch { /* contexte invalidé */ } };
  const parseHTML = (t) => new DOMParser().parseFromString(t, 'text/html');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
  function ago(iso) {
    if (!iso) return '';
    const s = (new Date(iso).getTime() - Date.now()) / 1000;
    const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
    for (const [u, n] of units) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), u);
    return 'à l’instant';
  }

  async function getText(url) {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  }
  async function getJSON(url) {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  const mk = (o) => ({
    owner: o.owner, name: o.name, full: `${o.owner}/${o.name}`, key: `${o.owner}/${o.name}`.toLowerCase(),
    desc: o.desc || '', lang: o.lang || '', langColor: o.langColor || '',
    private: !!o.private, archived: !!o.archived, fork: !!o.fork, updated: o.updated || '',
  });

  // ---------------------------------------------------------------- data
  // Repos perso : page HTML /<login>?tab=repositories (inclut les privés car on est connecté).
  async function fetchUserRepos(user) {
    const out = [];
    const seen = new Set();
    let url = `/${encodeURIComponent(user)}?tab=repositories`;
    while (url && !seen.has(url) && seen.size < 60) {
      seen.add(url);
      const doc = parseHTML(await getText(url));
      doc.querySelectorAll('#user-repositories-list li').forEach((li) => {
        const a = li.querySelector('a[itemprop~="codeRepository"]') || li.querySelector('h3 a[href]');
        const parts = (a?.getAttribute('href') || '').split('/').filter(Boolean);
        if (parts.length !== 2) return;
        const labels = [...li.querySelectorAll('.Label')].map((l) => l.textContent.trim().toLowerCase()).join(' ');
        const style = li.querySelector('.repo-language-color')?.getAttribute('style') || '';
        out.push(mk({
          owner: parts[0], name: parts[1],
          desc: li.querySelector('[itemprop="description"]')?.textContent.trim(),
          lang: li.querySelector('[itemprop="programmingLanguage"]')?.textContent.trim(),
          langColor: (style.match(/background-color:\s*([^;]+)/) || [])[1],
          private: li.classList.contains('private') || labels.includes('private'),
          archived: labels.includes('archive'),
          fork: li.classList.contains('fork'),
          updated: li.querySelector('relative-time')?.getAttribute('datetime'),
        }));
      });
      const next = doc.querySelector('.paginate-container a[rel="next"], a.next_page[href]');
      url = next ? next.getAttribute('href') : null;
    }
    return out;
  }

  // Organisations dont on est membre : /settings/organizations
  async function fetchOrgs() {
    const doc = parseHTML(await getText('/settings/organizations'));
    const names = [...doc.querySelectorAll('.Box-row strong a[href^="/"]')]
      .map((a) => a.getAttribute('href').slice(1))
      .filter((n) => n && !n.includes('/'));
    return [...new Set(names)];
  }

  // Repos d'une orga : /orgs/<org>/repositories renvoie du JSON avec Accept: application/json
  async function fetchOrgRepos(org) {
    const page = async (p) => (await getJSON(`/orgs/${encodeURIComponent(org)}/repositories?page=${p}`)).payload.orgReposPageRoute;
    const first = await page(1);
    const all = [...(first.repositories || [])];
    const count = Math.min(first.pageCount || 1, 200);
    for (let p = 2; p <= count; p += 5) {
      const batch = [];
      for (let i = p; i < p + 5 && i <= count; i++) batch.push(page(i));
      (await Promise.all(batch)).forEach((r) => all.push(...(r.repositories || [])));
    }
    return all.map((r) => mk({
      owner: r.owner || org, name: r.name, desc: r.description,
      lang: r.primaryLanguage?.name, langColor: r.primaryLanguage?.color,
      private: /private|internal/i.test(r.type || ''), archived: /archiv/i.test(r.type || ''),
      fork: r.isFork, updated: r.lastUpdated?.timestamp,
    }));
  }

  // ---------------------------------------------------------------- state
  const state = { login: '', repos: [], owners: [], ts: 0, errors: [], loading: false };
  let pins = [];
  let recent = [];
  let filter = 'all';
  let results = [];
  let sel = 0;

  async function refresh(force) {
    const login = getLogin();
    if (!login || state.loading) return;
    if (!force && state.login === login && Date.now() - state.ts < TTL) return;
    state.loading = true;
    render();
    const errors = [];
    const [u, o] = await Promise.allSettled([fetchUserRepos(login), fetchOrgs()]);
    const repos = u.status === 'fulfilled' ? u.value : (errors.push(`Repos perso : ${u.reason?.message}`), []);
    const orgs = o.status === 'fulfilled' ? o.value : (errors.push(`Organisations : ${o.reason?.message}`), []);
    const orgRes = await Promise.allSettled(orgs.map(fetchOrgRepos));
    orgRes.forEach((r, i) => (r.status === 'fulfilled' ? repos.push(...r.value) : errors.push(`${orgs[i]} : ${r.reason?.message}`)));

    const map = new Map();
    repos.forEach((r) => map.set(r.key, r));
    if (map.size || !state.repos.length) {
      state.repos = [...map.values()];
      state.owners = [login, ...orgs.filter((x) => x.toLowerCase() !== login.toLowerCase())];
      state.ts = Date.now();
      state.login = login;
    }
    state.errors = errors;
    state.loading = false;
    sset(K.cache, { login: state.login, repos: state.repos, owners: state.owners, ts: state.ts, errors });
    render();
  }

  function bumpRecent(key) {
    recent = [key, ...recent.filter((k) => k !== key)].slice(0, MAX_RECENT);
    sset(K.recent, recent);
  }
  function togglePin(key) {
    pins = pins.includes(key) ? pins.filter((k) => k !== key) : [key, ...pins];
    sset(K.pins, pins);
    render();
  }

  // ---------------------------------------------------------------- search
  function fuzzy(term, text) {
    const i = text.indexOf(term);
    if (i >= 0) {
      const boundary = i === 0 || SEP.test(text[i - 1]);
      return {
        score: 100 + (boundary ? 50 : 0) + (i === 0 ? 30 : 0) + (term.length === text.length ? 100 : 0) - text.length * 0.2,
        pos: Array.from({ length: term.length }, (_, k) => i + k),
      };
    }
    const pos = [];
    let t = 0, s = 0, prev = -2;
    for (const ch of term) {
      t = text.indexOf(ch, t);
      if (t < 0) return null;
      s += t === prev + 1 ? 8 : (t === 0 || SEP.test(text[t - 1]) ? 5 : 1);
      pos.push(t);
      prev = t;
      t++;
    }
    return { score: s - text.length * 0.2 - (pos[pos.length - 1] - pos[0]) * 0.5, pos };
  }

  function matchRepo(r, terms) {
    let total = 0;
    const hl = new Set();
    const off = r.owner.length + 1;
    const name = r.name.toLowerCase();
    const desc = r.desc.toLowerCase();
    for (const term of terms) {
      const n = fuzzy(term, name);
      const f = fuzzy(term, r.key);
      const d = term.length > 2 && desc.includes(term) ? { score: 15, pos: [] } : null;
      const best = [n && { score: n.score + 20, pos: n.pos.map((p) => p + off) }, f, d]
        .filter(Boolean).sort((a, b) => b.score - a.score)[0];
      if (!best) return null;
      total += best.score;
      best.pos.forEach((p) => hl.add(p));
    }
    return { score: total, hl };
  }

  function compute() {
    const terms = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const pinSet = new Set(pins);
    const rec = new Map(recent.map((k, i) => [k, i]));
    let list = state.repos;
    if (filter === 'pinned') list = list.filter((r) => pinSet.has(r.key));
    else if (filter.startsWith('owner:')) list = list.filter((r) => r.owner.toLowerCase() === filter.slice(6).toLowerCase());

    if (!terms.length) {
      const rank = (r) => (rec.has(r.key) ? rec.get(r.key) : 999);
      return [...list]
        .sort((a, b) => (pinSet.has(b.key) - pinSet.has(a.key)) || (rank(a) - rank(b)) || (b.updated || '').localeCompare(a.updated || ''))
        .map((r) => ({ r, hl: new Set() }));
    }
    const out = [];
    for (const r of list) {
      const m = matchRepo(r, terms);
      if (!m) continue;
      let score = m.score;
      if (pinSet.has(r.key)) score += 25;
      if (rec.has(r.key)) score += 20 - rec.get(r.key) * 0.5;
      if (r.archived) score -= 15;
      out.push({ r, hl: m.hl, score });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  // ---------------------------------------------------------------- UI
  // Loupe + branche git (même dessin que les icônes de l'extension).
  const ICON_FAB = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.25"/><path d="M15.8 15.8 21 21" stroke-width="2.6"/><circle cx="8" cy="7" r="1.35"/><circle cx="8" cy="14" r="1.35"/><circle cx="13.2" cy="8.4" r="1.35"/><path d="M8 8.35v4.3M13.2 9.75c0 1.8-1.2 2.6-3.6 2.85L8.9 12.7"/></svg>';
  const ICON_SEARCH = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.8"/><path d="m10.6 10.6 3.6 3.6" stroke-linecap="round"/></svg>';
  const ICON_REFRESH = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M12.5 1.8v2.7H9.8"/></svg>';

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .wrap {
      --bg: var(--overlay-bgColor, var(--bgColor-default, #fff));
      --fg: var(--fgColor-default, #1f2328);
      --muted: var(--fgColor-muted, #59636e);
      --border: var(--borderColor-default, #d1d9e0);
      --accent: var(--fgColor-accent, #0969da);
      --sel: var(--bgColor-accent-muted, rgba(84,174,255,.16));
      --hover: var(--bgColor-muted, #f6f8fa);
      --emph: var(--bgColor-emphasis, #25292e);
      --onemph: var(--fgColor-onEmphasis, #fff);
      font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
      color: var(--fg);
    }
    .fab {
      position: fixed; z-index: 2147483646; width: 44px; height: 44px; border-radius: 50%; padding: 0;
      border: 1px solid rgba(255,255,255,.18); background: linear-gradient(135deg, #2f81f7, #8250df); color: #fff;
      display: grid; place-items: center; cursor: pointer; touch-action: none;
      box-shadow: 0 4px 14px rgba(0,0,0,.25); transition: transform .12s ease, box-shadow .12s ease;
    }
    .fab:hover { transform: scale(1.07); box-shadow: 0 6px 18px rgba(0,0,0,.3); }
    .fab.dragging { transition: none; cursor: grabbing; }
    .fab[hidden] { display: none; }
    .overlay { position: fixed; inset: 0; z-index: 2147483647; background: rgba(1,4,9,.35); display: flex; justify-content: center; align-items: flex-start; padding: 10vh 16px 16px; }
    .overlay[hidden] { display: none; }
    .panel {
      width: min(680px, 100%); max-height: 76vh; display: flex; flex-direction: column;
      background: var(--bg); border: 1px solid var(--border); border-radius: 12px;
      box-shadow: 0 16px 48px rgba(0,0,0,.3); overflow: hidden;
    }
    .head, .chips, .foot { flex: none; }
    .head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--border); color: var(--muted); }
    .head input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--fg); font: inherit; font-size: 16px; padding: 4px 0; }
    .head input::placeholder { color: var(--muted); }
    .iconbtn { border: 0; background: transparent; color: var(--muted); width: 28px; height: 28px; border-radius: 6px; display: grid; place-items: center; cursor: pointer; }
    .iconbtn:hover { background: var(--hover); color: var(--fg); }
    .iconbtn.spin svg { animation: spin .8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .chips { display: flex; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--border); overflow-x: auto; scrollbar-width: none; }
    .chip { flex: none; border: 1px solid var(--border); background: transparent; color: var(--muted); border-radius: 999px; padding: 2px 10px; font: inherit; font-size: 12px; cursor: pointer; }
    .chip:hover { color: var(--fg); background: var(--hover); }
    .chip.on { background: var(--accent); border-color: var(--accent); color: #fff; }
    .chip b { font-weight: 600; opacity: .75; margin-left: 4px; }
    .list { overflow-y: auto; padding: 4px; flex: 1; }
    .item { position: relative; display: flex; align-items: center; gap: 10px; padding: 7px 10px; min-height: 52px; border-radius: 8px; }
    .item.sel { background: var(--sel); }
    .item .link { position: absolute; inset: 0; border-radius: 8px; z-index: 0; }
    .pin { position: relative; z-index: 1; border: 0; background: transparent; color: var(--muted); cursor: pointer; font-size: 15px; width: 22px; padding: 0; opacity: .35; }
    .pin:hover, .item.sel .pin { opacity: .8; }
    .pin.on { color: #d4a72c; opacity: 1; }
    .main { flex: 1; min-width: 0; pointer-events: none; }
    .title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .owner { color: var(--muted); }
    .name { font-weight: 600; }
    mark { background: transparent; color: var(--accent); font-weight: 700; }
    .badge { display: inline-block; font-size: 11px; line-height: 16px; padding: 0 6px; border: 1px solid var(--border); border-radius: 999px; color: var(--muted); margin-left: 6px; vertical-align: 1px; font-weight: 500; }
    .desc { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    /* meta et quick sont superposés dans la même cellule : on bascule leur visibilité
       sans changer la taille de la ligne (plus de saut de hauteur au survol). */
    .side { flex: none; display: grid; align-items: center; justify-items: end; pointer-events: none; }
    .side > * { grid-area: 1 / 1; }
    .meta { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; color: var(--muted); font-size: 12px; white-space: nowrap; }
    .lang i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 4px; vertical-align: -1px; }
    .quick { position: relative; z-index: 1; display: flex; gap: 2px; visibility: hidden; pointer-events: auto; }
    .item:hover .quick, .item.sel .quick { visibility: visible; }
    .item:hover .meta, .item.sel .meta { visibility: hidden; }
    .quick a { color: var(--muted); text-decoration: none; font-size: 12px; padding: 2px 7px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg); }
    .quick a:hover { color: var(--accent); border-color: var(--accent); }
    .empty { padding: 28px 16px; text-align: center; color: var(--muted); }
    .empty a { color: var(--accent); }
    .foot { display: flex; justify-content: space-between; gap: 12px; padding: 7px 12px; border-top: 1px solid var(--border); color: var(--muted); font-size: 12px; }
    .foot .status { white-space: nowrap; }
    .foot .hints { text-align: right; }
    .foot .err { color: var(--fgColor-danger, #d1242f); cursor: help; }
    kbd { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; border: 1px solid var(--border); border-bottom-width: 2px; border-radius: 4px; padding: 0 4px; }
    @media (max-width: 560px) { .hints { display: none; } .meta { display: none; } }
  `;

  const host = document.createElement('div');
  host.id = 'ghrf-host';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>${CSS}</style>
    <div class="wrap">
      <button class="fab" title="Mes repos (Alt+R)" aria-label="Mes repos" hidden>${ICON_FAB}</button>
      <div class="overlay" hidden>
        <div class="panel" role="dialog" aria-label="Mes repos">
          <div class="head">${ICON_SEARCH}
            <input type="text" placeholder="Rechercher un repo…" spellcheck="false" autocomplete="off" aria-label="Rechercher un repo">
            <button class="iconbtn refresh" title="Rafraîchir la liste">${ICON_REFRESH}</button>
          </div>
          <div class="chips"></div>
          <div class="list" role="listbox"></div>
          <div class="foot"><span class="status"></span>
            <span class="hints"><kbd>↵</kbd> ouvrir · <kbd>Ctrl ↵</kbd> nouvel onglet · <kbd>Tab</kbd> filtre · <kbd>Échap</kbd></span>
          </div>
        </div>
      </div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const fab = $('.fab'), overlay = $('.overlay'), panel = $('.panel'), input = $('input'),
    listEl = $('.list'), chipsEl = $('.chips'), statusEl = $('.status'), refreshBtn = $('.refresh');

  const isOpen = () => !overlay.hidden;

  function chipList() {
    const counts = new Map();
    state.repos.forEach((r) => counts.set(r.owner.toLowerCase(), (counts.get(r.owner.toLowerCase()) || 0) + 1));
    const owners = state.owners.length ? state.owners : [...new Set(state.repos.map((r) => r.owner))];
    return [
      { id: 'all', label: 'Tous', n: state.repos.length },
      { id: 'pinned', label: '★ Épinglés', n: state.repos.filter((r) => pins.includes(r.key)).length },
      ...owners.map((o) => ({ id: `owner:${o}`, label: o, n: counts.get(o.toLowerCase()) || 0 })),
    ];
  }

  function highlight(r, hl) {
    const off = r.owner.length + 1;
    const part = (str, base) => [...str].map((c, i) => (hl.has(base + i) ? `<mark>${esc(c)}</mark>` : esc(c))).join('').replace(/<\/mark><mark>/g, '');
    return `<span class="owner">${part(r.owner, 0)}/</span><span class="name">${part(r.name, off)}</span>`;
  }

  function render() {
    if (!isOpen()) return;
    // chips
    const chips = chipList();
    if (!chips.some((c) => c.id === filter)) filter = 'all';
    chipsEl.innerHTML = chips.map((c) => `<button class="chip${c.id === filter ? ' on' : ''}" data-id="${esc(c.id)}">${esc(c.label)}<b>${c.n}</b></button>`).join('');

    // list
    results = compute();
    sel = Math.min(sel, Math.max(results.length - 1, 0));
    const q = input.value.trim();
    if (!results.length) {
      listEl.innerHTML = state.loading && !state.repos.length
        ? '<div class="empty">Chargement de vos repos…</div>'
        : `<div class="empty">Aucun repo trouvé.${q ? `<br><a href="/search?q=${encodeURIComponent(q)}&type=repositories">Rechercher « ${esc(q)} » sur GitHub</a>` : ''}</div>`;
    } else {
      const pinSet = new Set(pins);
      listEl.innerHTML = results.slice(0, MAX_RENDER).map(({ r, hl }, i) => {
        const url = `https://github.com/${r.full}`;
        const badges = [r.private && 'Privé', r.fork && 'Fork', r.archived && 'Archivé'].filter(Boolean).map((b) => `<span class="badge">${b}</span>`).join('');
        return `<div class="item${i === sel ? ' sel' : ''}" data-i="${i}" role="option">
          <a class="link" href="${esc(url)}" tabindex="-1" aria-label="${esc(r.full)}"></a>
          <button class="pin${pinSet.has(r.key) ? ' on' : ''}" data-key="${esc(r.key)}" title="${pinSet.has(r.key) ? 'Désépingler' : 'Épingler'}">${pinSet.has(r.key) ? '★' : '☆'}</button>
          <div class="main"><div class="title">${highlight(r, hl)}${badges}</div>${r.desc ? `<div class="desc">${esc(r.desc)}</div>` : ''}</div>
          <div class="side">
            <div class="meta">${r.lang ? `<span class="lang"><i style="background:${esc(r.langColor || '#8b949e')}"></i>${esc(r.lang)}</span>` : ''}<span>${esc(ago(r.updated))}</span></div>
            <div class="quick"><a href="${esc(url)}/pulls">PR</a><a href="${esc(url)}/issues">Issues</a><a href="${esc(url)}/actions">Actions</a></div>
          </div>
        </div>`;
      }).join('');
    }

    // status
    refreshBtn.classList.toggle('spin', state.loading);
    const count = results.length > MAX_RENDER ? `${MAX_RENDER} / ${results.length}` : `${results.length}`;
    let status = state.loading ? 'Mise à jour…' : `${count} repo${results.length > 1 ? 's' : ''}${state.ts ? ` · maj ${ago(new Date(state.ts).toISOString())}` : ''}`;
    statusEl.innerHTML = esc(status) + (state.errors.length ? ` · <span class="err" title="${esc(state.errors.join('\n'))}">⚠ ${state.errors.length} erreur${state.errors.length > 1 ? 's' : ''}</span>` : '');
  }

  function setSel(i) {
    const items = listEl.querySelectorAll('.item');
    if (!items.length) return;
    sel = (i + items.length) % items.length;
    items.forEach((el, k) => el.classList.toggle('sel', k === sel));
    items[sel].scrollIntoView({ block: 'nearest' });
  }

  function go(url, newTab, key) {
    if (key) bumpRecent(key);
    if (newTab) { window.open(url, '_blank', 'noopener'); return; }
    close();
    // Passe par un lien de la page pour profiter de la navigation Turbo de GitHub (plus rapide).
    const a = document.createElement('a');
    a.href = url;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function open() {
    if (!getLogin()) return;
    mount();
    overlay.hidden = false;
    sel = 0;
    input.value = '';
    render();
    requestAnimationFrame(() => { input.focus(); });
    refresh(false);
  }
  function close() { overlay.hidden = true; }
  function toggle() { (isOpen() ? close : open)(); }

  // ---------------------------------------------------------------- events
  input.addEventListener('input', () => { sel = 0; render(); listEl.scrollTop = 0; });

  // Empêche les raccourcis clavier de GitHub de réagir pendant la saisie.
  ['keydown', 'keyup', 'keypress'].forEach((t) => panel.addEventListener(t, (e) => e.stopPropagation()));

  panel.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(sel + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(sel - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') {
      e.preventDefault();
      const ids = chipList().map((c) => c.id);
      filter = ids[(ids.indexOf(filter) + (e.shiftKey ? -1 : 1) + ids.length) % ids.length];
      sset(K.filter, filter);
      sel = 0;
      render();
      chipsEl.querySelector('.chip.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else if (e.key === 'Enter') {
      const r = results[sel]?.r;
      if (!r) return;
      e.preventDefault();
      go(`https://github.com/${r.full}`, e.ctrlKey || e.metaKey, r.key);
    }
  });

  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });

  chipsEl.addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    filter = c.dataset.id;
    sset(K.filter, filter);
    sel = 0;
    render();
    input.focus();
  });

  listEl.addEventListener('mousemove', (e) => {
    const it = e.target.closest('.item');
    if (it && +it.dataset.i !== sel) setSel(+it.dataset.i);
  });

  listEl.addEventListener('click', (e) => {
    const pin = e.target.closest('.pin');
    if (pin) { e.preventDefault(); togglePin(pin.dataset.key); input.focus(); return; }
    const a = e.target.closest('a[href]');
    if (!a) return;
    const it = a.closest('.item');
    const key = it ? results[+it.dataset.i]?.r.key : null;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) { if (key) bumpRecent(key); return; }
    e.preventDefault();
    go(a.href, false, key);
  });
  listEl.addEventListener('auxclick', (e) => {
    const it = e.target.closest('.item');
    if (e.button === 1 && it) bumpRecent(results[+it.dataset.i]?.r.key);
  });

  refreshBtn.addEventListener('click', () => { refresh(true); input.focus(); });

  // Bouton flottant déplaçable, en bas à gauche par défaut (position mémorisée).
  let drag = null;
  function placeFab(p) {
    const x = Math.min(Math.max(p.left, 4), window.innerWidth - 48);
    const y = Math.min(Math.max(p.bottom, 4), window.innerHeight - 48);
    fab.style.left = `${x}px`;
    fab.style.bottom = `${y}px`;
  }
  let fabPos = { left: 20, bottom: 20 };
  fab.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { sx: e.clientX, sy: e.clientY, l: fabPos.left, b: fabPos.bottom, moved: false };
    fab.setPointerCapture(e.pointerId);
  });
  fab.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    fab.classList.add('dragging');
    fabPos = { left: drag.l + dx, bottom: drag.b - dy };
    placeFab(fabPos);
  });
  fab.addEventListener('pointerup', () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    fab.classList.remove('dragging');
    if (moved) sset(K.fab, fabPos);
    else toggle();
  });
  window.addEventListener('resize', () => placeFab(fabPos));

  try {
    chrome.runtime.onMessage.addListener((m) => { if (m?.type === 'ghrf-toggle') toggle(); });
  } catch { /* contexte invalidé */ }

  // GitHub (Turbo) remplace le <body> lors des navigations : on accroche l'hôte à <html> et on le ré-attache si besoin.
  function mount() {
    if (!host.isConnected) document.documentElement.appendChild(host);
    fab.hidden = !getLogin();
  }
  new MutationObserver(() => { if (!host.isConnected) mount(); }).observe(document.documentElement, { childList: true });

  // Historique "récents" : on note les repos visités (navigation classique ou Turbo).
  let lastPath = '';
  function trackVisit() {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    fab.hidden = !getLogin();
    const parts = location.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return;
    const key = `${parts[0]}/${parts[1]}`.toLowerCase();
    if (state.repos.some((r) => r.key === key)) bumpRecent(key);
  }
  setInterval(trackVisit, 1000);

  // ---------------------------------------------------------------- init
  (async () => {
    const [cache, p, rc, f, fp] = await Promise.all([sget(K.cache), sget(K.pins), sget(K.recent), sget(K.filter), sget(K.fab)]);
    pins = Array.isArray(p) ? p : [];
    recent = Array.isArray(rc) ? rc : [];
    filter = typeof f === 'string' ? f : 'all';
    if (fp && typeof fp.left === 'number' && typeof fp.bottom === 'number') fabPos = fp;
    placeFab(fabPos);
    const login = getLogin();
    if (cache && cache.login === login) Object.assign(state, { login, repos: cache.repos || [], owners: cache.owners || [], ts: cache.ts || 0, errors: cache.errors || [] });
    mount();
    trackVisit();
    if (login) (window.requestIdleCallback || setTimeout)(() => refresh(false), { timeout: 4000 });
  })();
})();
