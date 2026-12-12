import { Sparkles } from 'lucide-react';
import { cn } from '@/utils/cn';

export function LogoMark({ className }: { className?: string }) {
  return (
    <span className={cn('brand-gradient inline-flex size-8 items-center justify-center rounded-xl text-white shadow-md shadow-primary/25', className)}>
      <Sparkles className="size-4" />
    </span>
  );
}

export function Logo({ className, collapsed = false }: { className?: string; collapsed?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5 font-semibold tracking-tight', className)}>
      <LogoMark />
      {!collapsed && (
        <span className="text-lg">
          Zenith<span className="brand-text"> AI</span>
        </span>
      )}
    </span>
  );
}
