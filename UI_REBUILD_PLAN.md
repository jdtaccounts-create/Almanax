# Almanax — plan de refonte UI

## Périmètre et état

- Refonte locale de l’interface à partir de DofusCompanionUI; BuildPlanner est exclu.
- Logique et données métier conservées : calendrier, période, offres par date/catégorie, cache Almanax, progression, quantités, recettes, allocations de craft, thème et liens DofusDB.
- Catalogue et images communs lus en lecture seule. DofusCompanion possède la synchronisation, le verrou et l’installation/mise à jour de l’application.
- Données Almanax, cache et préférences restent propres à l’app.
- Avancement : UI intégrée, build TypeScript/Vite **PASS**. Revue visuelle humaine : **EN ATTENTE**.

## Composition utilisée

**Primitives stables du package** : `DcFrostPanel`, `DcField`, `DcAction`,
`DcCompactControl`, `DcScrollArea`.

**Créées pour ce chantier dans DofusCompanionUI, expérimentales** :
`DcCheckControl` pour les cases booléennes et `DcItemAction` pour l’identité
actionnable d’une offrande ou d’un ingrédient. Ces deux éléments ne sont ni
validés par l’utilisateur, ni promus, ni certifiés runtime; aucune occurrence
n’est `COVERED`.

Le calendrier, les lignes d’offrandes, les catégories et le workflow de craft
restent des compositions Almanax. `item-card` expérimental n’est pas utilisé.

## Comportement technique

- L’app lit le verrou commun sans l’écrire ni supprimer un verrou expiré.
- L’updater Tauri d’exécution, ses dépendances et ses commandes sont retirés.
- Les paramètres de signature, `createUpdaterArtifacts` et `latest.json` sont conservés pour que DofusCompanion puisse installer la release signée.
- La dépendance UI est épinglée en HTTPS au commit `092485a5a610c41fcaf20c19daba1cf51f44d499` de la branche de revue DofusCompanionUI. GitHub Actions ne peut pas lire le dépôt tant qu’il reste privé sans jeton de lecture inter-dépôts; après la publication publique prévue, cette référence sera accessible anonymement.

## Suivi

| Partie | État |
| --- | --- |
| Recomposition des écrans | Implémentée; revue visuelle requise |
| Calendrier, cache, offres et craft | Conservés; build PASS, parcours métier Windows à vérifier |
| Primitives stables | Intégrées selon leurs contrats; occurrence non encore revue |
| `DcCheckControl` / `DcItemAction` | Créés et utilisés; EXPERIMENTAL, revue requise |
| Tokens nouveaux | Aucun côté app; le package ajoute `--dc-check-control-size` et `--dc-check-control-radius`, EXPERIMENTAL |
| Build TypeScript/Vite | **PASS** (`npm run build`); bundle principal 108.88 kB |
| Build Tauri/Windows et installation signée | Non vérifié |
| Revue utilisateur et marquage `COVERED` | En attente; ne pas préremplir `COVERED` |
