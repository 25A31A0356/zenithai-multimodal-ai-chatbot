import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, EyeOff, ImagePlus, Loader2, Menu, X } from 'lucide-react';
import { toast } from 'sonner';
import { Composer } from '@/components/chat/Composer';
import { MessageBubble } from '@/components/chat/MessageBubble';
import { WelcomeScreen } from '@/components/chat/WelcomeScreen';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/context/AuthContext';
import { useChat } from '@/hooks/useChat';
import { useVoiceRecorder } from '@/hooks/useVoiceRecorder';
import type { AppOutletContext } from '@/layouts/AppLayout';
import { aiApi } from '@/services/endpoints';
import { checkImages } from '@/utils/images';

const DEFAULT_LIMITS = { maxImageMb: 10, maxImagesPerMessage: 4 };

export default function ChatPage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const temporary = !id && searchParams.get('temp') === '1';
  const { openSidebar } = useOutletContext<AppOutletContext>();
  const { user, preferences } = useAuth();
  const chat = useChat(id, temporary);
  const status = useQuery({ queryKey: ['ai-status'], queryFn: aiApi.status, staleTime: 60_000 });
  const limits = status.data?.limits ?? DEFAULT_LIMITS;

  const [text, setText] = useState('');
  const [fromVoice, setFromVoice] = useState(false);
  const [images, setImages] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const dragDepth = useRef(0);

  // Reset the composer when switching conversation
  useEffect(() => {
    setImages([]);
  }, [id]);

  const addFiles = useCallback(
    (files: File[]) => {
      const { accepted, errors } = checkImages(files, images, limits);
      errors.forEach((e) => toast.error(e));
      if (accepted.length) setImages((cur) => [...cur, ...accepted]);
    },
    [images, limits],
  );

  const recorder = useVoiceRecorder({
    language: preferences?.voiceLanguage ?? '',
    onTranscript: (t) => {
      // Put the transcript in the input box for editing — never auto-send.
      setText((cur) => (cur.trim() ? `${cur.trimEnd()} ${t}` : t));
      setFromVoice(true);
      toast.success('Transcribed! Review and edit, then press Send.');
    },
    onError: (m) => toast.error(m, { duration: 7000 }),
  });

  const submit = async () => {
    const content = text.trim();
    if ((!content && !images.length) || chat.streaming || sending) return;
    setSending(true);
    const ok = await chat.send({
      content,
      messageType: fromVoice ? 'VOICE_TRANSCRIPT' : 'TEXT',
      images,
      onStarted: () => {
        setText('');
        setImages([]);
        setFromVoice(false);
      },
    });
    setSending(false);
    if (ok) setAtBottom(true);
  };

  // ----- scrolling -----
  const scrollToBottom = (smooth = true) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };
  useLayoutEffect(() => {
    if (atBottom) scrollToBottom(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.messages]);
  useEffect(() => {
    setAtBottom(true);
    requestAnimationFrame(() => scrollToBottom(false));
  }, [id, chat.loading]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };

  const title = id ? (chat.conversation?.title ?? 'Conversation') : temporary ? 'Temporary chat' : 'New chat';
  const empty = !id && chat.messages.length === 0;
  const aiMissing = status.data && !status.data.configured;

  return (
    <div
      className="relative flex h-full flex-col"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3 md:px-5">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={openSidebar} aria-label="Open sidebar">
          <Menu />
        </Button>
        <h2 className="truncate text-sm font-medium">{title}</h2>
        <div className="ml-auto flex items-center gap-2">
          {!id && (
            <Button
              variant={temporary ? 'secondary' : 'ghost'}
              size="sm"
              disabled={chat.streaming}
              onClick={() => {
                if (temporary) {
                  searchParams.delete('temp');
                  setSearchParams(searchParams, { replace: true });
                } else {
                  setSearchParams({ temp: '1' }, { replace: true });
                }
              }}
              title={temporary ? 'Switch to saved chat' : 'Start a temporary chat (not saved in DB)'}
              className={temporary ? 'border border-primary/30 bg-primary/10 text-primary hover:bg-primary/15' : 'text-muted-foreground'}
            >
              <EyeOff className="size-4" />
              <span className="hidden sm:inline">{temporary ? 'Temporary (not saved)' : 'Temporary'}</span>
            </Button>
          )}
          {status.data && (
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs sm:inline-flex ${status.data.configured ? 'text-muted-foreground' : 'border-amber-500/40 text-amber-600 dark:text-amber-400'}`}
              title={status.data.configured ? `Chat model: ${status.data.chatModel}` : 'Set OPENAI_API_KEY to enable AI'}
            >
              <span className={`size-1.5 rounded-full ${status.data.configured ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              {status.data.configured ? status.data.chatModel : 'AI not configured'}
            </span>
          )}
        </div>
      </header>

      <div ref={scrollRef} onScroll={onScroll} className="scrollbar-thin flex-1 overflow-y-auto">
        {chat.loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : chat.loadError ? (
          <div className="mx-auto max-w-md px-4 py-20 text-center">
            <p className="font-medium">{chat.loadError.status === 404 ? 'Conversation not found' : 'Could not load this conversation'}</p>
            <p className="mt-1 text-sm text-muted-foreground">{chat.loadError.message}</p>
            <Button asChild className="mt-4">
              <Link to="/chat">Start a new chat</Link>
            </Button>
          </div>
        ) : empty ? (
          <WelcomeScreen
            name={user?.fullName}
            temporary={temporary}
            onPick={(prompt, needsImage) => {
              setText(prompt);
              setFromVoice(false);
              setFocusToken((n) => n + 1);
              if (needsImage && !images.length) toast.info('Attach, paste or drop an image, then press Send.');
            }}
          />
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 md:px-6">
            {chat.messages.map((m, i) => (
              <MessageBubble
                key={m.id}
                message={m}
                isLast={i === chat.messages.length - 1}
                busy={chat.streaming}
                onRegenerate={(mid) => void chat.regenerate(mid)}
                onEdit={chat.edit}
                onFeedback={chat.setFeedback}
                onOpenImage={setLightbox}
              />
            ))}
          </div>
        )}
      </div>

      {!atBottom && !empty && (
        <Button
          variant="outline"
          size="icon"
          className="absolute bottom-36 left-1/2 z-10 -translate-x-1/2 rounded-full shadow-md"
          onClick={() => {
            setAtBottom(true);
            scrollToBottom();
          }}
          aria-label="Scroll to latest message"
        >
          <ArrowDown />
        </Button>
      )}

      <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 pt-1 md:px-6 md:pb-5">
        {(chat.error?.code === 'AI_NOT_CONFIGURED' || (aiMissing && chat.error)) && (
          <div className="mb-2 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-800 dark:text-amber-200" role="alert">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span className="flex-1">
              <strong>AI is not configured.</strong> Add your <code>OPENAI_API_KEY</code> to the <code>.env</code> file in the project folder and restart
              the backend. Your message was not sent and is still in the box.
            </span>
            <button onClick={chat.clearError} aria-label="Dismiss" className="rounded p-0.5 hover:bg-amber-500/20">
              <X className="size-4" />
            </button>
          </div>
        )}
        <Composer
          text={text}
          onTextChange={(t) => {
            setText(t);
            if (!t.trim()) setFromVoice(false);
          }}
          images={images}
          onAddFiles={addFiles}
          onRemoveImage={(i) => setImages((cur) => cur.filter((_, j) => j !== i))}
          onSubmit={submit}
          onStop={chat.stop}
          streaming={chat.streaming}
          sending={sending}
          focusToken={focusToken}
          recorder={recorder}
        />
        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          AI can make mistakes. Check important information. Images: JPG, PNG, WEBP up to {limits.maxImageMb} MB.
        </p>
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-primary/60 bg-card px-12 py-10 text-center shadow-xl">
            <ImagePlus className="size-10 text-primary" />
            <p className="font-medium">Drop images to attach</p>
            <p className="text-sm text-muted-foreground">JPG, JPEG, PNG or WEBP</p>
          </div>
        </div>
      )}

      <Dialog open={!!lightbox} onOpenChange={(o) => !o && setLightbox(null)}>
        <DialogContent className="max-w-4xl border-none bg-transparent p-0 shadow-none">
          <DialogTitle className="sr-only">Image preview</DialogTitle>
          {lightbox && <img src={lightbox} alt="Full size preview" className="max-h-[85vh] w-full rounded-xl object-contain" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
