export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const ACCEPT_ATTR = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';

export interface ImageLimits {
  maxImageMb: number;
  maxImagesPerMessage: number;
}

/**
 * Quick client-side checks for instant feedback. The server re-validates the real
 * file content (decoding it), so this is only a convenience, not a security control.
 */
export function checkImages(incoming: File[], existing: File[], limits: ImageLimits) {
  const accepted: File[] = [];
  const errors: string[] = [];
  for (const f of incoming) {
    if (!ACCEPTED_IMAGE_TYPES.includes(f.type)) {
      errors.push(`"${f.name}" is not supported. Use JPG, JPEG, PNG or WEBP.`);
    } else if (f.size > limits.maxImageMb * 1024 * 1024) {
      errors.push(`"${f.name}" is larger than ${limits.maxImageMb} MB.`);
    } else if (f.size === 0) {
      errors.push(`"${f.name}" is empty.`);
    } else if (existing.length + accepted.length >= limits.maxImagesPerMessage) {
      errors.push(`You can attach up to ${limits.maxImagesPerMessage} images per message.`);
      break;
    } else {
      accepted.push(f);
    }
  }
  return { accepted, errors };
}
