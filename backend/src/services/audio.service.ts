import { badRequest } from '../utils/errors';

/** Detects real audio containers from their first bytes (magic numbers). */
export function detectAudio(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  const ascii = (start: number, end: number) => buf.subarray(start, end).toString('latin1');
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { ext: 'webm', mime: 'audio/webm' };
  if (ascii(0, 4) === 'OggS') return { ext: 'ogg', mime: 'audio/ogg' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return { ext: 'wav', mime: 'audio/wav' };
  if (ascii(4, 8) === 'ftyp') return { ext: 'mp4', mime: 'audio/mp4' }; // mp4 / m4a (Safari)
  if (ascii(0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { ext: 'mp3', mime: 'audio/mpeg' };
  if (ascii(0, 4) === 'fLaC') return { ext: 'flac', mime: 'audio/flac' };
  return null;
}

export function validateAudio(file: Express.Multer.File | undefined) {
  if (!file || !file.buffer?.length) throw badRequest('No audio received. Please record again.');
  if (file.buffer.length < 1000) throw badRequest('The recording is too short. Please speak for at least a second.');
  const kind = detectAudio(file.buffer);
  if (!kind) throw badRequest('Unsupported or corrupted audio format. Supported: WEBM, OGG, MP4/M4A, WAV, MP3, FLAC.');
  return kind;
}
