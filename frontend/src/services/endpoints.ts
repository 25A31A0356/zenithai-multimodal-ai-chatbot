import type { AIStatus, ConversationSummary, Message, Preferences, User } from '@/types';
import { api, rawRequest } from './api';

export const authApi = {
  me: () => api<{ user: User; preferences: Preferences }>('/api/auth/me'),
  signup: (body: { fullName: string; email: string; password: string; confirmPassword: string }) =>
    api<{ message: string }>('/api/auth/signup', { method: 'POST', json: body }),
  login: (body: { email: string; password: string; rememberMe: boolean }) =>
    api<{ user: User }>('/api/auth/login', { method: 'POST', json: body }),
  logout: () => api<{ message: string }>('/api/auth/logout', { method: 'POST', json: {} }),
  forgotPassword: (email: string) => api<{ message: string }>('/api/auth/forgot-password', { method: 'POST', json: { email } }),
  resetPassword: (body: { token: string; password: string; confirmPassword: string }) =>
    api<{ message: string }>('/api/auth/reset-password', { method: 'POST', json: body }),
};

export const userApi = {
  updateProfile: (fullName: string) => api<{ user: User; message: string }>('/api/users/me', { method: 'PATCH', json: { fullName } }),
  changePassword: (body: { currentPassword: string; newPassword: string; confirmPassword: string }) =>
    api<{ message: string }>('/api/users/me/password', { method: 'PATCH', json: body }),
  updatePreferences: (body: Partial<Preferences>) =>
    api<{ preferences: Preferences; deletedConversations?: number }>('/api/users/me/preferences', { method: 'PATCH', json: body }),
  deleteAccount: (password: string) => api<{ message: string }>('/api/users/me', { method: 'DELETE', json: { password } }),
};

export interface ConversationPage {
  items: ConversationSummary[];
  nextCursor: string | null;
}

export const conversationApi = {
  list: (params: { search?: string; cursor?: string | null; limit?: number }) => {
    const q = new URLSearchParams();
    if (params.search) q.set('search', params.search);
    if (params.cursor) q.set('cursor', params.cursor);
    q.set('limit', String(params.limit ?? 20));
    return api<ConversationPage>(`/api/conversations?${q}`);
  },
  get: (id: string) => api<{ conversation: ConversationSummary; messages: Message[] }>(`/api/conversations/${id}`),
  rename: (id: string, title: string) =>
    api<{ conversation: ConversationSummary }>(`/api/conversations/${id}`, { method: 'PATCH', json: { title } }),
  remove: (id: string) => api<{ message: string }>(`/api/conversations/${id}`, { method: 'DELETE' }),
  clearAll: () => api<{ message: string; count: number }>('/api/conversations', { method: 'DELETE' }),
};

export const messageApi = {
  feedback: (id: string, rating: 'LIKE' | 'DISLIKE' | null) =>
    api<{ feedback: 'LIKE' | 'DISLIKE' | null }>(`/api/messages/${id}/feedback`, { method: 'POST', json: { rating } }),
};

export const aiApi = {
  status: () => api<AIStatus>('/api/ai/status'),
  transcribe: async (audio: Blob, language: string, signal?: AbortSignal) => {
    const form = new FormData();
    const ext = audio.type.includes('mp4') ? 'mp4' : audio.type.includes('ogg') ? 'ogg' : 'webm';
    form.append('language', language);
    form.append('audio', audio, `recording.${ext}`);
    const res = await rawRequest('/api/ai/transcribe', { method: 'POST', body: form, signal });
    return (await res.json()) as { text: string };
  },
};
