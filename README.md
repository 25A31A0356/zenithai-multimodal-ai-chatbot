# Zenith AI — Multimodal AI Chatbot

A full-stack AI assistant you can **chat with**, **show images to**, and **talk to**. Every conversation is saved, so you can come back to it later.

- 💬 **Text chat**: multi-turn conversations, answers streamed live, Markdown with tables, lists, links and highlighted code (with a copy button)
- 🖼️ **Images**: attach, drag & drop or paste JPG / PNG / WEBP images, then ask questions about them (several images at once, and follow-up questions keep them in context)
- 🎤 **Voice to text**: record with the mic button. The transcript lands in the input box so you can edit it first. It is **never sent automatically**.
- 🗂️ **History**: search, rename and delete conversations; they load page by page and survive a refresh
- 👍 **Message actions**: copy, regenerate, retry, like/dislike (saved), edit & resubmit
- ⚙️ **Settings**: name, password, light/dark/system theme (saved to your account), voice language, clear history, delete account
- 🔐 **Security**: bcrypt password hashing, HTTP-only cookie sessions, CSRF protection, rate limiting, Zod validation, private image storage, XSS-safe Markdown

**Tech:** React + TypeScript + Vite + Tailwind + shadcn/ui · Node + Express + TypeScript · PostgreSQL + Prisma · OpenAI API or Groq (free)

---

## 1. What you need first

