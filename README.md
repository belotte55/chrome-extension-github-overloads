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
- Détection des projets, sans token (via votre session) : d'abord les projets liés au repo (onglet « Projects »), sinon les projets ouverts du propriétaire (orga ou user) qui contiennent des issues/PR de ce repo (20 premiers projets, 1re page d'items). Les projets fermés sont ignorés. La ligne d'état et l'option « Logs de debug » de ⚙ expliquent pourquoi le bouton est caché.
- Bouton jaune/violet ▶ à côté du bouton flottant : une card par repo de vos organisations (activité la plus récente en haut), bordure colorée selon l'état du dernier run : dernier run (workflow, titre), puis, s'il y en a, dernier déploiement DEV et PROD (statut, branche, auteur). Déploiement = workflow dont le nom ou le fichier contient « deploy » ou « CD » ; environnement lu dans le nom du run (production, development/staging, both), sinon d'après la branche (main/master = prod). Si la 1re page des runs ne suffit pas, la page du workflow de déploiement est lue aussi. Lu via `/<owner>/<repo>/actions` (JSON, avec votre session) sur les 50 repos d'orga non archivés mis à jour le plus récemment ; cache 2 min, ↻ pour forcer. Vérification de fond toutes les heures (dans un onglet GitHub ouvert) : s'il y a du rouge (échec du dernier run ou du dernier déploiement DEV/PROD) pas encore regardé, le bouton pulse avec le nombre en rouge, la même pastille apparaît sur l'icône de l'extension, et la card est encadrée avec « Nouvel échec : PROD / DEV / <workflow> » ; chaque ligne en échec est surlignée en rouge avec son statut. Un échec devient « vu » quand on ouvre la page du run (depuis la card ou ailleurs), ou avec ✓ « Tout marquer comme vu ». Résultats et runs vus en cache local, partagés entre onglets. Dans la fenêtre : champ de recherche floue sur les repos (`/` pour y revenir), puces Tous / Non vus / En échec / En cours avec compteurs (`Tab` pour passer de l'une à l'autre), échecs non vus en tête puis échecs, progression du chargement. Couleur de la card = pire état (échec PROD, puis DEV, puis dernier run ; sinon en cours). Repo de la page courante en tête (« ICI »). Le dernier run n'est affiché que s'il diffère des déploiements DEV/PROD ; ces lignes montrent le titre du run, la branche, le commit, l'auteur et la durée (statut au survol). Fenêtre redimensionnable par ses bords gauche/droit, le bas ou le coin, taille mémorisée (double-clic sur un bord : taille par défaut). Les repos sans aucun workflow ne comptent pas comme des erreurs. ⚙ : filtrer les repos par motifs séparés par des virgules (`back-*`, `!*-old` pour exclure, `orga/*` pour cibler une orga), appliqué avant la limite des 50.
- ⚙ dans le panneau : réordonner (↑ ↓) et masquer les menus des repos (Code, Issues, Pull requests…). Réglage global, appliqué à tous les repos.

- Page d'un run GitHub Actions : graph plus lisible. Matrices et groupes de la barre « All jobs » dépliés, noms raccourcis à la fin du chemin (tronqués avec … sans masquer la durée ; « 🖥️ Deploy (ubuntu@IP) » affiche l'IP sur une 2e ligne, en monospace), titres de matrice sans le template `${{ … }}` brut, trait coloré par type de job (déploiement vert, build orange, check violet, préparation gris, d'après le premier emoji du nom, sinon un mot-clé), fond rouge/bleu pour production/development, jobs sautés estompés, barre de durée sous chaque job. Si un job échoue : bandeau rouge avec les liens vers les jobs en échec, job encadré en rouge et ❌ dans le titre de l'onglet.
- Page Actions d'un repo (`/<owner>/<repo>/actions`) : un bouton ▶ par workflow lançable à la main (`workflow_dispatch`), à côté de « New workflow ». Le clic ouvre sur place le formulaire de « Run workflow » (branche + inputs lus chez GitHub, rechargés si on change de branche). Branche et inputs à choix sélectionnés comme dans le menu des repos : recherche floue avec surbrillance, ↑ ↓ Entrée Échap, branche par défaut puis 5 dernières branches lancées en tête ; rien n'est lancé sans « Lancer ». ⌘/Ctrl+clic : page du workflow avec le formulaire de GitHub déplié. La liste des workflows lançables est en cache (24 h, ou jusqu'à ce que la liste des workflows du repo change).

Pour changer le raccourci : `chrome://extensions/shortcuts`.

## Sources des données
- Repos perso : `github.com/<vous>?tab=repositories` (HTML)
- Organisations : `github.com/settings/organizations`
- Repos d'orga : `github.com/orgs/<org>/repositories` (JSON)
- Projets d'un repo : `github.com/<owner>/<repo>/projects` (JSON)

Si GitHub modifie ces pages, l'extension peut cesser de lister des repos. Une ⚠ apparaît alors en bas du panneau, avec le détail au survol.
