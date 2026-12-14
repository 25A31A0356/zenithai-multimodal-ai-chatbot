# Zenith AI — Multimodal AI Chatbot

A full-stack, privacy-first multimodal AI assistant supporting **streaming text chat**, **multi-image vision analysis**, **voice-to-text transcription**, and **encrypted, storage-optimized conversation history**.

---

## Key Features

- **Streaming Text Chat**: Multi-turn conversations streamed over Server-Sent Events (SSE) with XSS-safe Markdown (`react-markdown`, `remark-gfm`), syntax-highlighted code blocks (`highlight.js` + one-click copy), auto-generated titles, edit & resubmit, regenerate/retry, and like/dislike feedback.
- **Multi-Image Vision Q&A**: Attach, drag & drop, or paste up to `4` images (`JPG`, `PNG`, `WEBP`, max `10 MB` / `8000×8000 px` each) and ask follow-up questions with visual context retained across turns.
- **Voice-to-Text Input**: Record microphone audio in the browser (`MediaRecorder`, up to `300s`, 14 language options or auto-detect). Audio is validated by container signature and transcribed into the input box for review before sending—never auto-sent.
- **Temporary (Incognito) Chat Mode**: Optional **Temporary** toggle keeps text and image turns in memory only, writing **zero** rows to PostgreSQL and **zero** files to storage.
- **Conversation Management**: Search across encrypted titles and messages, cursor-paginated sidebar history, rename, delete, and clear all history.
- **Server-Side Envelope Encryption & Storage Optimization**:
  - **Zero Plaintext Chat Storage**: Titles, message content, error messages, rolling summaries, attachment filenames, and feedback comments are **Brotli-compressed** and **AES-256-GCM encrypted** into PostgreSQL `BYTEA` using per-user 256-bit Data Encryption Keys (`User.encryptedDek`) wrapped by `CHAT_MASTER_KEY` and bound via Additional Authenticated Data (AAD).
  - **Encrypted, Deduplicated WebP Media**: Uploaded images are decoded with `sharp` (stripping EXIF/GPS metadata), normalized to WebP (`2048×2048`), deduplicated per user via SHA-256 (`contentHash`), encrypted with AES-256-GCM before local/S3 storage, and deleted only when the last reference is removed.
  - **Cold Conversation Chunking & Rolling Summaries**: Conversations keep the newest `20` messages hot in PostgreSQL while older turns archive in encrypted Brotli chunks (`ConversationChunk`), paired with encrypted rolling summaries for long-context memory.
  - **Auto-Retention TTL & Cleanup**: Users can configure automatic expiry (`Keep forever`, `7`, `30`, or `90` days) in Settings, alongside scheduled cleanup of expired sessions, used/expired reset tokens, and orphaned uploads.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite 7, Tailwind CSS 4, Radix UI, TanStack React Query, React Router 7, `react-markdown`, `highlight.js`, Sonner |
| **Backend** | Node.js (≥ 20), Express 5, TypeScript, Zod 4, Multer 2, `sharp`, `bcryptjs`, `helmet`, `express-rate-limit`, `nodemailer`, Node `crypto` & `zlib` |
| **Database & Storage** | PostgreSQL (≥ 14), Prisma ORM 6, private local disk (`backend/storage/`) or AWS S3 (`@aws-sdk/client-s3`) |
| **AI Providers** | OpenAI SDK 6 — OpenAI Responses API (`gpt-6-luna` / `gpt-transcribe`) or Groq Chat Completions (`qwen/qwen3.8-27b` / `whisper-large-v3-turbo`) |
| **Testing** | Vitest 3, Supertest 7, React Testing Library, `jsdom` |

---

## Database Entities (`backend/prisma/schema.prisma`)

