export type Theme = 'LIGHT' | 'DARK' | 'SYSTEM';

export interface User {
  id: string;
  email: string;
  fullName: string;
  createdAt?: string;
}

export interface Preferences {
  theme: Theme;
  voiceLanguage: string;
  retentionDays: number | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface Attachment {
  id: string;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  originalName: string;
}

export type MessageRole = 'USER' | 'ASSISTANT';
export type MessageType = 'TEXT' | 'IMAGE' | 'VOICE_TRANSCRIPT';
export type MessageStatus = 'COMPLETE' | 'STREAMING' | 'FAILED';

export interface Message {
  id: string;
  conversationId: string;
  role: MessageRole;
  messageType: MessageType;
  content: string;
  status: MessageStatus;
  errorMessage: string | null;
  position: number;
  createdAt: string;
  attachments: Attachment[];
  feedback: 'LIKE' | 'DISLIKE' | null;
  /** client-only: local object URLs for images still uploading */
  localPreviews?: string[];
  /** client-only: compact JPEG data URLs kept in RAM during temporary chats */
  tempImages?: string[];
}

export interface AIStatus {
  configured: boolean;
  provider: 'openai' | 'groq' | 'none';
  chatModel: string;
  transcribeModel: string;
  limits: { maxImageMb: number; maxImageDimension: number; maxImagesPerMessage: number; maxAudioMb: number };
}
