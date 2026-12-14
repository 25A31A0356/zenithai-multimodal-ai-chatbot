import { Code2, FileText, ImageIcon, Lightbulb, MessageCircleQuestion } from 'lucide-react';
import { LogoMark } from '@/components/Logo';

export const SUGGESTED_PROMPTS = [
  { icon: MessageCircleQuestion, title: 'Explain a concept in simple words', prompt: 'Explain a concept in simple words: ' },
  { icon: ImageIcon, title: 'Analyze an uploaded image', prompt: 'Analyze this image and tell me what stands out.', needsImage: true },
  { icon: FileText, title: 'Summarize a document or picture', prompt: 'Summarize the key points of this document or picture.', needsImage: true },
  { icon: Code2, title: 'Help me understand a technical question', prompt: 'Help me understand this technical question: ' },
  { icon: Lightbulb, title: 'Generate ideas and suggestions', prompt: 'Generate ideas and suggestions for ' },
];

export function WelcomeScreen({
  name,
  temporary = false,
  onPick,
}: {
  name?: string;
  temporary?: boolean;
  onPick: (prompt: string, needsImage: boolean) => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-4 pt-10 text-center sm:pt-16">
      <LogoMark className="size-14 rounded-2xl [&_svg]:size-7" />
      {name && !temporary && <p className="mt-6 text-sm font-medium text-muted-foreground">Hi {name.split(' ')[0]} 👋</p>}
      {temporary && (
        <span className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
          Temporary chat · Nothing saved to history or database
        </span>
      )}
      <h1 className="mt-2 text-balance text-2xl font-semibold tracking-tight sm:text-3xl">
        {temporary ? (
          <>
            Private <span className="brand-text">Temporary Chat</span>
          </>
        ) : (
          <>
            Hello! I&apos;m your <span className="brand-text">AI Assistant</span>.
          </>
        )}
      </h1>
      <p className="mt-3 max-w-xl text-balance text-muted-foreground">
        {temporary
          ? 'Messages and uploaded images stay in memory for this session only and are never written to PostgreSQL or disk.'
          : 'Ask me anything, upload an image, or use your voice to start a conversation.'}
      </p>
      <div className="mt-8 grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SUGGESTED_PROMPTS.map(({ icon: Icon, title, prompt, needsImage }) => (
          <button
            key={title}
            type="button"
            onClick={() => onPick(prompt, !!needsImage)}
            className="group flex items-start gap-3 rounded-2xl border bg-card p-4 text-left text-sm shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
          >
            <span className="rounded-lg bg-primary/10 p-2 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
              <Icon className="size-4" />
            </span>
            <span className="pt-1 font-medium leading-snug">{title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
