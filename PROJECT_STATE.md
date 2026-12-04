# État du projet — Almanax

## Données et responsabilités

DofusCompanion possède le catalogue et les images sous `%LOCALAPPDATA%\DofusCompanionData`, la synchronisation, le verrou et l’installation/mise à jour des applications. Almanax les lit en lecture seule. Son cache d’offrandes par date, ses métadonnées de provenance, ses préférences, quantités et cases restent propres à l’app. `almanax.json`, `harvestable_resources.json` et `resource_origins.json` restent des données propres à Almanax.

Le moteur Sync embarqué, sa ressource Windows, les écritures/suppressions d’assets communs et l’updater Tauri d’exécution ont été retirés. `latest.json` et les paquets signés restent le canal de distribution consommé par le launcher.

## Refonte UI

Le layout a été reconstruit autour de `DcFrostPanel`, `DcField`, `DcAction`, `DcCompactControl` et `DcScrollArea` (stables selon le package), plus `DcCheckControl` et `DcItemAction` (expérimentaux, créés dans DofusCompanionUI pour ce chantier). Le calendrier, les lignes d’offrandes et le plan de craft restent des compositions Almanax.

La dépendance UI est épinglée au commit de revue 092485a5a610c41fcaf20c19daba1cf51f44d499 via HTTPS. Le workflow Windows consomme le secret Actions DOFUSCOMPANION_UI_READ_TOKEN pour lire le dépôt privé, puis supprime les identifiants Git temporaires après npm ci. Le jeton doit avoir uniquement Contents: Read sur DofusCompanionUI et être ajouté à chaque dépôt consommateur. Aucun composant expérimental n’est déclaré conforme et aucune occurrence applicative n’est marquée COVERED.

## Vérifications et limites

- Build de DofusCompanionUI : **PASS** (`npm run build`, typecheck, bundle Vite et déclarations de types).
- `npm run build` d’Almanax : **PASS** (Vite; bundle principal 108.88 kB).
- `rustfmt`, `cargo metadata`, JSON Tauri et `git diff --check` : **PASS**.
- GitHub Actions Windows : la précédente exécution s’est arrêtée avant compilation car le dépôt UI privé était inaccessible. Le workflow prend maintenant en charge le secret DOFUSCOMPANION_UI_READ_TOKEN; après l’avoir ajouté au dépôt, relancer le job Windows.
- Revue visuelle humaine : en attente; les nouveaux contrôles restent expérimentaux.
- Les données d’offrandes et le calendrier n’ont pas été reconstruits ni importés dans le package commun.
- Aucune suite de tests n’a été exécutée dans cette passe.
- Branche de revue poussée sur le dépôt GitHub existant; aucune visibilité modifiée, aucune signature ou release créée.
