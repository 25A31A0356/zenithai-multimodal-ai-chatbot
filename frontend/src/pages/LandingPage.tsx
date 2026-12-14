import { Link } from 'react-router-dom';
import { ArrowRight, Code2, History, ImageIcon, Lock, Mic, MessageSquareText, Moon, Sun } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';

const FEATURES = [
  { icon: MessageSquareText, title: 'Natural conversations', text: 'Multi-turn chat that remembers context, with answers streamed in real time.' },
  { icon: ImageIcon, title: 'Image understanding', text: 'Drop, paste or attach photos, screenshots and diagrams and ask about them.' },
  { icon: Mic, title: 'Voice to text', text: 'Speak in many languages. Review and edit the transcript before sending.' },
  { icon: Code2, title: 'Rich formatting', text: 'Markdown answers with tables, lists and highlighted code you can copy.' },
  { icon: History, title: 'Saved history', text: 'Search, rename and revisit every conversation, on any device.' },
  { icon: Lock, title: 'Private by design', text: 'Secure sessions, private image storage and data that only you can see.' },
];

export default function LandingPage() {
  const { user } = useAuth();
  const { resolved, setTheme } = useTheme();
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-transparent bg-background/70 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <Logo />
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTheme(resolved === 'dark' ? 'LIGHT' : 'DARK')}
              aria-label="Toggle theme"
            >
              {resolved === 'dark' ? <Sun /> : <Moon />}
            </Button>
            {user ? (
              <Button asChild>
                <Link to="/chat">Open app</Link>
              </Button>
            ) : (
              <>
                <Button variant="ghost" asChild>
                  <Link to="/login">Log in</Link>
                </Button>
                <Button asChild>
                  <Link to="/signup">Sign up</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 -top-40 mx-auto h-[480px] max-w-4xl rounded-full bg-primary/20 blur-3xl" />
        <div className="relative mx-auto max-w-4xl px-4 pb-20 pt-16 text-center sm:px-6 sm:pt-24">
          <span className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground shadow-xs">
            <span className="size-1.5 rounded-full bg-emerald-500" /> Text · Images · Voice
          </span>
          <h1 className="mt-6 text-balance text-4xl font-semibold tracking-tight sm:text-6xl">
            Your multimodal <span className="brand-text">AI assistant</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-balance text-lg text-muted-foreground">
            Ask questions, share images and talk naturally. Zenith AI understands words, pictures and your voice — and keeps every
            conversation organised for you.
          </p>
          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button size="lg" variant="brand" asChild>
              <Link to={user ? '/chat' : '/signup'}>
                Get Started <ArrowRight />
              </Link>
            </Button>
            {!user && (
              <Button size="lg" variant="outline" asChild>
                <Link to="/login">I already have an account</Link>
              </Button>
            )}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
        <h2 className="text-center text-2xl font-semibold tracking-tight sm:text-3xl">Everything you need in one chat</h2>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl border bg-card p-6 shadow-xs transition-shadow hover:shadow-md">
              <span className="inline-flex rounded-xl bg-primary/10 p-2.5 text-primary">
                <Icon className="size-5" />
              </span>
              <h3 className="mt-4 font-semibold">{title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:px-6">
          <Logo className="text-foreground" />
          <p className="sm:ml-4">© {new Date().getFullYear()} Zenith AI. Built with React, Express, PostgreSQL &amp; OpenAI / Groq.</p>
          <nav className="flex gap-4 sm:ml-auto">
            <Link to="/login" className="hover:text-foreground">
              Log in
            </Link>
            <Link to="/signup" className="hover:text-foreground">
              Sign up
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
