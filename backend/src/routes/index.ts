import { Router } from 'express';
import * as ai from '../controllers/ai.controller';
import * as attachments from '../controllers/attachment.controller';
import * as auth from '../controllers/auth.controller';
import * as conversations from '../controllers/conversation.controller';
import * as messages from '../controllers/message.controller';
import * as users from '../controllers/user.controller';
import { requireAuth } from '../middleware/auth';
import { aiLimiter, authLimiter } from '../middleware/rateLimit';
import { audioUpload, imageUpload } from '../middleware/upload';

export const router = Router();

router.get('/health', (_req, res) => res.json({ ok: true }));

// ---------- Auth ----------
router.get('/auth/csrf', auth.csrf);
router.post('/auth/signup', authLimiter, auth.signup);
router.post('/auth/login', authLimiter, auth.login);
router.post('/auth/logout', auth.logout);
router.post('/auth/forgot-password', authLimiter, auth.forgotPassword);
router.post('/auth/reset-password', authLimiter, auth.resetPassword);
router.get('/auth/me', requireAuth, auth.me);

// Everything below requires a logged-in user; every handler also checks ownership.
router.use(requireAuth);

// ---------- Users / settings ----------
router.patch('/users/me', users.updateProfile);
router.patch('/users/me/password', users.changePassword);
router.patch('/users/me/preferences', users.updatePreferences);
router.delete('/users/me', users.deleteAccount);

// ---------- Conversations ----------
router.post('/conversations', conversations.create);
router.get('/conversations', conversations.list);
router.delete('/conversations', conversations.clearAll);
router.get('/conversations/:id', conversations.get);
router.patch('/conversations/:id', conversations.rename);
router.delete('/conversations/:id', conversations.remove);

// ---------- Messages ----------
router.get('/conversations/:id/messages', messages.list);
router.post('/conversations/:id/messages', aiLimiter, messages.send);
router.post('/messages/:id/feedback', messages.feedback);
router.post('/messages/:id/regenerate', aiLimiter, messages.regenerate);

// ---------- AI ----------
router.get('/ai/status', ai.aiStatus);
router.post('/ai/chat', aiLimiter, ai.chat);
router.post('/ai/image-question', aiLimiter, imageUpload, ai.imageQuestion);
router.post('/ai/temporary-chat', aiLimiter, ai.temporaryChat);
router.post('/ai/temporary-image-question', aiLimiter, imageUpload, ai.temporaryImageQuestion);
router.post('/ai/transcribe', aiLimiter, audioUpload, ai.transcribe);

// ---------- Private files ----------
router.get('/attachments/:id', attachments.get);
