# Mes listes

Application statique en français pour créer et gérer des listes de tâches dans Google Drive sous forme de fichiers JSON. L’accès est réservé au compte `donneesdiversesdata@gmail.com`. La connexion utilise OAuth officiel Google : le site ne demande ni ne stocke le mot de passe Google et conserve le jeton d’accès uniquement en mémoire.

## Configuration et déploiement

1. Dans un [projet Google Cloud](https://console.cloud.google.com/), activez **Google Drive API**.
2. Configurez l’écran de consentement OAuth et ajoutez `donneesdiversesdata@gmail.com` aux utilisateurs de test. Créez un client OAuth de type **Application Web** et ajoutez l’origine du site dans les origines JavaScript autorisées (par exemple `https://tommytom-tom.github.io`, sans chemin). Aucun secret client ni URI de redirection n’est nécessaire.
3. Dans **Settings → Secrets and variables → Actions → Variables**, ajoutez `GOOGLE_CLIENT_ID` avec l’identifiant du client OAuth. Cette valeur est publique dans le navigateur ; ne configurez pas de mot de passe Google ni de secret OAuth côté site.
4. Dans **Settings → Pages**, choisissez **GitHub Actions** comme source. Le workflow **Déployer Liste partagée** publie l’application à la racine du site Pages du dépôt.

Pour un essai local, ajoutez `http://localhost:8000` aux origines OAuth, puis lancez `python3 -m http.server 8000 --bind 127.0.0.1` dans ce dossier. Ouvrez <http://localhost:8000>. Le fichier `config.js` contient l’identifiant public utilisé localement et lors d’une publication directe des fichiers ; le workflow GitHub Actions génère sa propre configuration à partir de `GOOGLE_CLIENT_ID`.

## Utilisation

1. Cliquez sur **Se connecter avec Google** et choisissez `donneesdiversesdata@gmail.com`. Le compte est vérifié après la connexion ; les autres comptes ne peuvent pas accéder à l’application.
2. Créez une liste en saisissant son nom. Cliquez sur son nom pour l’ouvrir ou utilisez son menu **⋯** pour la renommer ou la mettre à la corbeille.
3. Cochez une tâche en cliquant sur sa case ou son libellé. Après enregistrement, elle rejoint la section repliable **Terminées**. Le menu **⋯** permet de la renommer ou de la supprimer.
4. Cliquez sur l’icône de chaîne (**Copier le lien**) pour obtenir son adresse directe (`#/liste/<identifiant>`). Elle ouvre la liste après connexion avec le compte propriétaire. Le lien reste valable si la liste est renommée, mais ne rend pas la liste publique et ne change aucun droit Google Drive.

L’icône de dossier à droite du titre ouvre le fichier dans Google Drive, dans un nouvel onglet.

Le format d’une liste est `{"version":1,"tasks":[{"id":"…","title":"…","done":false}]}`. Le fichier est lisible et modifiable directement depuis Google Drive ou tout éditeur JSON ; des données non conformes au format attendu ne pourront pas être ouvertes par l’application. Les listes sont privées dans le Drive du compte Google connecté. L’application ne lit et ne modifie que les fichiers qu’elle a créés. Aucun fichier existant n’est importé ni converti.

Après un enregistrement, l’application affiche les tâches qu’elle vient d’envoyer à Drive. Utilisez la flèche circulaire (**Actualiser**), en haut à droite, pour charger d’éventuelles modifications externes. Évitez de modifier la même liste simultanément dans plusieurs onglets ou éditeurs : chaque enregistrement remplace le fichier JSON entier.
