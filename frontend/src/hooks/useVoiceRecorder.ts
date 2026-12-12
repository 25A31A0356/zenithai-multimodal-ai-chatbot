import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/services/api';
import { aiApi } from '@/services/endpoints';

export type RecorderState = 'idle' | 'requesting' | 'recording' | 'transcribing';
const MAX_SECONDS = 300;

function pickMimeType() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  return candidates.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) ?? '';
}

/**
 * Records audio with MediaRecorder and sends it to the backend for transcription.
 * The transcript is handed to onTranscript (put into the input box) — never auto-sent.
 */
export function useVoiceRecorder(opts: { language: string; onTranscript: (text: string) => void; onError: (msg: string) => void }) {
  const [state, setState] = useState<RecorderState>('idle');
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const cleanup = useCallback(() => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
  }, []);

  useEffect(
    () => () => {
      cancelledRef.current = true;
      try {
        recorderRef.current?.stop();
      } catch {
        /* already stopped */
      }
      abortRef.current?.abort();
      cleanup();
    },
    [cleanup],
  );

  const transcribe = useCallback(async (blob: Blob) => {
    setState('transcribing');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const { text } = await aiApi.transcribe(blob, optsRef.current.language, controller.signal);
      optsRef.current.onTranscript(text);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        optsRef.current.onError(e instanceof ApiError ? e.message : 'Transcription failed. Please try again.');
      }
    } finally {
      abortRef.current = null;
      setState('idle');
    }
  }, []);

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      optsRef.current.onError('Voice recording is not supported in this browser. Try the latest Chrome, Edge, Firefox or Safari.');
      return;
    }
    if (!window.isSecureContext) {
      optsRef.current.onError('The microphone only works on https:// or http://localhost.');
      return;
    }
    setState('requesting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      setState('idle');
      const name = (e as DOMException).name;
      optsRef.current.onError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Microphone permission was denied. Allow microphone access in your browser’s site settings (the lock icon in the address bar), then try again.'
          : name === 'NotFoundError'
            ? 'No microphone was found. Please connect one and try again.'
            : name === 'NotReadableError'
              ? 'Your microphone is being used by another app. Close it and try again.'
              : 'Could not start the microphone.',
      );
      return;
    }
    streamRef.current = stream;
    chunksRef.current = [];
    cancelledRef.current = false;
    const mimeType = pickMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorderRef.current = recorder;
    recorder.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
    recorder.onstop = () => {
      const type = recorder.mimeType || mimeType || 'audio/webm';
      cleanup();
      if (cancelledRef.current) {
        setState('idle');
        return;
      }
      const blob = new Blob(chunksRef.current, { type });
      if (blob.size < 1000) {
        setState('idle');
        optsRef.current.onError('The recording was too short. Hold on a little longer.');
        return;
      }
      void transcribe(blob);
    };
    recorder.start(250);
    setSeconds(0);
    setState('recording');
    const startedAt = Date.now();
    timerRef.current = window.setInterval(() => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS && recorder.state === 'recording') recorder.stop();
    }, 250);
  }, [cleanup, transcribe]);

  const stop = useCallback(() => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }, []);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
    else cleanup();
    abortRef.current?.abort();
    setState('idle');
  }, [cleanup]);

  return { state, seconds, start, stop, cancel, maxSeconds: MAX_SECONDS };
}
