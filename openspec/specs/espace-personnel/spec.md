# espace-personnel

## Purpose

Garder sa map pour soi et la retrouver ailleurs, sans compte.

## Requirements

### Requirement: Map privée

La map SHALL n'être lisible que de son auteur tant qu'il ne la partage pas.

#### Scenario: Non partagée

- **WHEN** un membre de la même équipe cherche à lire la map personnelle
- **THEN** la base refuse la lecture

### Requirement: Lien personnel

Le lien personnel SHALL relier un autre appareil à la map et aux équipes.

#### Scenario: Nouvel appareil

- **WHEN** l'auteur ouvre son lien personnel sur son téléphone
- **THEN** sa map, ses photos et ses équipes s'affichent

### Requirement: Photos facultatives

L'auteur MAY ajouter une photo au centre et cinq photos de branches, réduites à 100 Ko et réencodées sur l'appareil.

#### Scenario: Photo lourde

- **WHEN** l'auteur choisit une photo de 8 Mo
- **THEN** elle est réduite avant l'envoi et ses données cachées disparaissent

### Requirement: Effacement

L'auteur SHALL pouvoir tout effacer, copies comprises.

#### Scenario: Tout effacer

- **WHEN** l'auteur confirme
- **THEN** sa map, ses photos et ses copies disparaissent de la base
