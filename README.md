# Almanax

Almanax est une application Windows communautaire, gratuite et non officielle pour préparer les offrandes Almanax de DOFUS sur une période donnée.

## Fonctionnalités

- Chargement des offrandes par date depuis l’API publique Dofusdude.
- Calendrier pour choisir une période et regrouper les offrandes.
- Séparation par équipements, consommables et ressources.
- Quantités possédées et cases à cocher synchronisées.
- Plan de craft récursif avec crafts principaux, sous-crafts et ingrédients.
- Tri des ressources par récoltables, origines de monstres, familles, types et ordre alphabétique.
- Modes clair et sombre.
- Installation et mises à jour d’Almanax gérées par DofusCompanion à partir des releases signées.

## Données partagées

DofusCompanion gère le catalogue commun dans :

```text
%LOCALAPPDATA%\DofusCompanionData
```

Almanax lit le catalogue, les recettes, les panoplies et les images depuis ce dossier. Il n’interroge pas DofusDB pour reconstruire ces données et ne les écrit ni ne les nettoie. Si la synchronisation du launcher est en cours, Almanax attend la fin de l’opération. Si le catalogue est absent ou incomplet, lance DofusCompanion; Almanax détectera ensuite le catalogue disponible.

Les offrandes par date proviennent de Dofusdude. Le fichier `public/data/almanax.json` fournit un cache initial, et l’application conserve localement les résultats par date ainsi que la date de dernière mise à jour. Les préférences, quantités possédées et cases cochées restent propres à Almanax.

## Télécharger

La dernière version Windows est disponible dans les [releases GitHub](https://github.com/jdtaccounts-create/Almanax/releases/latest).

Fichier recommandé : `Almanax_x.x.x_x64-setup.exe` pour l’installation classique Windows.

## Développement

```powershell
npm ci
npm run build
npm run dev
```

Ouvre ensuite `http://127.0.0.1:5175`.

Le smoke test Playwright utilise Microsoft Edge. Après un build frontend, lance un serveur preview sur le port 4175 dans un terminal, puis `npm run smoke` dans un second terminal. Le test fournit un petit catalogue partagé de fixture et simule les réponses de Dofusdude.

La compilation Windows sans paquet est vérifiée par `.github/workflows/windows-ci.yml`. La procédure de build signé et de release est décrite dans [RELEASE.md](RELEASE.md). La clé privée de signature doit rester dans un secret GitHub Actions ou un stockage sécurisé de CI; elle ne doit pas être commitée ni affichée.

## Désinstallation

La désinstallation retire l’application installée. `%LOCALAPPDATA%\DofusCompanionData` n’est pas supprimé, car il est partagé avec les autres applications DOFUS.

## Crédits et droits

Almanax n’est affilié ni à Ankama, ni à DofusDB, ni à Dofusdude. Les crédits détaillés et les mentions de droits figurent dans [NOTICE.md](NOTICE.md).
