import { useEffect, useMemo, useRef } from 'react';
import { ArrowUp, ImagePlus, Loader2, Mic, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { RecorderState } from '@/hooks/useVoiceRecorder';
import { ACCEPT_ATTR } from '@/utils/images';
import { formatSeconds } from '@/utils/clipboard';
import { cn } from '@/utils/cn';

interface Props {
  text: string;
  onTextChange: (t: string) => void;
  images: File[];
  onAddFiles: (files: File[]) => void;
  onRemoveImage: (index: number) => void;
  onSubmit: () => void;
  onStop: () => void;
  streaming: boolean;
  sending: boolean;
  /** Changes whenever the parent wants the caret placed at the end of the text */
  focusToken?: number;
  recorder: { state: RecorderState; seconds: number; maxSeconds: number; start: () => void; stop: () => void; cancel: () => void };
}

export function Composer({ text, onTextChange, images, onAddFiles, onRemoveImage, onSubmit, onStop, streaming, sending, focusToken, recorder }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const previews = useMemo(() => images.map((f) => URL.createObjectURL(f)), [images]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  // Auto-grow the textarea
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`;
  }, [text]);

  // Focus the input (caret at the end) after a transcript arrives or a prompt is picked
  useEffect(() => {
    const ta = taRef.current;
    if (recorder.state !== 'idle' || !ta) return;
    ta.focus();
    const end = ta.value.length;
    ta.setSelectionRange(end, end);
  }, [recorder.state, focusToken]);

  const canSend = (text.trim().length > 0 || images.length > 0) && !streaming && !sending && recorder.state === 'idle';
  const recording = recorder.state === 'recording' || recorder.state === 'requesting';
  const transcribing = recorder.state === 'transcribing';

  return (
    <div className="rounded-2xl border bg-card shadow-lg shadow-black/[0.03] transition-shadow focus-within:border-primary/40 focus-within:shadow-primary/10 dark:shadow-black/20">
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2 px-3 pt-3">
          {previews.map((src, i) => (
            <div key={src} className="group relative size-16 overflow-hidden rounded-xl border bg-muted sm:size-20">
              <img src={src} alt={images[i]?.name ?? 'Selected image'} className="size-full object-cover" />
              <button
                type="button"
                onClick={() => onRemoveImage(i)}
                className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"
                aria-label={`Remove ${images[i]?.name ?? 'image'}`}
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {recording ? (
        <div className="flex items-center gap-3 px-4 py-4" role="status" aria-live="polite">
          <span className="relative flex size-3">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-75" />
            <span className="relative inline-flex size-3 rounded-full bg-red-500" />
          </span>
          <span className="text-sm font-medium">{recorder.state === 'requesting' ? 'Waiting for microphone…' : 'Recording'}</span>
          <span className="font-mono text-sm tabular-nums text-muted-foreground">
            {formatSeconds(recorder.seconds)} / {formatSeconds(recorder.maxSeconds)}
          </span>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" size="sm" onClick={recorder.cancel}>
              <X /> Cancel
            </Button>
            <Button size="sm" onClick={recorder.stop} disabled={recorder.state !== 'recording'}>
              <Square className="fill-current" /> Stop
            </Button>
          </div>
        </div>
      ) : transcribing ? (
        <div className="flex items-center gap-3 px-4 py-4" role="status" aria-live="polite">
          <Loader2 className="size-4 animate-spin text-primary" />
          <span className="text-sm">Transcribing your voice…</span>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={recorder.cancel}>
            Cancel
          </Button>
        </div>
      ) : (
        <textarea
          ref={taRef}
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (canSend) onSubmit();
            }
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
            if (files.length) {
              e.preventDefault();
              onAddFiles(files);
            }
          }}
          rows={1}
          placeholder={images.length ? 'Ask something about the image…' : 'Message Zenith AI…'}
          className="block max-h-[220px] w-full resize-none bg-transparent px-4 pb-2 pt-4 text-[15px] outline-none placeholder:text-muted-foreground"
          aria-label="Message"
        />
      )}

      <div className="flex items-center gap-1 px-2 pb-2">
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT_ATTR}
          multiple
          hidden
          onChange={(e) => {
            onAddFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          onClick={() => fileRef.current?.click()}
          disabled={recording || transcribing}
          aria-label="Attach images"
          title="Attach images (JPG, PNG, WEBP) — or drag & drop / paste"
        >
          <ImagePlus className="size-5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={recorder.start}
          disabled={recording || transcribing || streaming}
          aria-label="Record voice"
          title="Record voice (the transcript goes into the input box for you to edit)"
        >
          <Mic className="size-5" />
        </Button>
        <span className="ml-1 hidden text-xs text-muted-foreground sm:inline">Shift + Enter for a new line</span>
        <div className="ml-auto">
          {streaming ? (
            <Button size="icon" variant="secondary" onClick={onStop} aria-label="Stop generating" title="Stop generating">
              <Square className="size-4 fill-current" />
            </Button>
          ) : (
            <Button
              size="icon"
              variant="brand"
              onClick={onSubmit}
              disabled={!canSend}
              aria-label="Send message"
              className={cn('rounded-xl', !canSend && 'opacity-40')}
            >
              {sending ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-5" />}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
