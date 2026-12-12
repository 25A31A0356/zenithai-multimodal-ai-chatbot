import multer from 'multer';
import { env } from '../config/env';

const MB = 1024 * 1024;

/** Images are kept in memory only until they are validated and stored privately. */
export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_IMAGE_MB * MB, files: env.MAX_IMAGES_PER_MESSAGE, fields: 20 },
}).array('images', env.MAX_IMAGES_PER_MESSAGE);

/** Audio is never written to disk: it goes straight to the transcription API. */
export const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_AUDIO_MB * MB, files: 1, fields: 5 },
}).single('audio');
