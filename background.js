importScripts('autoreload.js'); // rechargement auto après une mise à jour par le raccourci « Extensions Perso »

// Relaie le raccourci clavier et le clic sur l'icône vers l'onglet GitHub actif.
async function toggle(tab) {
  const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!t?.id || !/^https:\/\/github\.com\//.test(t.url || '')) return;
  chrome.tabs.sendMessage(t.id, { type: 'ghrf-toggle' }).catch(() => {});
}

chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === 'toggle-panel') toggle(tab);
});

chrome.action.onClicked.addListener((tab) => toggle(tab));

// Vérification horaire des CI. Elle tourne dans un onglet GitHub (seul endroit où la session GitHub est utilisable sans token) :
// shortcut: sans onglet github.com ouvert, pas de vérification jusqu'au prochain onglet (qui vérifie au chargement si le cache a > 1 h).
chrome.alarms.get('ghrf-ci', (a) => { if (!a) chrome.alarms.create('ghrf-ci', { periodInMinutes: 60 }); });
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== 'ghrf-ci') return;
  const tabs = await chrome.tabs.query({ url: 'https://github.com/*' });
  const t = tabs.find((x) => x.active) || tabs[0];
  if (t?.id) chrome.tabs.sendMessage(t.id, { type: 'ghrf-ci-check' }).catch(() => {});
});

// Pastille sur l'icône : nombre de CI en échec pas encore regardées.
chrome.runtime.onMessage.addListener((m) => {
  if (m?.type !== 'ghrf-badge') return;
  chrome.action.setBadgeBackgroundColor({ color: '#d1242f' });
  chrome.action.setBadgeText({ text: m.n ? String(m.n) : '' });
});
