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