1. `users` — accounts, `bcrypt` (12 rounds) password hashes, wrapped `encryptedDek` (`BYTEA`)
2. `user_preferences` — `theme` (`LIGHT | DARK | SYSTEM`), `voiceLanguage`, `retentionDays` (`null | 7 | 30 | 90`)
3. `sessions` — SHA-256 hashes of HTTP-only session cookies, expiration, user-agent
4. `password_reset_tokens` — single-use SHA-256 reset tokens (30-minute TTL)
5. `conversations` — `titleEncrypted`, `summaryEncrypted`, `summarizedUntilPos`, indexed on `(userId, updatedAt DESC, id DESC)`
6. `conversation_chunks` — cold-storage pointers (`startPos`, `endPos`, `messageCount`, `storageKey`) for archived Brotli + AES-256-GCM message blocks
7. `messages` — active hot messages (`role`, `messageType`, `contentEncrypted`, `status`, `errorEncrypted`, `model`, `position`)
8. `attachments` — image metadata (`mimeType`, `width`, `height`, `sizeBytes`, `contentHash`, `originalNameEncrypted`, `storageKey`) linked to `Message` or `ConversationChunk`
9. `message_feedback` — `LIKE | DISLIKE` ratings and optional `commentEncrypted`

---

## Local Setup

### Prerequisites

