# Déploiement Sehhati sur Vercel + Neon

Guide pas à pas. Ne jamais committer de secret : toutes les valeurs sensibles se saisissent dans Vercel (Environment Variables).

## 1. Prérequis

- Compte GitHub (dépôt **privé** recommandé).
- Compte Vercel.
- Projet Neon avec une base PostgreSQL (région proche des utilisateurs).
- Node.js 22.20+ en local pour le CLI Neon (optionnel).

## 2. Pousser le code sur GitHub

```bash
git init
git add .
git commit -m "Sehhati — application prête pour le déploiement"
git branch -M main
git remote add origin https://github.com/<compte>/<depot-prive>.git
git push -u origin main
```

Vérifier avant le premier commit :

- `.env` et `.env.local` sont bien ignorés (`git status` ne doit pas les lister).
- Aucun secret dans l'historique (`git log -p | grep -i "postgresql://"`).
- `uploads/` et `.pgdata/` sont ignorés.

## 3. Créer le projet Vercel

1. Vercel > **Add New… > Project** > importer le dépôt GitHub privé.
2. Framework détecté : **Next.js**.
3. Ne pas déployer tout de suite : renseigner d'abord les variables.

## 4. Variables d'environnement Vercel

Dans **Project Settings > Environment Variables**, ajouter (Production + Preview) :

| Nom | Rôle |
| --- | --- |
| `DATABASE_URL` | URL Neon **pooled** (`-pooler`), `?sslmode=require` |
| `DIRECT_URL` | URL Neon **directe** (sans `-pooler`), `?sslmode=require` |
| `NEXTAUTH_SECRET` | Secret JWT (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`) |
| `AUTH_SECRET` | Même valeur que `NEXTAUTH_SECRET` |
| `NEXTAUTH_URL` | URL publique du déploiement (voir étape 6) |
| `NEXT_PUBLIC_APP_URL` | Même URL publique |
| `AUTH_TRUST_HOST` | `true` |
| `STT_PROVIDER` | `mock` (ou `openai` / `ai-service`) |
| `LLM_PROVIDER` | `mock` (ou `openai` / `anthropic` / `ollama`) |
| `INLINE_JOBS` | `1` sans Redis |
| `QUEUE_DRIVER` | `db` sans Redis |
| `AUDIO_RETENTION_DAYS` | `7` |
| `TRANSCRIPT_RETENTION_DAYS` | `30` |
| `MAX_AUDIO_MINUTES` | `60` |
| `CRON_SECRET` | Secret du cron de purge |

Optionnelles selon les fournisseurs activés : `REDIS_URL`, `WORKER_POLL_MS`, `JOB_BACKOFF_MS`, `STT_SERVICE_URL`, `STT_API_KEY`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `ANTHROPIC_API_KEY`, `OLLAMA_URL`, `PROMPT_VERSION`, `BLOB_READ_WRITE_TOKEN`.

## 5. Ajouter Vercel Blob (pièces jointes)

1. Vercel > projet > **Storage > Create Database > Blob**.
2. Connecter le store au projet (Production + Preview).
3. Vercel ajoute automatiquement `BLOB_READ_WRITE_TOKEN`.
4. Sans ce jeton, l'application utilise le stockage local `uploads/` (éphémère sur Vercel) : à réserver au développement.

Les fichiers sont stockés en **privé** et servis uniquement via `/api/files/:id`, avec contrôle d'autorisation (médecin auteur, patient lié ou grant `FULL` actif).

## 6. Premier déploiement et URL

1. Cliquer **Deploy**.
2. Récupérer l'URL de production (ex. `https://sehhati-xxxx.vercel.app`).
3. Mettre à jour `NEXTAUTH_URL` et `NEXT_PUBLIC_APP_URL` avec cette URL exacte (https, sans slash final).
4. **Redéployer** (Deployments > … > Redeploy) pour que NextAuth utilise la bonne URL.

> Erreur « There is a problem with the server configuration » = `NEXTAUTH_SECRET`/`AUTH_SECRET` absent ou `NEXTAUTH_URL` incorrect.

## 7. Préparer la base de production

En local, avec `DATABASE_URL`/`DIRECT_URL` de production dans `.env` :

```bash
npm run db:deploy   # prisma migrate deploy
```

Puis, uniquement pour une démo :

```bash
npm run db:seed     # idempotent : ne fait rien si les comptes démo existent
```

`SEED_RESET=1 npm run db:seed` réinitialise les données de démo (destructif — jamais en production réelle).

## 8. Cron de purge (optionnel)

Configurer un cron Vercel (ou externe) appelant :

```
GET /api/cron/purge
Authorization: Bearer <CRON_SECRET>
```

Sans `CRON_SECRET`, l'endpoint répond 401 en production.

## 9. Checklist de test après déploiement

- [ ] `GET /api/auth/providers` renvoie du JSON (pas d'erreur 500).
- [ ] Connexion `dr.alami@demo.ma` / `Demo1234!` → `/fr/doctor`.
- [ ] Connexion `ahmed@demo.ma` / `Demo1234!` → `/fr/patient` (ou `/ar/patient`).
- [ ] Le tableau de bord médecin affiche les consultations.
- [ ] Création d'un brouillon de consultation → visible après rechargement.
- [ ] Upload d'une pièce jointe < 4 Mo → téléchargement via `/api/files/:id`.
- [ ] Upload > 4 Mo → refus 413 (`FILE_TOO_LARGE`).
- [ ] Un patient ne peut pas ouvrir `/api/files/:id` d'un autre patient (403).
- [ ] Relecture IA : une consultation `AI_REVIEW` s'ouvre, modification + validation → `COMPLETED`.
- [ ] La purge audio (bouton « Supprimer l'audio ») renvoie 410 ensuite.
- [ ] `NEXTAUTH_URL` correspond à l'URL affichée dans le navigateur.

## 10. Limites connues

- L'enregistrement audio (MediaRecorder) et son assemblage utilisent le système de fichiers local : sur Vercel (serverless), utiliser le mode manuel ou héberger le worker/stockage audio sur un service persistant.
- Les providers STT/LLM réels nécessitent des clés et, pour l'audio, un service compatible (ai-service / OpenAI).
- Conformité CNDP / loi 09-08 à valider avant tout usage réel avec des données de santé.
