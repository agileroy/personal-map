# equipe

## Purpose

Réserver les maps aux membres de l'équipe.

## Requirements

### Requirement: Accès

La lecture d'une équipe SHALL exiger d'en être membre actif ; y entrer SHALL exiger le lien ou le code en cours.

#### Scenario: Sans invitation

- **WHEN** une personne connaît l'identifiant de l'équipe, mais pas son code
- **THEN** la base refuse l'entrée et la lecture

### Requirement: Copie choisie

L'auteur SHALL choisir, pour chaque équipe, les branches et photos copiées. La copie SHALL être indépendante.

#### Scenario: Deux équipes

- **WHEN** l'auteur partage « Famille » avec une seule de ses deux équipes
- **THEN** l'autre équipe ne la voit pas

### Requirement: Branche ajoutée

Une branche ajoutée après un partage SHALL rester décochée.

#### Scenario: Mise à jour

- **WHEN** l'auteur ajoute une branche puis met à jour une équipe
- **THEN** cette branche n'est partagée que s'il la coche

### Requirement: Retrait

Retirer un membre SHALL effacer sa copie et changer le code.

#### Scenario: Retour

- **WHEN** la personne retirée réutilise l'ancien code
- **THEN** il ne correspond à aucune équipe

### Requirement: Validation

L'animateur MAY exiger de valider chaque entrée.

#### Scenario: En attente

- **WHEN** une personne entre avec le code
- **THEN** elle ne voit rien avant d'être acceptée
