import { useState } from 'react';
import { AlertTriangle, Check, Copy, Mic, Pencil, RefreshCw, RotateCcw, ThumbsDown, ThumbsUp } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { LogoMark } from '@/components/Logo';
import { apiUrl } from '@/services/api';
import { messageApi } from '@/services/endpoints';
import type { Message } from '@/types';
import { copyText } from '@/utils/clipboard';
import { cn } from '@/utils/cn';
import { Markdown } from './Markdown';

function TypingIndicator() {
  return (
    <div className="flex items-center gap-1 py-2" aria-label="Assistant is typing">
      {[0, 1, 2].map((i) => (
        <span key={i} className="typing-dot size-2 rounded-full bg-muted-foreground" />
      ))}
    </div>
  );
}

function ActionButton({ label, onClick, children, active }: { label: string; onClick: () => void; children: React.ReactNode; active?: boolean }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn('text-muted-foreground hover:text-foreground', active && 'text-primary hover:text-primary')}
    >
      {children}
    </Button>
  );
}

interface Props {
  message: Message;
  isLast: boolean;
  busy: boolean;
  onRegenerate: (id: string) => void;
  onEdit: (id: string, content: string) => Promise<boolean>;
  onFeedback: (id: string, f: Message['feedback']) => void;
  onOpenImage: (src: string) => void;
}

export function MessageBubble({ message: m, isLast, busy, onRegenerate, onEdit, onFeedback, onOpenImage }: Props) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.content);
  const isUser = m.role === 'USER';
  const temp = m.id.startsWith('temp-');
  const persisted = !temp && Boolean(m.conversationId);

  const copy = async () => {
    if (await copyText(m.content)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const feedback = async (rating: 'LIKE' | 'DISLIKE') => {
    const next = m.feedback === rating ? null : rating;
    onFeedback(m.id, next);
    try {
      await messageApi.feedback(m.id, next);
      if (next) toast.success(next === 'LIKE' ? 'Thanks for the feedback!' : 'Thanks — we’ll use this to improve.');
    } catch (e) {
      onFeedback(m.id, m.feedback);
      toast.error((e as Error).message);
    }
  };

  const images = m.attachments.length
    ? m.attachments.map((a) => ({ src: apiUrl(a.url), alt: a.originalName }))
    : (m.localPreviews ?? []).map((src) => ({ src, alt: 'Attached image' }));

  if (isUser) {
    return (
      <div className="group flex flex-col items-end gap-1.5">
        {images.length > 0 && (
          <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
            {images.map((img, i) => (
              <button key={i} type="button" onClick={() => onOpenImage(img.src)} className="overflow-hidden rounded-xl border bg-muted">
                <img src={img.src} alt={img.alt} className="h-36 w-auto max-w-[240px] object-cover sm:h-44" loading="lazy" />
              </button>
            ))}
          </div>
        )}
        {editing ? (
          <div className="w-full max-w-[85%] rounded-2xl border bg-card p-3 shadow-sm">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={Math.min(8, Math.max(2, draft.split('\n').length))}
              className="w-full resize-none bg-transparent text-sm outline-none"
              autoFocus
              aria-label="Edit message"
            />
            <div className="mt-2 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setDraft(m.content); }}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={!draft.trim() || busy}
                onClick={async () => {
                  if (await onEdit(m.id, draft.trim())) setEditing(false);
                }}
              >
                Save & resubmit
              </Button>
            </div>
          </div>
        ) : (
          (m.content || images.length === 0) && (
            <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-primary-foreground shadow-sm">
              {m.messageType === 'VOICE_TRANSCRIPT' && <Mic className="mr-1.5 inline size-3.5 opacity-80" aria-label="Voice message" />}
              {m.content}
            </div>
          )
        )}
        {!editing && persisted && (
          <div className="flex gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
            <ActionButton label={copied ? 'Copied' : 'Copy'} onClick={copy}>
              {copied ? <Check /> : <Copy />}
            </ActionButton>
            {!busy && (
              <ActionButton label="Edit & resubmit" onClick={() => { setDraft(m.content); setEditing(true); }}>
                <Pencil />
              </ActionButton>
            )}
          </div>
        )}
      </div>
    );
  }

  const streaming = m.status === 'STREAMING';
  const failed = m.status === 'FAILED';
  return (
    <div className="group flex gap-3">
      <LogoMark className="mt-0.5 size-7 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1">
        {streaming && !m.content ? <TypingIndicator /> : m.content ? <Markdown content={m.content} /> : null}
        {streaming && m.content && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-primary align-middle" />}
        {failed && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            <AlertTriangle className="size-4 shrink-0" />
            <span className="flex-1">{m.errorMessage ?? 'Something went wrong.'}</span>
            {!temp && !busy && (
              <Button size="sm" variant="outline" onClick={() => onRegenerate(m.id)}>
                <RotateCcw /> Retry
              </Button>
            )}
          </div>
        )}
        {!streaming && m.content && (
          <div className={cn('mt-1 flex gap-0.5 transition-opacity', isLast ? 'opacity-100' : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100')}>
            <ActionButton label={copied ? 'Copied' : 'Copy'} onClick={copy}>
              {copied ? <Check /> : <Copy />}
            </ActionButton>
            {persisted && !failed && (
              <>
                <ActionButton label="Good response" onClick={() => feedback('LIKE')} active={m.feedback === 'LIKE'}>
                  <ThumbsUp className={cn(m.feedback === 'LIKE' && 'fill-current')} />
                </ActionButton>
                <ActionButton label="Bad response" onClick={() => feedback('DISLIKE')} active={m.feedback === 'DISLIKE'}>
                  <ThumbsDown className={cn(m.feedback === 'DISLIKE' && 'fill-current')} />
                </ActionButton>
              </>
            )}
            {persisted && !busy && (
              <ActionButton label="Regenerate" onClick={() => onRegenerate(m.id)}>
                <RefreshCw />
              </ActionButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
