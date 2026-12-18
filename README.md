# Relevage Coils Contrisson

Application de gestion des wagons, bobines et chargements de Contrisson.

## Prérequis

- Node.js 18 ou plus récent
- npm

## Installation et lancement

```sh
npm ci
npm run build
npm start
```

Le serveur écoute sur `127.0.0.1:7677` par défaut. Définissez `HOST` et `PORT`
pour adapter l’écoute à votre déploiement. L’accès depuis un navigateur nécessite
un reverse proxy vers le serveur.

## Données locales

Les données d’exploitation, les bases SQLite, les imports Excel et les empreintes
de mots de passe résident dans `data/`. Ce dossier est ignoré par Git et doit être
sauvegardé séparément. Ne publiez pas une instance sans configurer ses mots de
passe.
