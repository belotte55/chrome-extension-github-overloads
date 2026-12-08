# GitHub – Mes repos

Menu flottant sur github.com pour chercher et ouvrir tous vos repos, perso et organisations, privés compris. Pas besoin de token : l'extension utilise votre session GitHub.

## Installation
1. Dézippez le dossier.
2. Allez sur `chrome://extensions` et activez le **Mode développeur**.
3. Cliquez sur **Charger l'extension non empaquetée** et choisissez le dossier de l’extension.
4. Rechargez vos onglets GitHub.

## Utilisation
- Bouton rond en bas à gauche (déplaçable par glisser), **Alt+R**, ou clic sur l'icône de l'extension.
- Recherche floue : « mpg ev » trouve `gcf-mpg-events`.
- `↑` `↓` pour naviguer, `Entrée` pour ouvrir, `Ctrl/⌘+Entrée` pour un nouvel onglet, `Tab` pour changer de filtre, `Échap` pour fermer.
- ☆ pour épingler un repo. Sans recherche, la liste affiche d'abord les épinglés, puis les récemment visités, puis les plus récemment mis à jour.
- Au survol d'un repo : accès direct à PR / Issues / Actions.
- La liste est en cache et se rafraîchit toutes les 15 min. Le bouton ↻ force la mise à jour.
- Sur un repo lié à un ou plusieurs GitHub Projects, un second bouton (vert) apparaît à côté du bouton flottant : il ouvre le projet directement, ou une liste s'il y en a plusieurs.
- Détection des projets : sans token, via votre session (`/<owner>/<repo>/projects` en JSON). Pour plus de fiabilité, collez dans ⚙ un token GitHub avec le scope `read:project` (et autorisé en SSO pour les organisations qui l'exigent) : l'extension utilise alors l'API GraphQL (`projectsV2`), avec repli sur la session en cas d'échec. Les projets fermés sont ignorés. Le token reste dans le stockage local du navigateur. La ligne d'état et l'option « Logs de debug » de ⚙ expliquent pourquoi le bouton est caché.
- ⚙ dans le panneau : réordonner (↑ ↓) et masquer les menus des repos (Code, Issues, Pull requests…). Réglage global, appliqué à tous les repos.

Pour changer le raccourci : `chrome://extensions/shortcuts`.

## Sources des données
- Repos perso : `github.com/<vous>?tab=repositories` (HTML)
- Organisations : `github.com/settings/organizations`
- Repos d'orga : `github.com/orgs/<org>/repositories` (JSON)
- Projets d'un repo : `github.com/<owner>/<repo>/projects` (JSON)

Si GitHub modifie ces pages, l'extension peut cesser de lister des repos. Une ⚠ apparaît alors en bas du panneau, avec le détail au survol.
