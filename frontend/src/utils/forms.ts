import { ApiError } from '@/services/api';

export type FieldErrors = Record<string, string>;

/** Maps a server validation error to per-field messages (+ a general one). */
export function apiFieldErrors(e: unknown): { fields: FieldErrors; general: string } {
  if (e instanceof ApiError) {
    const fields: FieldErrors = {};
    for (const d of e.details ?? []) if (d.field && !fields[d.field]) fields[d.field] = d.message;
    return { fields, general: Object.keys(fields).length ? '' : e.message };
  }
  return { fields: {}, general: 'Something went wrong. Please try again.' };
}

export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
export const isStrongPassword = (v: string) =>
  v.length >= 8 && /[a-z]/.test(v) && /[A-Z]/.test(v) && /[0-9]/.test(v) && /[^A-Za-z0-9]/.test(v);