| Tool | Version | Notes |
|---|---|---|
| [Node.js](https://nodejs.org) | 20+ | `node -v` |
| [PostgreSQL](https://www.postgresql.org/download/) | 14+ | Needs `CREATEDB` for Prisma shadow DB & test DB |
| AI API Key | Optional to boot | [Groq](https://console.groq.com/keys) (free tier) or [OpenAI](https://platform.openai.com/api-keys). Without one, the app starts cleanly and returns `"AI is not configured"` on AI requests. |

### 1. Clone the repository
```powershell
git clone https://github.com/25A31A0356/zenithai-multimodal-ai-chatbot.git
cd zenithai-multimodal-ai-chatbot
```

### 2. Create the PostgreSQL user and database (one time)
In `psql`:
```sql
CREATE USER chatbot WITH PASSWORD 'chatbot' CREATEDB;
CREATE DATABASE chatbot OWNER chatbot;
```

### 3. Configure `.env`
```powershell
copy .env.example .env   # macOS/Linux: cp .env.example .env
```
Update `.env`:
1. **`SESSION_SECRET`**: generate a random secret:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
2. **`CHAT_MASTER_KEY`**: generate a 32-byte hex master key (64 hex chars) for envelope encryption:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. **AI key**: set either `GROQ_API_KEY` or `OPENAI_API_KEY` (if both are set, OpenAI is selected when `AI_PROVIDER=auto`).

> Never commit or share `.env`; it is listed in `.gitignore`.

### 4. Install, migrate, and run
```powershell
npm install
npm run db:migrate
npm run dev
```
- **Frontend**: http://localhost:5273
- **Backend API**: http://localhost:4500 (proxied via `/api` in Vite dev server)

If `SMTP_HOST` is blank in development, password reset links are printed in the backend terminal (`[email:console] Reset link:`).

---

## Useful Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Run backend + frontend with hot reload |
| `npm run db:migrate` | Apply/create Prisma migrations |
| `npm run db:deploy` | Apply migrations in production |
| `npm run db:studio` | Open Prisma Studio |
| `npm test` | Run backend tests (against `TEST_DATABASE_URL`) and frontend tests |
| `npm run typecheck` | TypeScript checks for both workspaces |
| `npm run build` | Build backend and frontend (`dist/`) |

---

## Configuration (`.env`)

| Variable | Default | Description |
|---|---|---|
| `SESSION_SECRET` | *(required)* | Signing secret (`>= 16` chars) |
| `CHAT_MASTER_KEY` | *(HKDF-derived if empty)* | 64 hex chars (32 bytes) used to wrap per-user DEKs |
| `AI_PROVIDER` | `auto` | `auto`, `openai`, or `groq` |
| `GROQ_API_KEY` / `GROQ_CHAT_MODEL` / `GROQ_TRANSCRIBE_MODEL` | `qwen/qwen3.8-27b` / `whisper-large-v3-turbo` | Groq API key & vision/speech models |
| `OPENAI_API_KEY` / `OPENAI_CHAT_MODEL` / `OPENAI_TRANSCRIBE_MODEL` | `gpt-6-luna` / `gpt-transcribe` | OpenAI API key & vision/speech models |
| `OPENAI_BASE_URL` | *(empty)* | Optional OpenAI-compatible base URL |
| `AI_TIMEOUT_MS` / `AI_MAX_OUTPUT_TOKENS` | `90000` / `2048` | AI request timeout and output token cap |
| `AI_CONTEXT_MESSAGES` / `AI_CONTEXT_IMAGES` | `30` / `4` | Recent messages & images sent as context |
| `CHAT_HOT_MESSAGES` / `CHAT_CHUNK_SIZE` | `20` / `20` | Hot message threshold & cold chunk batch size |
| `MAX_IMAGE_MB` / `MAX_IMAGE_DIMENSION` / `MAX_IMAGES_PER_MESSAGE` | `10` / `8000` / `4` | Upload size, pixel dimension, and per-message limits |
| `IMAGE_MAX_STORED_PX` / `IMAGE_WEBP_QUALITY` | `2048` / `82` | Stored WebP resize cap and compression quality |
| `MAX_AUDIO_MB` | `25` | Max voice upload size |
| `STORAGE_DRIVER` | `local` | `local` (`backend/storage/`) or `s3` (`S3_BUCKET`, `S3_REGION`, AWS keys) |
| `COOKIE_SAMESITE` | `lax` | Set `none` only for cross-domain HTTPS setups |

---

## Project Structure

```
zenithai-multimodal-ai-chatbot/
├── .env.example
├── package.json
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/
│   ├── scripts/
│   │   ├── prepare-test-db.mjs
│   │   └── encrypt-existing-chats.mjs
│   ├── src/
│   │   ├── config/        env validation (Zod), Prisma client
│   │   ├── controllers/   ai, attachment, auth, conversation, message, user
│   │   ├── middleware/    auth, CSRF, rate limits, multer uploads, error handler
│   │   ├── routes/        REST & SSE route definitions
│   │   ├── services/      ai, audio, auth, chat, email, image, maintenance, storage, vault
│   │   ├── validators/    Zod request schemas
│   │   ├── utils/         crypto (Brotli + AES-256-GCM, SHA-256, HMAC), errors
│   │   ├── app.ts         Express setup
│   │   └── server.ts      startup & maintenance scheduler
│   └── tests/             Vitest + Supertest integration & unit suites
└── frontend/
    └── src/
        ├── components/    ui/, chat/ (Composer, Markdown, MessageBubble, WelcomeScreen), layout/ (Sidebar)
        ├── pages/         Landing, Login, Signup, Forgot/Reset Password, Chat, Settings
        ├── layouts/       AuthLayout, AppLayout
        ├── hooks/         useChat (SSE + temporary mode), useVoiceRecorder, useDebounce
        ├── context/       AuthContext, ThemeContext
        ├── services/      API client (CSRF + SSE parser) & endpoint wrappers
        └── test/          Vitest + React Testing Library specs
```

---

## API Reference

All state-changing requests (`POST`, `PATCH`, `DELETE`) require `X-CSRF-Token` from `GET /api/auth/csrf`. Protected routes require an HTTP-only session cookie and verify resource ownership (returning `404` for another user's IDs).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check (`{ ok: true }`) |
| `GET` | `/api/auth/csrf` | Issue CSRF token + cookie |
| `POST` | `/api/auth/signup` · `/login` · `/logout` · `/forgot-password` · `/reset-password` | Authentication |
| `GET` | `/api/auth/me` | Current user + preferences (`theme`, `voiceLanguage`, `retentionDays`) |
| `POST` / `GET` | `/api/conversations` | Create / list (`?search=&cursor=&limit=`) |
| `GET` / `PATCH` / `DELETE` | `/api/conversations/:id` | Load full history / rename / delete conversation & files |
| `DELETE` | `/api/conversations` | Clear all history & files |
| `GET` / `POST` | `/api/conversations/:id/messages` | List messages / send non-streaming JSON message |
| `POST` | `/api/messages/:id/feedback` | Save `{ rating: "LIKE" \| "DISLIKE" \| null, comment? }` |
| `POST` | `/api/messages/:id/regenerate` | Regenerate / retry assistant answer (SSE) |
| `POST` | `/api/ai/chat` | Text message or `editMessageId` edit & resubmit (SSE) |
| `POST` | `/api/ai/image-question` | Multipart `images[]` + `question` (SSE) |
| `POST` | `/api/ai/temporary-chat` · `/temporary-image-question` | Ephemeral chat & images in memory only (SSE) |
| `POST` | `/api/ai/transcribe` | Multipart `audio` + `language` → `{ text }` |
| `GET` | `/api/ai/status` | AI availability, active models, and upload limits |
| `GET` | `/api/attachments/:id` | Decrypt and stream private image to owner |
| `PATCH` | `/api/users/me` · `/me/password` · `/me/preferences` | Update profile, password, theme, voice language, retention TTL |
| `DELETE` | `/api/users/me` | Password-verified account deletion (cascades rows, files, chunks, and evicts DEK) |

**SSE events**: `meta` → `delta`* → `done` (or `error`) → optional `title` (plus `: ping` keep-alive every `15s`).

---

## Security Highlights

- **Authentication & Sessions**: `bcrypt` (12 rounds), strong password validation, random HTTP-only `SameSite` session cookies stored as SHA-256 hashes, single-use reset tokens, and session revocation on logout/password reset/change.
- **CSRF & Rate Limiting**: Signed double-submit CSRF tokens (`X-CSRF-Token` + `HMAC`), `helmet`, `express-rate-limit` (`600`/15 min API, `20`/15 min auth, `20`/min per-user AI), and strict Zod validation.
- **Data at Rest**: Brotli compression + `AES-256-GCM` with per-user DEKs (`encryptedDek`) and record-level AAD (`BYTEA` columns and encrypted local/S3 blobs).
- **Upload Safety & XSS**: Real pixel decoding via `sharp` (rejects fake extensions, GIFs, animated/corrupted files), audio magic-number verification (`WEBM`, `OGG`, `WAV`, `MP4/M4A`, `MP3`, `FLAC`), and `react-markdown` with `skipHtml` + safe URL protocol filtering.

---

## Testing

```powershell
npm test
```

- **Backend (27 tests across 6 files)**:
  - `auth.test.ts` (5): CSRF enforcement, signup validation, `bcrypt` hashing, duplicate email blocking, HTTP-only login/logout, password reset lifecycle.
  - `ai-config.test.ts` (2): `auto` / `groq` / `openai` selection and Chat Completions multimodal message formatting.
  - `chat.test.ts` (9): `"AI is not configured"` 503 guard, SSE streaming & auto-title, multi-turn context, error/retry, edit & regenerate, feedback, image validation, private encrypted WebP serving, audio transcription validation.
  - `history.test.ts` (5): encrypted search + cursor pagination, per-user ownership isolation (`404`), clear history cleanup, settings/password update, account deletion cascade.
  - `encryption.test.ts` (2): Brotli compression ratio, AES-256-GCM tamper/AAD checks, zero plaintext in PostgreSQL or disk storage.
  - `storage-optimization.test.ts` (4): WebP SHA-256 deduplication & ref-counted deletion, cold chunk archiving & rolling summaries, temporary chat zero-persistence, retention TTL & maintenance pruning.
- **Frontend (5 tests in `app.test.tsx`)**: XSS-safe Markdown sanitization, code-block copy button, SSE chunk parsing, client image validation, password strength rules.

*(Backend tests use `RecordingAI`, a `NODE_ENV=test`-only test double, to verify streaming, encryption, and persistence deterministically without calling live OpenAI/Groq endpoints.)*

---

## Deployment

Recommended architecture: **Vercel** (`frontend/`) + **Render or Railway** (`backend/`) + **Neon or Supabase** (PostgreSQL) + **AWS S3** (`STORAGE_DRIVER=s3`).

- **Single-server option**: Run `npm run build`, then `NODE_ENV=production npm start` — Express serves `frontend/dist` directly on the configured `PORT`.
- **Proxy option (Vercel)**: Update `frontend/vercel.json` with your backend host so API requests stay same-site with `COOKIE_SAMESITE=lax`.