| Tool | Version | Check with |
|---|---|---|
| [Node.js](https://nodejs.org) | 20 or newer | `node -v` |
| [PostgreSQL](https://www.postgresql.org/download/) | 14 or newer | SQL Shell (psql) is installed with it |
| An AI key: **Groq (free, no card)** or OpenAI (paid) | — | https://console.groq.com/keys or https://platform.openai.com/api-keys |

> The app starts **without** an AI key, but sending messages, asking about images and voice input will show
> **"AI is not configured"** until you add one. The app never makes up fake answers.

## 2. Install and run (step by step, Windows / macOS / Linux)

### Step 1: unzip and open the folder
Open a terminal (in VS Code: **Terminal → New Terminal**) inside the `multimodal-ai-chatbot` folder.

### Step 2: create the database (one time only)
Open **SQL Shell (psql)** from the Start menu, press Enter on every question, type the password of the `postgres` user you chose when installing PostgreSQL, then paste:

```sql
CREATE USER chatbot WITH PASSWORD 'chatbot' CREATEDB;
CREATE DATABASE chatbot OWNER chatbot;
```

(`CREATEDB` lets Prisma create a temporary "shadow" database during migrations and lets the tests create their own test database.)

### Step 3: create your `.env` file
```powershell
copy .env.example .env
```
(on macOS/Linux: `cp .env.example .env`)

Open `.env` and change:
1. **`SESSION_SECRET`**: any long random text. You can generate one with:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
2. **An AI key** (you need one of these):
   - **Free:** create a key at https://console.groq.com/keys and paste it after `GROQ_API_KEY=` (starts with `gsk_`).
   - **Paid:** paste an OpenAI key after `OPENAI_API_KEY=` (starts with `sk-`).
   - If both are set, OpenAI is used. Force one with `AI_PROVIDER=groq` or `AI_PROVIDER=openai`.
3. If you used a different database user, password or name, fix `DATABASE_URL` and `TEST_DATABASE_URL`.

> ⚠️ Never share your `.env` file or put it on GitHub. It is already listed in `.gitignore`.
> When you zip the project for a friend, delete `.env`, `node_modules` and `backend/storage` first.

### Step 4: install everything
```powershell
npm install
```

### Step 5: create the database tables
```powershell
npm run db:migrate
```

### Step 6: start the app
```powershell
npm run dev
```
Open **http://localhost:5273** in your browser, click **Get Started** and create an account.

- Frontend (React): http://localhost:5273
- Backend (API): http://localhost:4500 (the frontend forwards `/api` calls to it)

Stop the app with **Ctrl + C** in the terminal.

### Forgot-password emails in development
If `SMTP_HOST` is empty, the reset link is **printed in the terminal** where `npm run dev` runs (look for `[email:console] Reset link:`). Open that link in your browser. To send real emails, fill the `SMTP_*` values in `.env` (any SMTP provider, such as Gmail with an app password, Brevo or Resend SMTP).

## 3. Useful commands

| Command | What it does |
|---|---|
| `npm run dev` | Start backend + frontend with auto-reload |
| `npm run db:migrate` | Apply database migrations (and create new ones after editing `backend/prisma/schema.prisma`) |
| `npm run db:studio` | Open Prisma Studio to browse the database |
| `npm test` | Run backend tests (uses a separate `chatbot_test` database) and frontend tests |
| `npm run typecheck` | TypeScript checks for both apps |
| `npm run build` | Production build of both apps |

## 4. Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `AI_PROVIDER` | `auto` | `auto` uses OpenAI if `OPENAI_API_KEY` is set, otherwise Groq if `GROQ_API_KEY` is set. Or set `openai` / `groq`. |
| `GROQ_API_KEY` | *(empty)* | Free Groq key (https://console.groq.com/keys). Groq is used through its OpenAI-compatible Chat Completions API. Free-tier limits apply (requests per minute/day). |
| `GROQ_CHAT_MODEL` | `qwen/qwen3.8-27b` | Must be a **vision** model for image questions (the `gpt-oss` models on Groq are text-only). |
| `GROQ_TRANSCRIBE_MODEL` | `whisper-large-v3-turbo` | Whisper speech-to-text on Groq (`whisper-large-v3` is a bit more accurate, slower). |
| `OPENAI_API_KEY` | *(empty)* | Your OpenAI key (paid). |
| `OPENAI_CHAT_MODEL` | `gpt-6-luna` | Vision-capable chat model (used through the OpenAI **Responses API** with streaming). Set `gpt-6.2-sol` or `gpt-6.2-astra` for stronger answers. |
| `OPENAI_TRANSCRIBE_MODEL` | `gpt-transcribe` | Speech-to-text model (`whisper-1` and `gpt-4o-*-transcribe` still work until OpenAI shuts them down on 2027-02-26). |
| `OPENAI_BASE_URL` | *(empty)* | Optional OpenAI-compatible endpoint (for example a proxy or Azure-style gateway). |
| `AI_TIMEOUT_MS` | `90000` | Abort an AI request after this many milliseconds. |
| `AI_CONTEXT_MESSAGES` / `AI_CONTEXT_IMAGES` | `30` / `4` | How much history and how many recent images are sent as context. |
| `MAX_IMAGE_MB` / `MAX_IMAGE_DIMENSION` / `MAX_IMAGES_PER_MESSAGE` | `10` / `8000` / `4` | Upload limits. |
| `STORAGE_DRIVER` | `local` | `local` = private folder `backend/storage/`; `s3` = private S3 bucket (`S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`). |
| `COOKIE_SAMESITE` | `lax` | Use `none` only if frontend and backend are on different domains (HTTPS required). |

Model names change over time. Check https://developers.openai.com/api/docs/models and update the two model variables if needed (models were picked from that page in December 2026).

## 5. Project structure

```
multimodal-ai-chatbot/
├── .env.example            ← copy to .env
├── backend/
│   ├── prisma/schema.prisma   ← database tables
│   ├── prisma/migrations/     ← SQL migrations
│   ├── src/
│   │   ├── config/        env (validated with Zod), Prisma client
│   │   ├── controllers/   request handlers (auth, conversations, messages, ai, users, attachments)
│   │   ├── middleware/    auth, CSRF, rate limits, uploads, errors
│   │   ├── routes/        all REST routes
│   │   ├── services/      OpenAI, chat/streaming, images, audio, storage, email, auth
│   │   ├── validators/    Zod schemas
│   │   ├── utils/  types/
│   │   ├── app.ts         Express app
│   │   └── server.ts      starts the server
│   └── tests/             API tests (Vitest + Supertest)
└── frontend/
    └── src/
        ├── components/    UI (shadcn-style components in components/ui), chat, layout
        ├── pages/         Landing, Login, Signup, Forgot/Reset password, Chat, Settings
        ├── layouts/       auth split-screen layout, app layout with sidebar
        ├── hooks/         useChat (streaming), useVoiceRecorder, …
        ├── context/       auth + theme
        ├── services/      API client (CSRF, SSE)
        ├── utils/  types/
```

## 6. API

Every endpoint except signup/login/forgot/reset checks the session cookie, and every resource is checked for ownership (another user's IDs return 404). All `POST`/`PATCH`/`DELETE` requests need the `X-CSRF-Token` header from `GET /api/auth/csrf`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/auth/csrf` | Get a CSRF token |
| POST | `/api/auth/signup` · `/login` · `/logout` · `/forgot-password` · `/reset-password` | Authentication |
| GET | `/api/auth/me` | Current user + preferences |
| POST / GET | `/api/conversations` | Create / list (`?search=&cursor=&limit=`) |
| GET / PATCH / DELETE | `/api/conversations/:id` | Open (with messages) / rename / delete |
| DELETE | `/api/conversations` | Clear all history |
| GET / POST | `/api/conversations/:id/messages` | List / send (non-streaming JSON reply) |
| POST | `/api/messages/:id/feedback` | `{ rating: "LIKE" \| "DISLIKE" \| null }` |
| POST | `/api/messages/:id/regenerate` | New answer (SSE stream), also used for Retry |
| POST | `/api/ai/chat` | Text message → streamed answer (SSE). `editMessageId` = edit & resubmit |
| POST | `/api/ai/image-question` | Multipart `images[]` + `question` → streamed answer (SSE) |
| POST | `/api/ai/transcribe` | Multipart `audio` (+ `language`) → `{ text }` |
| GET | `/api/ai/status` | Whether AI is configured + upload limits |
| GET | `/api/attachments/:id` | Private image (owner only) |
| PATCH | `/api/users/me` · `/me/password` · `/me/preferences` | Settings |
| DELETE | `/api/users/me` | Delete account (password required; cascades data + files) |

**SSE events** (chat, image-question, regenerate): `meta` → many `delta` → `done` (or `error`) → optional `title`.

## 7. Security notes

- Passwords hashed with **bcrypt** (12 rounds); strong-password rule on signup/reset/change.
- Sessions are random tokens in an **HTTP-only, SameSite** cookie; only a SHA-256 hash is stored in the database. Logout, password reset and password change revoke sessions.
- **CSRF**: signed double-submit token required on every state-changing request.
- **Rate limits** on login/signup/reset (20 per 15 min), AI calls (20 per minute per user) and the whole API.
- **Uploads**: images are decoded with `sharp` to check the real format, size and dimensions (the extension is not trusted). They are re-encoded, which also strips EXIF/GPS data, and stored privately. Audio is checked by its file signature and never stored.
- **Markdown** never renders raw HTML; `javascript:` links are removed.
- **Privacy**: only message text, images and voice recordings go to the AI provider (OpenAI with `store: false`, or Groq). Your name and email are never sent. Free tiers may have different data-use terms; check the provider's policy before sending private content.
- API keys live only in the backend `.env`; the frontend only sees `VITE_*` variables.
- Prisma parameterises every query (no SQL injection); errors shown to users never include internals.

## 8. Deployment (documentation only)

The recommended setup: **Vercel** (frontend) + **Render or Railway** (backend) + **Neon or Supabase** (PostgreSQL) + **AWS S3** (images).

### Database: Neon or Supabase
1. Create a project and copy the **connection string** (use the pooled one for the app, and add `?sslmode=require`).
2. Use it as `DATABASE_URL` on the backend host. Migrations run with `npm run db:deploy`.

### Files: AWS S3
1. Create a bucket and keep **Block all public access** turned on (the backend streams images to their owners).
2. Create an IAM user with `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on `arn:aws:s3:::YOUR_BUCKET/*`.
3. Set `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.

### Backend: Render (or Railway)
- **Root directory**: the project root. **Build command**: `npm install && npm run build -w backend && npm run db:deploy`
- **Start command**: `npm start`
- **Environment**: every variable from `.env.example` with production values, plus `NODE_ENV=production` and `FRONTEND_URL=https://your-app.vercel.app`.
- Render/Railway provide HTTPS. Long streaming answers work there because the server sends a heartbeat every 15 s.

### Frontend: Vercel
- **Root directory**: `frontend`. **Build command**: `npm run build`. **Output**: `dist`.
- **Recommended:** keep cookies same-site by proxying the API. Edit `frontend/vercel.json`, replace `YOUR-BACKEND-HOST` with your Render/Railway URL, and leave `VITE_API_URL` empty. Keep `COOKIE_SAMESITE=lax`.
- **Alternative:** set `VITE_API_URL=https://your-backend.onrender.com` on Vercel and `COOKIE_SAMESITE=none` on the backend. This requires HTTPS on both, and some browsers block third-party cookies, so the proxy option is more reliable.

### Single server (simplest)
Run `npm run build`, then `NODE_ENV=production npm start`. The backend also serves `frontend/dist`, so the whole app runs on one port.

## 9. Testing

```powershell
npm test
```
- **Backend (19 tests)**: signup/login/logout, CSRF, strong passwords, duplicate emails, forgot/reset flow, per-user ownership on every endpoint, streaming chat + saved history, multi-turn context, edit & resubmit, regenerate/retry, feedback, image validation (fake/corrupted/GIF/oversized), multiple images + follow-ups, private image access, transcription validation, clear history and account deletion with file cleanup, and the "AI not configured" error.
- **Frontend (5 tests)**: XSS-safe Markdown, code-block copy button, SSE parser, upload checks.

The backend tests never call a real AI API: they swap in a scripted test double (only allowed when `NODE_ENV=test`) to check the app's own streaming and saving logic. Real answers can only be checked with your own API key.

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| `Could not connect to PostgreSQL` | Is the PostgreSQL service running? Is `DATABASE_URL` correct? |
| `P3014 … shadow database` during `db:migrate` | Give the DB user CREATEDB: `ALTER USER chatbot CREATEDB;` in psql |
| "AI is not configured" | Put your key in `GROQ_API_KEY` (free) or `OPENAI_API_KEY` in `.env` and restart `npm run dev` |
| "The AI service is busy or your quota is used up" | Groq free-tier limit reached. Wait a minute (or until tomorrow for the daily limit) |
| "The configured AI model was not found" | Update `GROQ_CHAT_MODEL` / `GROQ_TRANSCRIBE_MODEL` (or the `OPENAI_*` ones) to a model your account can use |
| Port 4500 or 5273 already in use | Change `PORT` in `.env` (and the proxy target in `frontend/vite.config.ts`), or close the other app |
| Microphone does nothing | Allow microphone access for `localhost` in the browser (lock icon in the address bar) |
