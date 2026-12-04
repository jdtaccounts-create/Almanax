# Publication d’Almanax

## Identité et signatures

- Dépôt GitHub : `jdtaccounts-create/Almanax`
- Identifiant Tauri : `fr.moufle.almanax`
- Canal de distribution : `latest.json` et artefacts Tauri signés

La clé publique est enregistrée dans `src-tauri/tauri.conf.json`. La clé privée
doit rester dans le secret du service de signature; ne jamais l’ajouter au dépôt,
aux artefacts, aux journaux ou aux messages.

## Chaîne de release

1. Mettre à jour la version dans `package.json`, `package-lock.json`, `src-tauri/Cargo.toml` et `src-tauri/tauri.conf.json`.
2. Exécuter `npm run build` et les vérifications de release sous Windows.
3. Charger `TAURI_SIGNING_PRIVATE_KEY` (et le mot de passe éventuel) uniquement pendant le build signé.
4. Exécuter `npm run build:signed` dans un environnement de signature sécurisé.
5. Vérifier les installateurs NSIS/MSI, leurs signatures et `latest.json`.
6. Joindre l’installateur et `latest.json` à la release GitHub de la version.

`latest.json`, la clé publique, `createUpdaterArtifacts` et le script de build
signé restent nécessaires au canal consommé par DofusCompanion. Almanax ne
contient plus l’updater Tauri d’exécution : seul le launcher recherche,
télécharge et installe Almanax. La configuration `plugins.updater` conserve les
paramètres de signature et d’empaquetage; l’interface d’Almanax ne vérifie pas
ce flux.

Le workflow `.github/workflows/windows-ci.yml` construit un installateur Windows
de vérification sans clé privée. Le workflow `.github/workflows/release.yml`
publie l’installateur NSIS signé et `latest.json` lorsqu’un tag `v0.1.21` est
poussé. Il utilise le secret Actions `TAURI_SIGNING_PRIVATE_KEY` et, si la clé
est protégée, le secret facultatif `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

Le script accepte `ALMANAX_TAURI_SIGNING_KEY` comme chemin vers un fichier de clé
externe. Il ne contient aucune clé et n’inscrit pas sa valeur dans les journaux.


Le package partagé est épinglé à la révision de revue 092485a5a610c41fcaf20c19daba1cf51f44d499. Si DofusCompanionUI reste privé, configure le secret Actions DOFUSCOMPANION_UI_READ_TOKEN avec seulement Contents: Read sur ce dépôt; si le dépôt est public, ce secret est inutile.

## Données

Almanax lit le catalogue et les images de
`%LOCALAPPDATA%\DofusCompanionData` en lecture seule. DofusCompanion possède la
synchronisation, les verrous et la mise à jour des applications. Le cache des
offrandes Almanax, les préférences et la progression restent propres à Almanax.
