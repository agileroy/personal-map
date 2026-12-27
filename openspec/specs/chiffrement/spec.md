# chiffrement

## Purpose

Empêcher l'administrateur et l'hébergeur de lire les contenus.

## Requirements

### Requirement: Contenu

Prénoms, noms d'équipe, maps, photos et codes SHALL être chiffrés sur l'appareil (AES-256-GCM).

#### Scenario: Lecture de la base

- **WHEN** l'administrateur ouvre la console Firebase
- **THEN** il ne voit que des textes chiffrés et des identifiants aléatoires

### Requirement: Secrets

Les secrets SHALL rester dans la partie de l'adresse après le #, retirée dès l'ouverture.

#### Scenario: Ouverture d'un lien

- **WHEN** un membre ouvre un lien d'invitation
- **THEN** le code n'est pas envoyé au serveur web et disparaît de la barre d'adresse
