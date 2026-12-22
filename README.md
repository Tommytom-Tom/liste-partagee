# Liste partagée

Frontend statique en français, sans backend. La connexion passe par la fenêtre officielle de Google : le site ne demande pas le mot de passe et garde le jeton OAuth en mémoire seulement. Le scope `drive.file` permet d’autoriser le fichier choisi sans donner au site accès à l’ensemble du Drive.

## Configuration et déploiement

1. Dans un même [projet Google Cloud](https://console.cloud.google.com/), activez **Google Drive API**, **Google Sheets API** et **Google Picker API**.
2. Configurez l’écran de consentement et créez un **client OAuth de type Application Web**. Ajoutez `https://leolhommeutopios.github.io` comme origine JavaScript autorisée (sans le chemin du dépôt), ou l’origine de votre propre site Pages. Aucun secret client ni URI de redirection n’est nécessaire. En mode *Test*, ajoutez les comptes des collaborateurs aux utilisateurs de test. Pour permettre la connexion de comptes externes sans les ajouter un à un, configurez l’audience externe et publiez l’application OAuth.
3. Créez une clé API pour Google Picker. Restreignez-la à **Google Picker API** et à l’origine du site dans les restrictions de type **Sites Web**, par exemple `https://leolhommeutopios.github.io/*`.
4. Dans **Settings → Secrets and variables → Actions → Variables**, ajoutez `GOOGLE_CLIENT_ID` (identifiant du client OAuth), `GOOGLE_PICKER_API_KEY` (clé API restreinte) et `GOOGLE_PROJECT_NUMBER` (numéro numérique du projet, pas son nom). Ces trois valeurs sont publiques dans le navigateur ; n’ajoutez pas de secret OAuth.
5. Dans **Settings → Pages**, choisissez **GitHub Actions** comme source. Une fois le workflow présent sur la branche par défaut, lancez **Déployer Liste partagée** depuis l’onglet **Actions**. Le workflow publie cette application seule à la racine du site Pages du dépôt ; si le site héberge déjà autre chose, adaptez le workflow avant de le lancer.

Pour un essai local, renseignez `config.js` sans committer votre configuration personnelle, ajoutez `http://localhost:8000` aux origines OAuth et `http://localhost:8000/*` aux restrictions de la clé de développement, puis lancez `python3 -m http.server 8000 --bind 127.0.0.1` dans ce dossier. Ouvrez <http://localhost:8000>.

## Préparer une liste dans Google Sheets

1. Créez un fichier Google Sheets et renommez son onglet `TODO`.
2. Saisissez `id`, `tache`, `terminee`, `supprimee` dans les cellules **A1, B1, C1, D1**, dans cet ordre. Laissez les lignes suivantes vides : ajoutez les tâches depuis le site.
3. Dans **Partager**, accordez le rôle **Éditeur** aux personnes voulues ou choisissez **Toute personne disposant du lien → Éditeur** pour une liste ouverte. Ne stockez pas de données sensibles dans un fichier ouvert par lien. Les règles Google Workspace peuvent limiter le partage externe.

## Utilisation

1. Copiez le lien du fichier Google Sheets, collez-le dans le site, puis cliquez sur **Ouvrir la liste** et connectez-vous avec Google. Vous pouvez remplacer le lien pour ouvrir une autre liste dans la même session.
2. Au premier accès, Google peut demander d’autoriser le fichier avec son sélecteur. S’il n’y apparaît pas, ouvrez d’abord le fichier dans Google Drive avec le même compte. Le site permet aussi de copier un lien qui préremplit le champ pour les collaborateurs.
3. Vous pouvez ajouter, renommer, cocher et supprimer des tâches. Chaque action est enregistrée dans Google Sheets. Le bouton **Actualiser** récupère les modifications des autres personnes. Seul le propriétaire peut mettre le fichier entier à la corbeille depuis le site.

Le site ne crée pas de fichier et ne change pas ses permissions. Les fichiers créés par la version précédente restent compatibles sans changer leur structure. Évitez de déplacer les colonnes ou de réordonner les lignes directement dans Google Sheets.
