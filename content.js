/* GitHub – Mes repos : menu flottant pour chercher / ouvrir ses repos (perso + orgas), sans token. */
(() => {
  'use strict';
  if (window.__ghrfLoaded) return;
  window.__ghrfLoaded = true;

  // ---------------------------------------------------------------- config
  const K = { cache: 'ghrf:cache', pins: 'ghrf:pins', recent: 'ghrf:recent', filter: 'ghrf:filter', fab: 'ghrf:fabLeft', nav: 'ghrf:nav', debug: 'ghrf:debug', ciFilter: 'ghrf:ciFilter', ci: 'ghrf:ci', ciSeen: 'ghrf:ciSeen', ciSize: 'ghrf:ciSize' };
  const NAV = 'nav[aria-label="Repository"]';   // barre de menus d'un repo (Code, Issues, …)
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
  globalThis.ghrfFuzzy = fuzzy;   // réutilisé par actions-run.js (même monde isolé que ce script)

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

  const ICON_GEAR = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 0a8.2 8.2 0 0 1 .701.031C9.444.095 9.99.645 10.16 1.29l.288 1.107c.018.066.079.158.212.224.231.114.454.243.668.386.123.082.233.09.299.071l1.103-.303c.644-.176 1.392.021 1.82.63.27.385.506.792.704 1.218.315.675.111 1.422-.364 1.891l-.814.806c-.049.048-.098.147-.088.294.016.257.016.515 0 .772-.01.147.038.246.088.294l.814.806c.475.469.679 1.216.364 1.891a7.977 7.977 0 0 1-.704 1.217c-.428.61-1.176.807-1.82.63l-1.102-.302c-.067-.019-.177-.011-.3.071a5.909 5.909 0 0 1-.668.386c-.133.066-.194.158-.211.224l-.29 1.106c-.168.646-.715 1.196-1.458 1.26a8.006 8.006 0 0 1-1.402 0c-.743-.064-1.289-.614-1.458-1.26l-.289-1.106c-.018-.066-.079-.158-.212-.224a5.738 5.738 0 0 1-.668-.386c-.123-.082-.233-.09-.299-.071l-1.103.303c-.644.176-1.392-.021-1.82-.63a8.12 8.12 0 0 1-.704-1.218c-.315-.675-.111-1.422.363-1.891l.815-.806c.05-.048.098-.147.088-.294a6.214 6.214 0 0 1 0-.772c.01-.147-.038-.246-.088-.294l-.815-.806C.635 6.045.431 5.298.746 4.623a7.92 7.92 0 0 1 .704-1.217c.428-.61 1.176-.807 1.82-.63l1.102.302c.067.019.177.011.3-.071.214-.143.437-.272.668-.386.133-.066.194-.158.211-.224l.29-1.106C6.009.645 6.556.095 7.299.03 7.53.01 7.764 0 8 0Zm-.571 1.525c-.036.003-.108.036-.137.146l-.289 1.105c-.147.561-.549.967-.998 1.189-.173.086-.34.183-.5.29-.417.278-.97.423-1.529.27l-1.103-.303c-.109-.03-.175.016-.195.045-.22.312-.412.644-.573.99-.014.031-.021.11.059.19l.815.806c.411.406.562.957.53 1.456a4.709 4.709 0 0 0 0 .582c.032.499-.119 1.05-.53 1.456l-.815.806c-.081.08-.073.159-.059.19.162.346.353.677.573.989.02.03.085.076.195.046l1.102-.303c.56-.153 1.113-.008 1.53.27.161.107.328.204.501.29.447.222.85.629.997 1.189l.289 1.105c.029.109.101.143.137.146a6.6 6.6 0 0 0 1.142 0c.036-.003.108-.036.137-.146l.289-1.105c.147-.561.549-.967.998-1.189.173-.086.34-.183.5-.29.417-.278.97-.423 1.529-.27l1.103.303c.109.029.175-.016.195-.045.22-.313.411-.644.573-.99.014-.031.021-.11-.059-.19l-.815-.806c-.411-.406-.562-.957-.53-1.456a4.709 4.709 0 0 0 0-.582c-.032-.499.119-1.05.53-1.456l.815-.806c.081-.08.073-.159.059-.19a6.464 6.464 0 0 0-.573-.989c-.02-.03-.085-.076-.195-.046l-1.102.303c-.56.153-1.113.008-1.53-.27a4.44 4.44 0 0 0-.501-.29c-.447-.222-.85-.629-.997-1.189l-.289-1.105c-.029-.11-.101-.143-.137-.146a6.6 6.6 0 0 0-1.142 0ZM11 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM9.5 8a1.5 1.5 0 1 0-3.001.001A1.5 1.5 0 0 0 9.5 8Z"/></svg>';
  const ICON_PROJECT = '<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v12.5A1.75 1.75 0 0 1 14.25 16H1.75A1.75 1.75 0 0 1 0 14.25ZM6.5 6.5v8h7.75a.25.25 0 0 0 .25-.25V6.5Zm8-1.5V1.75a.25.25 0 0 0-.25-.25H6.5V5Zm-13 1.5v7.75c0 .138.112.25.25.25H5v-8ZM5 5V1.5H1.75a.25.25 0 0 0-.25.25V5Z"/></svg>';

  const ICON_CI = '<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Zm4.879-2.773 4.264 2.559a.25.25 0 0 1 0 .428l-4.264 2.559A.25.25 0 0 1 6 10.559V5.442a.25.25 0 0 1 .379-.215Z"/></svg>';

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
    .pjbtn, .cibtn {
      position: fixed; z-index: 2147483646; width: 36px; height: 36px; border-radius: 50%;
      border: 1px solid rgba(255,255,255,.18); background: linear-gradient(135deg, #1f883d, #2f81f7); color: #fff;
      display: grid; place-items: center; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.25); text-decoration: none;
      transition: transform .12s ease;
    }
    .pjbtn:hover, .cibtn:hover { transform: scale(1.08); }
    .pjbtn[hidden], .pjmenu[hidden], .cibtn[hidden] { display: none; }
    .cibtn { background: linear-gradient(135deg, #bf8700, #8250df); padding: 0; }
    .overlay.ciov { padding: 3vh 2vw; }
    .panel.cipanel { position: relative; width: min(1400px, 100%); max-width: 100%; max-height: 94vh; min-width: 420px; min-height: 260px; }
    .cigrip { position: absolute; z-index: 3; touch-action: none; }
    .cigrip.l, .cigrip.r { top: 0; bottom: 0; width: 7px; cursor: ew-resize; }
    .cigrip.l { left: 0; } .cigrip.r { right: 0; }
    .cigrip.b { left: 0; right: 0; bottom: 0; height: 7px; cursor: ns-resize; }
    .cigrip.br { right: 0; bottom: 0; width: 18px; height: 18px; cursor: nwse-resize;
      background: linear-gradient(135deg, transparent 55%, var(--muted) 55% 62%, transparent 62% 72%, var(--muted) 72% 79%, transparent 79%); opacity: .7; }
    .cigrip.l:hover, .cigrip.r:hover, .cigrip.b:hover, .cigrip.on { background: color-mix(in srgb, var(--accent) 45%, transparent); }
    .cigrip.br:hover { opacity: 1; }
    .ciq { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--fg); font: inherit; font-size: 16px; padding: 4px 0; }
    .ciq::placeholder { color: var(--muted); }
    .cichips { flex: none; display: flex; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--border); overflow-x: auto; }
    .chip i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; vertical-align: 0; }
    .cigrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 10px; padding: 8px; }
    .cicard { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 8px; border: 1px solid var(--border); border-left: 4px solid var(--st);
      border-radius: 10px; background: color-mix(in srgb, var(--st) 7%, transparent); }
    .cirepo { display: block; padding: 2px 6px 4px; color: var(--fg); text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cirepo:hover .name { color: var(--accent); }
    .cirun { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 6px; color: var(--fg); text-decoration: none; min-width: 0; }
    a.cirun:hover { background: var(--hover); }
    .cirun.none { color: var(--muted); }
    .cirun .dot { flex: none; width: 10px; height: 10px; border-radius: 50%; }
    .cirun .dot.live { animation: ghrf-blink 1.2s ease-in-out infinite; }
    @keyframes ghrf-blink { 50% { opacity: .3; } }
    .cimain { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .cit { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cis { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .cirun .when { flex: none; color: var(--muted); font-size: 12px; white-space: nowrap; }
    .cienv { margin-top: 4px; padding-top: 4px; border-top: 1px dashed var(--border); }
    .cienv.top { margin-top: 0; padding-top: 0; border-top: 0; }
    .env { flex: none; width: 40px; text-align: center; font-size: 10px; letter-spacing: .04em; border-radius: 4px; padding: 1px 0; color: #fff; }
    .env.dev { background: #0969da; }
    .env.prod { background: #cf222e; }
    .cisettings[hidden] { display: none; }
    .cisettings { flex: none; padding: 8px 12px; border-bottom: 1px solid var(--border); }
    .cilabel { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
    .ciflt { width: 100%; font: inherit; color: var(--fg); background: transparent; border: 1px solid var(--border); border-radius: 6px; padding: 4px 8px; }
    .cibtn b { position: absolute; top: -4px; right: -4px; min-width: 16px; height: 16px; border-radius: 8px; background: #d1242f; color: #fff;
      font-size: 10px; line-height: 16px; text-align: center; padding: 0 3px; box-shadow: 0 0 0 2px var(--bg); }
    .cibtn.alert { animation: ghrf-alert 1.6s ease-in-out infinite; }
    @keyframes ghrf-alert { 50% { box-shadow: 0 0 0 6px rgba(209,36,47,.35); } }
    .cicard.new { outline: 2px solid #d1242f; outline-offset: -1px; }
    .cicard.here { box-shadow: 0 0 0 2px var(--accent); }
    .cihere { margin-left: 6px; font-size: 10px; font-weight: 700; color: var(--accent); border: 1px solid var(--accent); border-radius: 4px; padding: 0 5px; vertical-align: 1px; }
    .cirun.fail { background: color-mix(in srgb, #d1242f 16%, transparent); box-shadow: inset 3px 0 0 #d1242f; }
    .cirun.fail .cit { color: var(--fgColor-danger, #f85149); }
    .cifail { flex: none; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .03em; color: #fff; background: #d1242f; border-radius: 4px; padding: 1px 5px; }
    .cinew { margin-left: 6px; font-size: 10px; font-weight: 700; color: #fff; background: #d1242f; border-radius: 4px; padding: 0 5px; vertical-align: 1px; }
    .pjbtn b { position: absolute; top: -4px; right: -4px; min-width: 16px; height: 16px; border-radius: 8px; background: var(--emph); color: var(--onemph); font-size: 10px; line-height: 16px; text-align: center; padding: 0 3px; }
    .pjmenu {
      position: fixed; z-index: 2147483646; min-width: 220px; max-width: 360px; padding: 4px;
      background: var(--bg); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.25);
    }
    .pjmenu a { display: block; padding: 6px 10px; border-radius: 6px; color: var(--fg); text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .pjmenu a:hover { background: var(--hover); color: var(--accent); }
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
    .iconbtn.on { color: var(--accent); }
    .panel.st .chips, .panel.st .list { display: none; }
    .panel:not(.st) .settings { display: none; }
    .settings { overflow-y: auto; flex: 1; padding: 8px 12px; }
    .sthead { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; color: var(--muted); font-size: 12px; }
    .sthead button { border: 1px solid var(--border); background: transparent; color: var(--muted); border-radius: 6px; padding: 2px 8px; font: inherit; cursor: pointer; }
    .sthead button:hover { color: var(--fg); background: var(--hover); }
    .strow { display: flex; align-items: center; gap: 4px; padding: 4px 6px; border-radius: 6px; }
    .strow:hover { background: var(--hover); }
    .strow label { flex: 1; display: flex; align-items: center; gap: 8px; cursor: pointer; }
    .strow.off label { color: var(--muted); text-decoration: line-through; }
    .strow button { border: 0; background: transparent; color: var(--muted); width: 26px; height: 24px; border-radius: 6px; cursor: pointer; font: inherit; }
    .strow button:hover:not(:disabled) { background: var(--border); color: var(--fg); }
    .strow button:disabled { opacity: .25; cursor: default; }
    .stsec { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--border); }
    .pjstatus { color: var(--muted); font-size: 12px; margin: 6px 0; overflow-wrap: anywhere; }
    .dbg { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted); cursor: pointer; }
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
      <a class="pjbtn" hidden></a>
      <button class="cibtn" title="Dernières CI de mes organisations" aria-label="Dernières CI" hidden>${ICON_CI}</button>
      <div class="pjmenu" hidden></div>
      <div class="overlay" hidden>
        <div class="panel" role="dialog" aria-label="Mes repos">
          <div class="head">${ICON_SEARCH}
            <input type="text" placeholder="Rechercher un repo…" spellcheck="false" autocomplete="off" aria-label="Rechercher un repo">
            <button class="iconbtn refresh" title="Rafraîchir la liste">${ICON_REFRESH}</button>
            <button class="iconbtn gear" title="Paramètres : menus des repos">${ICON_GEAR}</button>
          </div>
          <div class="chips"></div>
          <div class="list" role="listbox"></div>
          <div class="settings"></div>
          <div class="foot"><span class="status"></span>
            <span class="hints"><kbd>↵</kbd> ouvrir · <kbd>Ctrl ↵</kbd> nouvel onglet · <kbd>Tab</kbd> filtre · <kbd>Échap</kbd></span>
          </div>
        </div>
      </div>
      <div class="overlay ciov" hidden>
        <div class="panel cipanel" role="dialog" aria-label="Dernières CI">
          <div class="cigrip l" data-g="l" title="Glisser pour redimensionner · double-clic : taille par défaut"></div>
          <div class="cigrip r" data-g="r" title="Glisser pour redimensionner · double-clic : taille par défaut"></div>
          <div class="cigrip b" data-g="b" title="Glisser pour redimensionner · double-clic : taille par défaut"></div>
          <div class="cigrip br" data-g="rb" title="Glisser pour redimensionner · double-clic : taille par défaut"></div>
          <div class="head">${ICON_CI}<input class="ciq" type="text" placeholder="Filtrer les CI par repo…  (/ pour revenir ici)" spellcheck="false" autocomplete="off" aria-label="Filtrer les CI par repo">
            <button class="iconbtn ciseen" title="Tout marquer comme vu">✓</button>
            <button class="iconbtn cirefresh" title="Rafraîchir">${ICON_REFRESH}</button>
            <button class="iconbtn cigear" title="Réglages : filtrer les repos">${ICON_GEAR}</button>
          </div>
          <div class="cisettings" hidden>
            <label class="cilabel">Repos à inclure (séparés par des virgules ; <code>*</code> = n'importe quoi, <code>!</code> devant = exclure)</label>
            <input class="ciflt" type="text" spellcheck="false" autocomplete="off" placeholder="ex. back-*, gcf-*, !*-old">
            <div class="pjstatus">Comparé au nom du repo (ou à <code>orga/repo</code> si le motif contient un /). Vide = tous. Entrée pour appliquer.</div>
          </div>
          <div class="cichips"></div>
          <div class="list cilist"></div>
          <div class="foot"><span class="cistatus"></span><span class="hints"><kbd>/</kbd> filtrer · <kbd>Tab</kbd> puce · <kbd>Échap</kbd></span></div>
        </div>
      </div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const fab = $('.fab'), overlay = $('.overlay'), panel = $('.panel'), input = $('input'),
    listEl = $('.list'), chipsEl = $('.chips'), statusEl = $('.status'), refreshBtn = $('.refresh'),
    gearBtn = $('.gear'), settingsEl = $('.settings'), pjBtn = $('.pjbtn'), pjMenu = $('.pjmenu'),
    ciBtn = $('.cibtn'), ciOv = $('.ciov'), ciPanel = $('.cipanel'), ciList = $('.cilist'), ciStatus = $('.cistatus'), ciRefresh = $('.cirefresh'),
    ciGear = $('.cigear'), ciSettings = $('.cisettings'), ciFlt = $('.ciflt'), ciSeenBtn = $('.ciseen'), ciQ = $('.ciq'), ciChips = $('.cichips');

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
  function close() { overlay.hidden = true; showSettings(false); }
  function toggle() { (isOpen() ? close : open)(); }

  // ---------------------------------------------------------------- events
  input.addEventListener('input', () => { showSettings(false); sel = 0; render(); listEl.scrollTop = 0; });

  // Empêche les raccourcis clavier de GitHub de réagir pendant la saisie.
  ['keydown', 'keyup', 'keypress'].forEach((t) => panel.addEventListener(t, (e) => e.stopPropagation()));

  panel.addEventListener('keydown', (e) => {
    if (panel.classList.contains('st')) {
      if (e.key === 'Escape') { e.preventDefault(); showSettings(false); }
      return;
    }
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
    // Boutons CI puis projet juste à droite du bouton flottant (à gauche s'il n'y a pas la place).
    const right = x + 52 + 80 <= window.innerWidth;
    const cx = right ? x + 52 : x - 44;
    const px = right ? x + 96 : x - 88;
    ciBtn.style.left = `${cx}px`;
    ciBtn.style.bottom = `${y + 4}px`;
    pjBtn.style.left = `${px}px`;
    pjBtn.style.bottom = `${y + 4}px`;
    pjMenu.style.left = `${Math.min(px, window.innerWidth - 370)}px`;
    pjMenu.style.bottom = `${y + 48}px`;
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

  // ---------------------------------------------------------------- menus du repo (ordre / masquage)
  // Config : { items: [{ id, label }] dans l'ordre voulu, hidden: [id] }. Appliquée en CSS (order / display),
  // donc résistante aux re-rendus React de GitHub. id = attribut data-tab-item du lien.
  let navCfg = { items: [], hidden: [] };
  const navStyle = document.createElement('style');
  navStyle.id = 'ghrf-nav-style';
  function applyNav() {
    const li = (id) => `${NAV} li:has(> a[data-tab-item="${window.CSS.escape(id)}"])`;
    const rules = [];
    if (navCfg.items.length) {
      rules.push(`${NAV} li:has(> a[data-tab-item]) { order: 999; }`);
      navCfg.items.forEach((it, i) => rules.push(`${li(it.id)} { order: ${i}; }`));
    }
    navCfg.hidden.forEach((id) => rules.push(`${li(id)} { display: none !important; }`));
    navStyle.textContent = rules.join('\n');
  }
  function saveNav() { sset(K.nav, navCfg); applyNav(); renderSettings(); }

  // Menus connus = config enregistrée + ceux de la page courante (ordre natif de GitHub pour les nouveaux).
  function navItems() {
    const list = navCfg.items.map((it) => ({ ...it }));
    const byId = new Map(list.map((it) => [it.id, it]));
    document.querySelectorAll(`${NAV} a[data-tab-item]`).forEach((a) => {
      const id = a.dataset.tabItem;
      const label = (a.querySelector('[data-content]')?.dataset.content || a.textContent).trim();
      if (byId.has(id)) byId.get(id).label = label;
      else { const it = { id, label }; list.push(it); byId.set(id, it); }
    });
    return list;
  }

  function renderSettings() {
    if (!panel.classList.contains('st')) return;
    const items = navItems();
    const hidden = new Set(navCfg.hidden);
    settingsEl.innerHTML = `<div class="sthead"><span>Menus des repos : ordre et visibilité</span><button class="reset">Réinitialiser</button></div>` + (items.length
      ? items.map((it, i) => `<div class="strow${hidden.has(it.id) ? ' off' : ''}">
          <label><input type="checkbox" data-id="${esc(it.id)}"${hidden.has(it.id) ? '' : ' checked'}>${esc(it.label)}</label>
          <button data-mv="-1" data-i="${i}" title="Monter"${i === 0 ? ' disabled' : ''}>↑</button>
          <button data-mv="1" data-i="${i}" title="Descendre"${i === items.length - 1 ? ' disabled' : ''}>↓</button>
        </div>`).join('')
      : '<div class="empty">Ouvrez un repo pour voir ses menus ici.</div>')
      + `<div class="sthead stsec"><span>Bouton projet</span></div>
        <div class="pjstatus">${esc(pjStatus)}</div>
        <label class="dbg"><input type="checkbox"${debug ? ' checked' : ''}> Logs de debug [ghrf] dans la console</label>`;
  }
  function showSettings(on) {
    panel.classList.toggle('st', on);
    gearBtn.classList.toggle('on', on);
    if (on) renderSettings(); else render();
  }
  gearBtn.addEventListener('click', () => showSettings(!panel.classList.contains('st')));
  settingsEl.addEventListener('change', (e) => {
    if (e.target.closest('.dbg')) { debug = e.target.checked; sset(K.debug, debug); if (debug) checkProjects(true); return; }
    const id = e.target.dataset?.id;
    if (!id) return;
    navCfg.items = navItems();
    navCfg.hidden = e.target.checked ? navCfg.hidden.filter((x) => x !== id) : [...new Set([...navCfg.hidden, id])];
    saveNav();
  });
  settingsEl.addEventListener('click', (e) => {
    if (e.target.closest('.reset')) { navCfg = { items: [], hidden: [] }; saveNav(); return; }
    const b = e.target.closest('button[data-mv]');
    if (!b) return;
    const items = navItems();
    const i = +b.dataset.i, j = i + +b.dataset.mv;
    if (j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    navCfg.items = items;
    saveNav();
  });

  // ---------------------------------------------------------------- projets liés au repo courant
  // Source 1 : /<owner>/<repo>/projects en JSON avec la session (projets liés au repo, onglet « Projects »).
  // Source 2 (si aucun lié) : projets ouverts du propriétaire qui contiennent des issues/PR de ce repo.
  const PROJ_RE = /\/(?:orgs|users)\/[^/"?#\s]+\/projects\/\d+/;
  const PJ_TTL = 2 * 60 * 1000;
  const RESERVED = new Set(['orgs', 'users', 'settings', 'notifications', 'marketplace', 'explore', 'topics', 'search', 'sponsors',
    'login', 'logout', 'signup', 'new', 'organizations', 'codespaces', 'features', 'enterprise', 'pulls', 'issues', 'apps', 'about',
    'collections', 'trending', 'dashboard', 'stars', 'watching', 'account', 'copilot', 'security', 'pricing', 'site', 'team', 'contact', 'sessions']);
  const pjCache = new Map();   // owner/repo (minuscules) -> { ts, list, src }
  let pjFor = null;
  let projects = [];
  let pjStatus = 'Pas encore de repo ouvert.';
  let debug = false;
  const log = (...a) => { if (debug) console.log('[ghrf]', ...a); };

  function currentRepo() {
    const [o, r] = location.pathname.split('/').filter(Boolean);
    if (!o || !r || RESERVED.has(o.toLowerCase())) return '';
    const nwo = document.querySelector('meta[name="octolytics-dimension-repository_nwo"]')?.content || '';
    if (nwo.toLowerCase() !== `${o}/${r}`.toLowerCase() && !document.querySelector(NAV)) return '';
    return `${o}/${r}`;
  }
  const isClosed = (p) => p?.closed === true || /closed/i.test(String(p?.state || '')) || !!p?.closedAt;

  async function viaSession(nwo) {
    const r = await fetch(`/${nwo}/projects`, { credentials: 'include', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } });
    log('Session', `/${nwo}/projects`, 'HTTP', r.status);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    log('Session : réponse', j);
    const seen = new Set();
    const list = (Array.isArray(j?.projects) ? j.projects : []).map((p) => {
      if (isClosed(p)) return null;
      let path = (JSON.stringify(p).match(PROJ_RE) || [])[0];
      if (!path && p?.number && j.ownerLogin) path = `/${j.ownerIsOrganization ? 'orgs' : 'users'}/${j.ownerLogin}/projects/${p.number}`;
      if (!path || seen.has(path)) return null;
      seen.add(path);
      return { url: path, title: String(p.title || p.name || `Projet #${path.split('/').pop()}`) };
    }).filter(Boolean);
    if (list.length) return list;
    if (Array.isArray(j?.projects) && j.ownerLogin) return viaOwner(nwo, `/${j.ownerIsOrganization ? 'orgs' : 'users'}/${j.ownerLogin}/projects`);
    // Format inattendu : on prend tous les liens de projet présents dans la réponse.
    return [...new Set(JSON.stringify(j ?? '').match(new RegExp(PROJ_RE.source, 'g')) || [])]
      .map((url) => ({ url, title: `Projet #${url.split('/').pop()}` }));
  }

  // shortcut: seuls les 20 premiers projets du propriétaire et la 1re page d'items de chacun sont lus ; paginer si besoin.
  const ownerCache = new Map();   // /orgs/<o>/projects -> { ts, list: [{ url, title, text }] }
  const island = (html, id) => (html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`)) || [])[1] || '';
  async function ownerProjects(base) {
    const c = ownerCache.get(base);
    if (c && Date.now() - c.ts < TTL) return c.list;
    const r = await fetch(base, { credentials: 'include' });
    log('Propriétaire', base, 'HTTP', r.status);
    if (!r.ok) throw new Error(`${base} : HTTP ${r.status}`);
    const urls = [...new Set((await r.text()).match(new RegExp(`${base}/\\d+(?=["?#/])`, 'g')) || [])].slice(0, 20);
    const list = (await Promise.all(urls.map(async (url) => {
      try {
        const html = await (await fetch(url, { credentials: 'include' })).text();
        const meta = JSON.parse(island(html, 'memex-data') || '{}');
        if (isClosed(meta)) return null;
        return { url, title: String(meta.title || `Projet #${url.split('/').pop()}`), text: island(html, 'memex-paginated-items-data').toLowerCase() };
      } catch { return null; }
    }))).filter(Boolean);
    ownerCache.set(base, { ts: Date.now(), list });
    return list;
  }
  async function viaOwner(nwo, base) {
    const needle = `"namewithowner":"${nwo.toLowerCase()}"`;
    return (await ownerProjects(base)).filter((p) => p.text.includes(needle)).map(({ url, title }) => ({ url, title }));
  }

  function updatePj() {
    pjMenu.hidden = true;
    pjBtn.hidden = !projects.length || !getLogin();
    if (pjBtn.hidden) { pjBtn.removeAttribute('href'); return; }
    const one = projects.length === 1;
    pjBtn.href = one ? projects[0].url : '#';
    pjBtn.title = one ? `Projet : ${projects[0].title}` : `${projects.length} projets liés à ce repo`;
    pjBtn.setAttribute('aria-label', pjBtn.title);
    pjBtn.innerHTML = ICON_PROJECT + (one ? '' : `<b>${projects.length}</b>`);
    pjMenu.innerHTML = projects.map((p) => `<a href="${esc(p.url)}" title="${esc(p.title)}">${esc(p.title)}</a>`).join('');
  }
  function setPjStatus(msg) {
    pjStatus = msg;
    log(msg);
    const el = settingsEl.querySelector('.pjstatus');
    if (el) el.textContent = msg;
  }

  async function checkProjects(force) {
    const nwo = currentRepo();
    const key = nwo.toLowerCase();
    if (!force && key === pjFor) return;
    pjFor = key;
    projects = [];
    updatePj();
    if (!nwo) return setPjStatus('Bouton caché : la page courante n’est pas un repo.');
    if (!getLogin()) return setPjStatus('Bouton caché : non connecté à GitHub.');
    const c = pjCache.get(key);
    if (c && Date.now() - c.ts < PJ_TTL) {
      projects = c.list;
      updatePj();
      return setPjStatus(`${nwo} : ${c.list.length} projet(s) ouvert(s) (${c.src}, en cache).`);
    }
    const errs = [];
    const sources = [['session', viaSession]];
    for (const [src, fn] of sources) {
      try {
        const list = await fn(nwo);
        if (pjFor !== key) return;
        pjCache.set(key, { ts: Date.now(), list, src });
        projects = list;
        updatePj();
        return setPjStatus(`${nwo} : ${list.length} projet(s) ouvert(s) via ${src}.${list.length ? '' : ' Bouton caché.'}${errs.length ? ` (${errs.join(' ; ')})` : ''}`);
      } catch (e) {
        errs.push(`${src} : ${e.message}`);
      }
    }
    if (pjFor === key) setPjStatus(`${nwo} : bouton caché, échec de la détection (${errs.join(' ; ')}).`);
  }
  // Navigations SPA de GitHub (Turbo / React) + secours par intervalle plus bas.
  ['turbo:load', 'soft-nav:end', 'soft-nav:react-done'].forEach((t) => document.addEventListener(t, () => checkProjects(false)));
  window.addEventListener('popstate', () => setTimeout(() => checkProjects(false), 300));

  pjBtn.addEventListener('click', (e) => {
    if (projects.length === 1) return;   // lien direct
    e.preventDefault();
    pjMenu.hidden = !pjMenu.hidden;
  });
  document.addEventListener('mousedown', (e) => {
    if (!pjMenu.hidden && !e.composedPath().some((n) => n === pjMenu || n === pjBtn)) pjMenu.hidden = true;
  });

  // ---------------------------------------------------------------- dernières CI des repos d'orga
  // Source : /<owner>/<repo>/actions en JSON avec la session (même payload que la page Actions de GitHub).
  // shortcut: seuls les CI_MAX repos d'orga mis à jour le plus récemment sont interrogés ; augmenter ou paginer si besoin.
  const CI_MAX = 50, CI_TTL = 2 * 60 * 1000;
  let ci = { ts: 0, rows: [], errors: 0, loading: false };
  let ciFilter = '';
  let ciView = 'all';   // puce sélectionnée : all | red | live | new
  let ciSeen = new Set();   // ids des runs en échec déjà regardés (page du run ouverte, ou « tout marquer comme vu »)
  const CI_CHECK = 60 * 60 * 1000;   // vérification de fond (alarme du service worker toutes les heures)
  const isRed = (run) => /FAILURE|TIMED_OUT/.test(run?.state?.conclusion || '');
  const cardRuns = ({ run, dep }) => [run, dep.dev, dep.prod].filter(Boolean);
  const unseenReds = () => [...new Set(ci.rows.flatMap(cardRuns).filter((x) => isRed(x) && !ciSeen.has(String(x.id))).map((x) => String(x.id)))];
  // Seuls les champs affichés sont gardés en cache local (partagé entre onglets).
  const slim = (x) => x && ({ id: x.id, runUrl: x.runUrl, name: x.name, workflowName: x.workflowName, title: x.title, state: x.state,
    createdAt: { timestamp: x.createdAt?.timestamp }, branch: { name: x.branch?.name }, timing: { text: x.timing?.text },
    description: { actorName: x.description?.actorName, primaryText: x.description?.primaryText, linkText: x.description?.linkText } });
  function updateCiAlert() {
    const n = unseenReds().length;
    ciBtn.classList.toggle('alert', n > 0);
    ciBtn.innerHTML = ICON_CI + (n ? `<b>${n}</b>` : '');
    ciBtn.title = n ? `${n} CI en échec pas encore regardée(s)` : 'Dernières CI de mes organisations';
    try { chrome.runtime.sendMessage({ type: 'ghrf-badge', n }).catch(() => {}); } catch { /* contexte invalidé */ }
  }
  function markSeen(ids) {
    const before = ciSeen.size;
    ids.forEach((id) => ciSeen.add(String(id)));
    if (ciSeen.size === before) return;
    ciSeen = new Set([...ciSeen].slice(-500));
    sset(K.ciSeen, [...ciSeen]);
    updateCiAlert();
    renderCi();
  }
  // « back-*, !*-old » → inclus si un motif positif correspond (ou s'il n'y en a pas) et aucun motif ! ne correspond.
  function ciMatcher(spec) {
    const pats = spec.split(',').map((s) => s.trim()).filter(Boolean).map((p) => {
      const neg = p.startsWith('!');
      const g = neg ? p.slice(1) : p;
      const re = new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');
      return { neg, test: (r) => re.test(g.includes('/') ? r.full : r.name) };
    });
    const inc = pats.filter((p) => !p.neg), exc = pats.filter((p) => p.neg);
    return (r) => (!inc.length || inc.some((p) => p.test(r))) && !exc.some((p) => p.test(r));
  }
  const CI_COLOR = { SUCCESS: '#1f883d', FAILURE: '#d1242f', TIMED_OUT: '#d1242f', STARTUP_FAILURE: '#d1242f', CANCELLED: '#8c959f', SKIPPED: '#8c959f', NEUTRAL: '#8c959f', ACTION_REQUIRED: '#bf8700' };
  const CI_LABEL = { SUCCESS: 'Succès', FAILURE: 'Échec', TIMED_OUT: 'Délai dépassé', STARTUP_FAILURE: 'Échec au démarrage', CANCELLED: 'Annulé', SKIPPED: 'Ignoré', NEUTRAL: 'Neutre', ACTION_REQUIRED: 'Action requise' };
  const ciState = (run) => {
    const st = String(run.state?.status || '').replace('WORKFLOW_RUN_STATUS_', '');
    const c = String(run.state?.conclusion || '').replace('WORKFLOW_RUN_CONCLUSION_', '');
    if (st !== 'COMPLETED') return { color: '#bf8700', label: st === 'IN_PROGRESS' ? 'En cours' : 'En attente', live: true };
    return { color: CI_COLOR[c] || '#8c959f', label: CI_LABEL[c] || c.toLowerCase() };
  };

  // Déploiement = workflow « deploy » ou « CD ». Environnement lu dans le run-name (production, development/staging, both),
  // sinon d'après la branche (main/master = prod), comme le « inherit » des workflows MPG.
  const isDeploy = (run) => /deploy|(^|[^a-z])cd([^a-z]|$)/i.test(`${run.workflowName} ${run.name} ${run.workflowFilePath}`);
  function deployEnvs(run) {
    const branch = String(run.branch?.name || '').replace(/^refs\/heads\//, '');
    const named = run.name && run.name !== run.workflowName ? run.name : (/^\W/.test(run.title || '') ? run.title : '');
    let t = `${named} ${run.workflowName || ''}`;
    if (branch) t = t.split(branch).join(' ');   // « Deploying production (develop) » : la branche ne dit rien de l'env
    const prod = /prod/i.test(t), dev = /\bdev|\bstaging/i.test(t);
    if (prod || dev) return [...(dev ? ['dev'] : []), ...(prod ? ['prod'] : [])];
    if (/\bboth\b/i.test(t)) return ['dev', 'prod'];
    return [/^(main|master)$/.test(branch) ? 'prod' : 'dev'];
  }
  function lastDeploys(runs, out = {}) {
    for (const run of runs) {
      if (!isDeploy(run) || /SKIPPED/.test(run.state?.conclusion || '')) continue;
      for (const env of deployEnvs(run)) if (!out[env]) out[env] = run;
    }
    return out;
  }
  // Page d'un workflow : HTML seulement, avec les runs dans le JSON embarqué de l'appli React.
  async function workflowRuns(full, file) {
    const html = await getText(`/${full}/actions/workflows/${encodeURIComponent(file.split('/').pop())}`);
    const json = (html.match(/<script type="application\/json" data-target="react-app\.embeddedData">([\s\S]*?)<\/script>/) || [])[1];
    return json ? JSON.parse(json).payload?.workflowRunsRoute?.workflowRuns || [] : [];
  }

  async function loadCi(force) {
    if (ci.loading || (!force && Date.now() - ci.ts < CI_TTL)) return renderCi();
    ci.loading = true;
    renderCi();
    if (!state.repos.length) await refresh(false);
    const orgs = new Set(state.owners.slice(1).map((o) => o.toLowerCase()));   // owners[0] = compte perso
    const keep = ciMatcher(ciFilter);
    const repos = state.repos.filter((r) => orgs.has(r.owner.toLowerCase()) && !r.archived && keep(r))
      .sort((a, b) => (b.updated || '').localeCompare(a.updated || '')).slice(0, CI_MAX);
    const rows = [];
    let errors = 0, next = 0;
    ci.progress = [0, repos.length];
    const worker = async () => {
      while (next < repos.length) {
        const r = repos[next++];
        try {
          const runs = (await getJSON(`/${r.full}/actions`)).payload?.allWorkflowRunsRoute?.workflowRuns || [];
          if (!runs.length) continue;
          const dep = lastDeploys(runs);
          if (!dep.dev || !dep.prod) {
            // Derniers déploiements hors de la 1re page : on lit la page du (des) workflow(s) de déploiement.
            const files = [...new Set(runs.filter(isDeploy).map((x) => x.workflowFilePath))].slice(0, 2);
            for (const f of files.length ? files : ['.github/workflows/deploy.yml']) {
              try { lastDeploys(await workflowRuns(r.full, f), dep); } catch { /* pas de workflow deploy.yml */ }
            }
          }
          rows.push({ r, run: runs[0], dep });
        } catch (e) { if (!/HTTP 406/.test(e.message)) errors++; }   // 406 : repo sans workflow (page Actions vide, pas de JSON)
        ci.progress[0]++;
        if (!ciOv.hidden) ciStatus.textContent = `Mise à jour… ${ci.progress[0]} / ${ci.progress[1]} repos`;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    rows.sort((a, b) => (b.run.createdAt?.timestamp || '').localeCompare(a.run.createdAt?.timestamp || ''));
    ci = { ts: Date.now(), rows: rows.map(({ r, run, dep }) => ({ r, run: slim(run), dep: { dev: slim(dep.dev), prod: slim(dep.prod) } })), errors, loading: false, checked: repos.length };
    sset(K.ci, { ...ci, login: getLogin() });
    updateCiAlert();
    renderCi();
  }

  function renderCi() {
    if (ciOv.hidden) return;
    ciRefresh.classList.toggle('spin', ci.loading);
    // Emojis / symboles de tête retirés (« 🚀 Deployment », « 🔍 Check »…) : la pastille porte déjà l'info.
    const clean = (s) => String(s || '').replace(/^[^\p{L}\p{N}#[(]+/u, '').trim();
    const line = (run, tag) => {
      const s = ciState(run);
      const branch = String(run.branch?.name || '').replace(/^refs\/heads\//, '');
      const sha = run.description?.primaryText === 'Commit' ? run.description.linkText : '';
      const when = new Date(run.createdAt?.timestamp || 0).toLocaleString('fr');
      // Ligne DEV/PROD : titre du run (le message du commit, ou le run-name si le workflow en définit un) ; statut = pastille + survol.
      const main = tag ? clean(run.title) || s.label : clean(run.workflowName || run.name);
      const sub = tag ? [branch, sha, run.description?.actorName, run.timing?.text].filter(Boolean).join(' · ') : clean(run.title);
      return `<a class="cirun${isRed(run) ? ' fail' : ''}" data-id="${esc(run.id)}" href="${esc(run.runUrl)}" title="${esc(`${s.label} · ${when}${run.timing?.text ? ` · ${run.timing.text}` : ''}\n${run.title || ''}`)}">
        ${tag}<i class="dot${s.live ? ' live' : ''}" style="background:${s.color}"></i>
        <span class="cimain"><span class="cit">${esc(main)}${s.live ? ` · ${esc(s.label)}` : ''}</span>
          <span class="cis">${esc(sub)}</span></span>
        ${isRed(run) ? `<span class="cifail">${esc(s.label)}</span>` : ''}<span class="when">${esc(ago(run.createdAt?.timestamp))}</span></a>`;
    };
    // Couleur de la card = pire état : échec (prod, puis dev, puis dernier run), sinon en cours, sinon dernier run.
    const worst = ({ run, dep }) => { const rs = [dep.prod, dep.dev, run].filter(Boolean); return rs.find(isRed) || rs.find((x) => ciState(x).live) || run; };
    const here = currentRepo().toLowerCase();
    const env = (dep, k, label) => (dep[k] ? line(dep[k], `<b class="env ${k}">${label}</b>`)
      : `<div class="cirun none"><b class="env ${k}">${label}</b><span class="cis">Aucun déploiement récent</span></div>`);
    const isNew = (row) => cardRuns(row).some((x) => isRed(x) && !ciSeen.has(String(x.id)));
    // Quelle(s) ligne(s) de la card sont en échec non vu : PROD, DEV, et le dernier run s'il est affiché à part.
    const newFails = ({ run, dep }, dup) => [['PROD', dep.prod], ['DEV', dep.dev], ...(dup ? [] : [[clean(run.workflowName || run.name) || 'CI', run]])]
      .filter(([, x]) => x && isRed(x) && !ciSeen.has(String(x.id))).map(([k]) => k);
    const kind = (row) => ({ red: cardRuns(row).some(isRed), live: cardRuns(row).some((x) => ciState(x).live), new: isNew(row) });
    const terms = ciQ.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shown = ci.rows.filter((row) => !terms.length || matchRepo(row.r, terms));
    const n = { all: shown.length, red: 0, live: 0, new: 0 };
    shown.forEach((row) => { const k = kind(row); ['red', 'live', 'new'].forEach((x) => { if (k[x]) n[x]++; }); });
    ciChips.innerHTML = [['all', 'Tous', ''], ['new', 'Non vus', '#d1242f'], ['red', 'En échec', '#cf222e'], ['live', 'En cours', '#bf8700']]
      .map(([id, label, c]) => `<button class="chip${ciView === id ? ' on' : ''}" data-v="${id}">${c ? `<i style="background:${c}"></i>` : ''}${label}<b>${n[id]}</b></button>`).join('');
    // Échecs non vus d'abord, puis échecs, puis le reste ; activité la plus récente en premier dans chaque groupe.
    const rank = (row) => { const k = kind(row); return k.new ? 0 : k.red ? 1 : 2; };
    // Repo de la page courante en tête, puis échecs non vus, échecs, le reste.
    const list = shown.filter((row) => ciView === 'all' || kind(row)[ciView])
      .sort((a, b) => ((b.r.key === here) - (a.r.key === here)) || (rank(a) - rank(b)));
    ciList.innerHTML = list.length ? `<div class="cigrid">${list.map((row) => {
      const { r, run, dep } = row;
      const isHere = r.key === here;
      const dup = run.id === dep.dev?.id || run.id === dep.prod?.id;   // dernier run = déploiement déjà affiché en dessous
      return `
      <div class="cicard${isNew(row) ? ' new' : ''}${isHere ? ' here' : ''}" style="--st:${ciState(worst(row)).color}">
        <a class="cirepo" href="https://github.com/${esc(r.full)}/actions"><span class="owner">${esc(r.owner)}/</span><span class="name">${esc(r.name)}</span>${isHere ? '<span class="cihere">ICI</span>' : ''}${newFails(row, dup).length ? `<span class="cinew">Nouvel échec : ${newFails(row, dup).join(' + ')}</span>` : ''}</a>
        ${dup ? '' : line(run, '')}
        ${dep.dev || dep.prod ? `<div class="cienv${dup ? ' top' : ''}">${env(dep, 'dev', 'DEV')}${env(dep, 'prod', 'PROD')}</div>` : ''}
      </div>`;
    }).join('')}</div>` : `<div class="empty">${ci.rows.length ? 'Aucune card ne correspond à ce filtre.' : ci.loading ? 'Chargement des CI…' : `Aucune CI trouvée dans les repos de vos organisations${ciFilter ? ` (filtre : ${esc(ciFilter)})` : ''}.`}</div>`;
    ciStatus.textContent = ci.loading ? `Mise à jour… ${ci.progress?.[0] || 0} / ${ci.progress?.[1] || '?'} repos`
      : `${ci.rows.length} repo(s) avec CI sur ${ci.checked || 0} interrogé(s)${ciFilter ? ' · filtré' : ''}${ci.errors ? ` · ⚠ ${ci.errors} erreur(s)` : ''}${ci.ts ? ` · maj ${ago(new Date(ci.ts).toISOString())}` : ''}`;
  }

  function toggleCi() {
    if (!ciOv.hidden) { ciOv.hidden = true; return; }
    close();
    ciOv.hidden = false;
    loadCi(false);
    requestAnimationFrame(() => ciQ.focus());
  }
  ciPanel.tabIndex = -1;
  ciBtn.addEventListener('click', toggleCi);
  ciRefresh.addEventListener('click', () => loadCi(true));
  ciSeenBtn.addEventListener('click', () => markSeen(unseenReds()));
  // Poignées de redimensionnement (bords gauche/droit, bas, coin) ; taille mémorisée, double-clic = taille par défaut.
  // Le panneau est centré horizontalement : la largeur change de 2×dx pour que le bord suive la souris.
  let grip = null;
  ciPanel.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.cigrip');
    if (!g || e.button !== 0) return;
    e.preventDefault();
    const r = ciPanel.getBoundingClientRect();
    grip = { g, mode: g.dataset.g, x: e.clientX, y: e.clientY, w: r.width, h: r.height, top: r.top };
    g.classList.add('on');
    g.setPointerCapture(e.pointerId);
  });
  ciPanel.addEventListener('pointermove', (e) => {
    if (!grip) return;
    const dx = e.clientX - grip.x, dy = e.clientY - grip.y;
    if (/[lr]/.test(grip.mode)) {
      const w = grip.w + (grip.mode.includes('l') ? -2 * dx : 2 * dx);
      ciPanel.style.width = `${Math.round(Math.min(Math.max(w, 420), window.innerWidth - 16))}px`;
    }
    if (grip.mode.includes('b')) {
      const h = grip.h + dy;
      ciPanel.style.height = `${Math.round(Math.min(Math.max(h, 260), window.innerHeight * 0.94))}px`;
    }
  });
  const endGrip = () => {
    if (!grip) return;
    grip.g.classList.remove('on');
    grip = null;
    sset(K.ciSize, { w: ciPanel.style.width, h: ciPanel.style.height });
  };
  ciPanel.addEventListener('pointerup', endGrip);
  ciPanel.addEventListener('pointercancel', endGrip);
  ciPanel.addEventListener('dblclick', (e) => {
    if (!e.target.closest('.cigrip')) return;
    ciPanel.style.width = ciPanel.style.height = '';
    sset(K.ciSize, null);
  });
  ciQ.addEventListener('input', () => { renderCi(); ciList.scrollTop = 0; });
  ciChips.addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    ciView = c.dataset.v;
    renderCi();
    ciQ.focus();
  });
  // Vérification de fond : déclenchée par l'alarme horaire du service worker (un seul onglet GitHub), ou au chargement si le cache a plus d'1 h.
  const ciBackground = () => { if (getLogin() && !ci.loading && Date.now() - ci.ts >= CI_CHECK - 5 * 60 * 1000) loadCi(true); };
  // Autres onglets : même cache, mêmes runs vus.
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch[K.ciSeen]) ciSeen = new Set(ch[K.ciSeen].newValue || []);
      if (ch[K.ci] && !ci.loading && ch[K.ci].newValue?.login === getLogin()) ci = { ...ch[K.ci].newValue, loading: false };
      if (ch[K.ci] || ch[K.ciSeen]) { updateCiAlert(); renderCi(); }
    });
  } catch { /* contexte invalidé */ }
  ciGear.addEventListener('click', () => {
    ciSettings.hidden = !ciSettings.hidden;
    ciGear.classList.toggle('on', !ciSettings.hidden);
    if (!ciSettings.hidden) { ciFlt.value = ciFilter; ciFlt.focus(); }
  });
  function applyCiFilter() {
    const v = ciFlt.value.trim();
    if (v === ciFilter) return;
    ciFilter = v;
    sset(K.ciFilter, v);
    ci.ts = 0;   // les repos interrogés changent : on recharge
    loadCi(true);
  }
  ciFlt.addEventListener('change', applyCiFilter);
  ciFlt.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCiFilter(); } });
  ciOv.addEventListener('mousedown', (e) => { if (e.target === ciOv) ciOv.hidden = true; });
  ['keydown', 'keyup', 'keypress'].forEach((t) => ciPanel.addEventListener(t, (e) => e.stopPropagation()));
  ciPanel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (ciQ.value && e.target === ciQ) { ciQ.value = ''; renderCi(); } else ciOv.hidden = true;
    } else if (e.key === '/' && e.target !== ciQ && e.target !== ciFlt) { e.preventDefault(); ciQ.focus(); ciQ.select(); }
    else if (e.key === 'Tab' && e.target === ciQ) {   // Tab : puce suivante, comme dans le menu des repos
      e.preventDefault();
      const ids = ['all', 'new', 'red', 'live'];
      ciView = ids[(ids.indexOf(ciView) + (e.shiftKey ? -1 : 1) + ids.length) % ids.length];
      renderCi();
    }
  });
  ciList.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (a?.dataset.id) markSeen([a.dataset.id]);
    if (!a || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    ciOv.hidden = true;
    go(a.href, false);
  });

  try {
    chrome.runtime.onMessage.addListener((m) => {
      if (m?.type === 'ghrf-toggle') toggle();
      if (m?.type === 'ghrf-ci-check') ciBackground();
    });
  } catch { /* contexte invalidé */ }

  // GitHub (Turbo) remplace le <body> lors des navigations : on accroche l'hôte à <html> et on le ré-attache si besoin.
  function mount() {
    if (!host.isConnected) document.documentElement.appendChild(host);
    if (!navStyle.isConnected) document.documentElement.appendChild(navStyle);
    fab.hidden = ciBtn.hidden = !getLogin();
  }
  new MutationObserver(() => { if (!host.isConnected || !navStyle.isConnected) mount(); }).observe(document.documentElement, { childList: true });

  // Historique "récents" : on note les repos visités (navigation classique ou Turbo).
  let lastPath = '';
  function trackVisit() {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    fab.hidden = ciBtn.hidden = !getLogin();
    const parts = location.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return;
    if (parts[2] === 'actions' && parts[3] === 'runs' && /^\d+$/.test(parts[4] || '')) markSeen([parts[4]]);
    const key = `${parts[0]}/${parts[1]}`.toLowerCase();
    if (state.repos.some((r) => r.key === key)) bumpRecent(key);
  }
  setInterval(() => { trackVisit(); checkProjects(); }, 1000);

  // ---------------------------------------------------------------- init
  (async () => {
    const [cache, p, rc, f, fp, nv, dbg, cf, cc, cs, sz] = await Promise.all([sget(K.cache), sget(K.pins), sget(K.recent), sget(K.filter), sget(K.fab), sget(K.nav), sget(K.debug), sget(K.ciFilter), sget(K.ci), sget(K.ciSeen), sget(K.ciSize)]);
    ciFilter = typeof cf === 'string' ? cf : '';
    if (sz?.w) Object.assign(ciPanel.style, { width: sz.w, height: sz.h || '' });
    if (Array.isArray(cs)) {   // fusion : une page de run a pu être marquée vue avant cette lecture
      const n = ciSeen.size;
      ciSeen = new Set([...cs, ...ciSeen]);
      if (n) sset(K.ciSeen, [...ciSeen]);
    }
    if (cc && cc.login === getLogin() && Array.isArray(cc.rows)) ci = { ...cc, loading: false };
    if (nv && Array.isArray(nv.items) && Array.isArray(nv.hidden)) navCfg = nv;
    applyNav();
    debug = dbg === true;
    pins = Array.isArray(p) ? p : [];
    recent = Array.isArray(rc) ? rc : [];
    filter = typeof f === 'string' ? f : 'all';
    if (fp && typeof fp.left === 'number' && typeof fp.bottom === 'number') fabPos = fp;
    placeFab(fabPos);
    const login = getLogin();
    if (cache && cache.login === login) Object.assign(state, { login, repos: cache.repos || [], owners: cache.owners || [], ts: cache.ts || 0, errors: cache.errors || [] });
    mount();
    trackVisit();
    checkProjects(true);   // l'intervalle a pu passer avant le chargement des réglages
    updateCiAlert();
    if (login) (window.requestIdleCallback || setTimeout)(() => { refresh(false).then(ciBackground); }, { timeout: 4000 });
  })();
})();
