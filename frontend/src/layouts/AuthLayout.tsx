import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ImageIcon, Mic, MessageSquareText } from 'lucide-react';
import { Logo } from '@/components/Logo';

function Illustration() {
  return (
    <div className="relative mx-auto w-full max-w-md" aria-hidden>
      <div className="absolute -inset-10 rounded-full bg-white/10 blur-3xl" />
      <div className="relative space-y-3">
        <div className="ml-auto w-3/4 rounded-2xl rounded-br-md bg-white/95 p-3 text-sm text-zinc-800 shadow-xl">
          <div className="mb-2 flex gap-2">
            <div className="h-16 flex-1 rounded-lg bg-gradient-to-br from-amber-200 via-rose-200 to-violet-300" />
            <div className="h-16 flex-1 rounded-lg bg-gradient-to-br from-teal-200 via-sky-200 to-indigo-300" />
          </div>
          What&apos;s the difference between these two charts?
        </div>
        <div className="w-5/6 rounded-2xl rounded-bl-md bg-white/15 p-4 text-sm text-white shadow-xl backdrop-blur">
          <p className="font-medium">Great question! Here&apos;s a quick summary:</p>
          <ul className="mt-2 space-y-1 text-white/85">
            <li>• The left chart trends upward in Q3</li>
            <li>• The right one shows a steady plateau</li>
          </ul>
        </div>
        <div className="ml-auto flex w-fit items-center gap-2 rounded-full bg-white/95 px-4 py-2 text-sm text-zinc-800 shadow-xl">
          <span className="size-2 animate-pulse rounded-full bg-red-500" /> Listening… 0:04
        </div>
      </div>
    </div>
  );
}

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div className="flex flex-col px-6 py-6 sm:px-10">
        <Link to="/" className="w-fit">
          <Logo />
        </Link>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{subtitle}</p>
          <div className="mt-8">{children}</div>
        </div>
        <p className="text-center text-xs text-muted-foreground">© {new Date().getFullYear()} Zenith AI</p>
      </div>
      <div className="brand-gradient relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-center lg:p-12">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.25),transparent_50%)]" />
        <Illustration />
        <div className="relative mx-auto mt-12 max-w-md text-white">
          <h2 className="text-2xl font-semibold">One assistant. Text, images and voice.</h2>
          <div className="mt-4 flex flex-wrap gap-2 text-sm">
            {[
              [MessageSquareText, 'Smart chat'],
              [ImageIcon, 'Image understanding'],
              [Mic, 'Voice to text'],
            ].map(([Icon, label]) => {
              const I = Icon as typeof Mic;
              return (
                <span key={label as string} className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 backdrop-blur">
                  <I className="size-3.5" /> {label as string}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
