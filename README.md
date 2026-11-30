# FindLiv / Sika Livraison — Backend API (`find-liv_api`)

Backend **NestJS 12 (ESM)** complet propulsant la plateforme de livraison express multiservices **FindLiv / Sika Livraison** (`https://findlivraison.vercel.app/`), conçu avec **PostgreSQL + Prisma ORM**, paiements **Jèko & Espèces (FCFA / XOF)** et suivi GPS temps réel **Socket.IO**.

---

## Fonctionnalités Clés

1. **Authentification Mobile & RBAC (`CLIENT`, `RIDER`, `ADMIN`)**
   - Connexion / Inscription sans mot de passe par numéro de téléphone (`+225...`) + **code SMS OTP à 4 chiffres** (`/api/v1/auth/request-otp`, `/api/v1/auth/verify-otp`).
   - Rotation sécurisée des `refreshToken`, profil utilisateur et connexion email/mot de passe pour le Backoffice Admin (`/api/v1/auth/admin/login`).

2. **Catalogue Multiservices, Zones & Moteur de Devis Dynamique (`/api/v1/catalog`)**
   - 6 services préconfigurés : **Colis licite** (`colis`), **Nourriture** (`repas`), **Pharmacie / Médicaments** (`pharmacie` avec support ordonnance), **Supermarché** (`courses`), **Retrait en Gares routières** (`gares` : UTB, SBTA, CTE, CKS avec numéro de bordereau `waybillCode`), et **Documents administratifs** (`documents`).
   - Calcul de devis instantané en **FCFA (XOF)** basé sur la distance GPS Haversine (ou matrice de zones), l'urgence, la fragilité et le partage commission plateforme / gain net livreur.

3. **Parcours Client Complet (`/api/v1/orders`)**
   - Création de livraison à **3 acteurs** : Donneur d'ordre, Point d'enlèvement **A** (où se trouve l'article + repère visuel + contact) et Point de destination **B** (localisation du destinataire + repère + contact).
   - Suivi en direct par numéro de suivi (`/api/v1/orders/track/:trackingNumber`) avec timeline horodatée, coordonnées GPS du livreur et **code secret à 4 chiffres (`deliveryCode`)** protégé (jamais exposé au livreur).
   - Historique filtrable (`ALL | ACTIVE | DONE`), annulation avant enlèvement, carnet d'adresses favorites (`saved-addresses`) et notation du livreur (1 à 5 étoiles) après livraison.

4. **Espace Livreur Pro (`/api/v1/riders`)**
   - **Onboarding & KYC** : enregistrement du véhicule (`MOTO`, `VOITURE`, `VELO`), immatriculation, zone d'activité et dépôt des pièces (`CNI`, `DRIVER_LICENSE`, `VEHICLE_REGISTRATION`, `INSURANCE`).
   - **Tableau de bord Pro (`/riders/me/dashboard`)** : switch `EN LIGNE / HORS LIGNE`, gains du jour & de la semaine, taux d'acceptation, espèces encaissées à reverser (`cashOnHandXOF`), mission active et demandes à proximité.
   - **Attribution atomique anti-concurrence** (`/riders/missions/:orderId/accept`) empêchant deux livreurs d'accepter simultanément la même course.
   - **Validation de remise par code secret à 4 chiffres** (`/riders/missions/:orderId/deliver`) avec protection anti-bruteforce.
   - **Portefeuille Pro, Cash & Versements** : grand livre comptable (`WalletTransaction`), reversement des commissions espèces en 1 clic via **Jèko** (`/riders/me/settle-cash`) et demandes de retrait Mobile Money (`/riders/me/payouts`).

5. **Paiements Jèko (`https://api.jeko.africa`) & Espèces (`/api/v1/payments`)**
   - Checkout Jèko en centimes XOF (`amountCents`) supportant `WAVE`, `ORANGE`, `MTN`, `MOOV`, `DJAMO` et `JEKO` (avec mode simulation automatique en développement si les clés API ne sont pas encore renseignées).
   - Webhook sécurisé `POST /api/v1/payments/webhooks/jeko` avec vérification cryptographique **`Jeko-Signature` (`HMAC-SHA256`)** sur `rawBody` et table d'idempotence (`WebhookEvent`).
   - Paiement **Espèces (`CASH`)** réglable au départ (`PICKUP`) ou à la livraison (`DROPOFF`).

6. **Temps Réel Socket.IO (`/realtime`), Litiges (`/api/v1/disputes`) & Backoffice Admin (`/api/v1/admin`)**
   - Événements WebSocket : `mission:new`, `mission:taken`, `rider:location`, `order:rider-location`, `order:status-updated`, `notification:new`.
   - Supervision Admin : KPIs temps réel, assignation manuelle de coursier, validation KYC, gestion des tarifs/catégories, traitement des versements livreurs, résolution des litiges et journal d'audit (`AuditLog`).

---

## Démarrage Rapide

### 1. Démarrer PostgreSQL (via Docker ou instance locale)
```bash
docker compose up -d
```
*(Ou mettez à jour `DATABASE_URL` dans `.env` vers votre base PostgreSQL locale / Neon / Supabase).*

### 2. Synchroniser le schéma Prisma & injecter les données initiales
```bash
npm run prisma:generate
npm run prisma:push
npm run prisma:seed
```

### 3. Lancer le serveur en développement
```bash
npm run start:dev
```
- **API Base URL** : `http://localhost:3001/api/v1`
- **Documentation Swagger interactive** : `http://localhost:3001/api/docs`
- **Socket.IO Namespace** : `ws://localhost:3001/realtime`

### 4. Comptes créés par le Seed
- **Admin** : `admin@sikalivraison.ci` / `AdminSika2026!` (`POST /api/v1/auth/admin/login`)
- **Client** : `+2250748778281` (`POST /api/v1/auth/request-otp`)
- **Livreur Pro vérifié** : `+2250701020304` (`POST /api/v1/auth/request-otp`)
