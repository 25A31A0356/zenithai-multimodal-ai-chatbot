import { forwardRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/utils/cn';

export const PasswordInput = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => {
    const [visible, setVisible] = useState(false);
    return (
      <div className="relative">
        <Input ref={ref} type={visible ? 'text' : 'password'} className={cn('pr-10', className)} {...props} />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
          aria-label={visible ? 'Hide password' : 'Show password'}
          tabIndex={-1}
        >
          {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
    );
  },
);
PasswordInput.displayName = 'PasswordInput';

export const passwordChecks = (pw: string) => [
  { label: '8+ characters', ok: pw.length >= 8 },
  { label: 'Uppercase letter', ok: /[A-Z]/.test(pw) },
  { label: 'Lowercase letter', ok: /[a-z]/.test(pw) },
  { label: 'Number', ok: /[0-9]/.test(pw) },
  { label: 'Symbol', ok: /[^A-Za-z0-9]/.test(pw) },
];

export function PasswordStrength({ password }: { password: string }) {
  const checks = passwordChecks(password);
  const score = checks.filter((c) => c.ok).length;
  const colors = ['bg-destructive', 'bg-destructive', 'bg-orange-500', 'bg-amber-500', 'bg-lime-500', 'bg-emerald-500'];
  return (
    <div className="space-y-2">
      <div className="flex gap-1">
        {checks.map((_, i) => (
          <div key={i} className={cn('h-1 flex-1 rounded-full bg-muted transition-colors', i < score && colors[score])} />
        ))}
      </div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs sm:grid-cols-3">
        {checks.map((c) => (
          <li key={c.label} className={c.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}>
            {c.ok ? '✓' : '•'} {c.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
