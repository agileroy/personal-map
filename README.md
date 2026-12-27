# personal-map

**Personal maps** en ligne pour faire connaissance en équipe, sans publicité ni compte : chacun remplit quelques branches sur lui (parcours, loisirs, valeurs…), la carte se dessine toute seule, et il choisit ce que voit chaque équipe.

**Site : https://agileroy.github.io/personal-map/**

## Fonctionnement

- **Ma map** : 10 branches au plus, 8 éléments par branche, une photo au centre et 5 photos de branches, toutes facultatives. Elle reste privée tant qu'on ne la partage pas, et s'exporte en image.
- **Équipes** : on y entre avec un lien ou un code de 10 caractères. L'animateur peut valider chaque entrée, retirer un membre (le code change alors) ou passer la main.
- **Partage** : on coche les branches et les photos à montrer. Chaque équipe reçoit sa propre copie, indépendante : une modification n'y arrive qu'avec « Mettre à jour », et une branche ajoutée depuis reste décochée.
- **Mode atelier** : la map de chacun s'ouvre chez tous à tour de rôle, dans un ordre tiré au sort, avec un minuteur.
- **Lien personnel** : sans compte, c'est lui qui ouvre sa map sur un autre appareil. Navigateur effacé et lien perdu : la map est irrécupérable.
- **Durée** : une équipe ou un espace personnel s'efface après 12 mois sans visite, ou tout de suite à la demande.
- **Mode démo** : avec `?demo` dans l'adresse, l'outil fonctionne sans Firebase ; chaque onglet est une personne. Les règles d'accès n'y sont pas appliquées.

## Protection des données

Tout contenu personnel (prénoms, noms d'équipe, maps, photos, codes) est chiffré dans le navigateur, en AES-256-GCM, avant l'envoi.

- Une clé aléatoire par équipe. Le code d'invitation (PBKDF2, 600 000 itérations) ne sert qu'à remettre cette clé aux nouveaux membres : le changer n'affecte pas les membres actuels.
- Un secret personnel aléatoire donne l'identifiant de la personne, la preuve exigée par la base et la clé de sa map.
- Les liens portent leur secret après le `#` : il n'est pas envoyé au serveur web, et il est retiré de l'adresse à l'ouverture.
- Les règles de la base réservent chaque équipe à ses membres actifs, indépendamment du chiffrement.
- Les photos sont réencodées sur l'appareil, ce qui retire le lieu, la date et le modèle de l'appareil.

**Limites.** L'administrateur voit des identifiants aléatoires, des dates de visite, le nombre de membres et la taille des contenus. Le chiffrement suppose que le code publié sur le site est bien celui de ce dépôt. Un membre peut faire une capture d'écran, et une personne retirée garde ce qu'elle a déjà vu.

## Architecture

Site statique (HTML/CSS/JavaScript, sans build) publié sur GitHub Pages, ni CDN ni traceur. Seul service tiers : Firebase Realtime Database (connexion anonyme), projet `roti-vleroy`, partagé avec les outils frères.

- `site/js/crypto.js` : clés et chiffrement ; `site/js/map-core.js` : logique pure ; `site/js/map-store.js` : actions sur la base ;
- `site/js/map-draw.js` : placement et dessin de la map (large et étroit), export PNG ; `site/js/photo.js` : réduction des photos ;
- `site/js/firebase-db.js` (seul module qui parle à Firebase), `site/js/memory-db.js` (même interface en mémoire, tests et démo) ;
- `site/js/ui.js` : interface ; `site/vendor/qrcode-generator-1.4.4.js` : QR code (licence MIT).

Les règles de sécurité sont écrites et publiées **depuis le dépôt `roti`** (`database.rules.json`, branche `personalmap`). Ce dépôt en garde une copie dans `tests/database.rules.json`, à recopier après chaque modification.

```
personalmap/devices/{uid}                  { person, secret }     relie un navigateur à une personne
personalmap/persons/{pid}                  secret, map*, photos/{0..5}*, teams/{tid}*
personalmap/teams/{tid}/meta               { host, createdAt, approval, name* }
personalmap/teams/{tid}/code*              code en cours, lisible par l'animateur
personalmap/teams/{tid}/members/{pid}      { status: active | pending, name*, invite }
personalmap/teams/{tid}/maps/{pid}*, photos/{pid}/{0..5}*, stage { order, index, until }
personalmap/invites/{iid}                  { team, wrap* }
personalmap/expiry/{teams|persons}/{id}    { seen }               dernière visite, pour la purge
                                           * chiffré
```

## Développement

```sh
npm test                                          # logique, accès sous les règles, chiffrement, dessin
python3 -m http.server 8765 --directory site      # puis http://localhost:8765/?demo
```

Chaque push sur `main` lance les tests puis publie `site/` ; un test en échec bloque la publication. Le comportement attendu est décrit dans `openspec/specs/` ([OpenSpec](https://github.com/Fission-AI/OpenSpec)).

## Crédits

Personal Maps est une pratique de [Management 3.0](https://management30.com/practice/). Outil indépendant : textes et dessins originaux.
