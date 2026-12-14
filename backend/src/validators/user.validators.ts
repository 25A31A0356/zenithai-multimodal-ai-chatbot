import { z } from 'zod';
import { fullNameSchema, strongPassword } from './auth.validators';

export const updateProfileSchema = z.object({ fullName: fullNameSchema });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required.').max(128),
    newPassword: strongPassword,
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match.' });

export const preferencesSchema = z
  .object({
    theme: z.enum(['LIGHT', 'DARK', 'SYSTEM']).optional(),
    voiceLanguage: z
      .string()
      .trim()
      .regex(/^([a-z]{2,3})?$/i, 'Invalid language code.')
      .optional(),
    retentionDays: z.union([z.literal(7), z.literal(30), z.literal(90), z.null()]).optional(),
  })
  .refine((d) => d.theme !== undefined || d.voiceLanguage !== undefined || d.retentionDays !== undefined, 'Nothing to update.');

export const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Please enter your password to confirm.').max(128),
});
