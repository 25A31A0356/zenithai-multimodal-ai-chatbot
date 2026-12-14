import { useState, type FormEvent } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut, Menu, Monitor, Moon, Sun, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { FormAlert } from '@/components/FormAlert';
import { PasswordInput, PasswordStrength } from '@/components/PasswordInput';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FieldError, Input, Label } from '@/components/ui/input';
import { ME_KEY, useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import type { AppOutletContext } from '@/layouts/AppLayout';
import { conversationApi, userApi } from '@/services/endpoints';
import type { Preferences, Theme } from '@/types';
import { cn } from '@/utils/cn';
import { apiFieldErrors, isStrongPassword, type FieldErrors } from '@/utils/forms';

const LANGUAGES = [
  ['', 'Auto-detect'],
  ['en', 'English'],
  ['hi', 'Hindi'],
  ['te', 'Telugu'],
  ['ta', 'Tamil'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt', 'Portuguese'],
  ['ar', 'Arabic'],
  ['zh', 'Chinese'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['ru', 'Russian'],
];

function ProfileCard() {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user?.fullName ?? '');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return setError('Full name must be at least 2 characters.');
    setError('');
    setLoading(true);
    try {
      const res = await userApi.updateProfile(name.trim());
      setUser(res.user);
      toast.success('Name updated.');
    } catch (err) {
      const { fields, general } = apiFieldErrors(err);
      setError(fields.fullName ?? general);
    } finally {
      setLoading(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>Your name is shown in the app. It is never sent to the AI.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="fullName">Full name</Label>
            <Input id="fullName" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!error} maxLength={100} />
            <FieldError message={error} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" value={user?.email ?? ''} disabled />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" loading={loading} disabled={name.trim() === user?.fullName}>
              Save name
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function PasswordCard() {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [general, setGeneral] = useState('');
  const [loading, setLoading] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const er: FieldErrors = {};
    if (!form.currentPassword) er.currentPassword = 'Enter your current password.';
    if (!isStrongPassword(form.newPassword)) er.newPassword = 'Use 8+ characters with upper & lower case letters, a number and a symbol.';
    if (form.newPassword !== form.confirmPassword) er.confirmPassword = 'Passwords do not match.';
    setErrors(er);
    setGeneral('');
    if (Object.keys(er).length) return;
    setLoading(true);
    try {
      const res = await userApi.changePassword(form);
      toast.success(res.message);
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (err) {
      const { fields, general: g } = apiFieldErrors(err);
      setErrors(fields);
      setGeneral(g);
    } finally {
      setLoading(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Change password</CardTitle>
        <CardDescription>Other devices will be signed out.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <FormAlert message={general} />
          <div className="space-y-1.5">
            <Label htmlFor="currentPassword">Current password</Label>
            <PasswordInput id="currentPassword" autoComplete="current-password" value={form.currentPassword} onChange={set('currentPassword')} aria-invalid={!!errors.currentPassword} />
            <FieldError message={errors.currentPassword} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="newPassword">New password</Label>
              <PasswordInput id="newPassword" autoComplete="new-password" value={form.newPassword} onChange={set('newPassword')} aria-invalid={!!errors.newPassword} />
              <FieldError message={errors.newPassword} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirmPassword">Confirm new password</Label>
              <PasswordInput id="confirmPassword" autoComplete="new-password" value={form.confirmPassword} onChange={set('confirmPassword')} aria-invalid={!!errors.confirmPassword} />
              <FieldError message={errors.confirmPassword} />
            </div>
          </div>
          {form.newPassword && <PasswordStrength password={form.newPassword} />}
          <Button type="submit" loading={loading}>
            Update password
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function AppearanceCard() {
  const { theme, setTheme } = useTheme();
  const { preferences } = useAuth();
  const qc = useQueryClient();
  const options: { value: Theme; label: string; icon: typeof Sun }[] = [
    { value: 'LIGHT', label: 'Light', icon: Sun },
    { value: 'DARK', label: 'Dark', icon: Moon },
    { value: 'SYSTEM', label: 'System', icon: Monitor },
  ];
  const setLanguage = async (voiceLanguage: string) => {
    try {
      const { preferences: p } = await userApi.updatePreferences({ voiceLanguage });
      qc.setQueryData(ME_KEY, (old: { preferences: Preferences } | null) => (old ? { ...old, preferences: p } : old));
      toast.success('Voice language saved.');
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance & voice</CardTitle>
        <CardDescription>Saved to your account, so it follows you to every device.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
          {options.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={theme === value}
              onClick={() => setTheme(value)}
              className={cn(
                'flex flex-col items-center gap-2 rounded-xl border p-3 text-sm transition-colors hover:bg-accent',
                theme === value && 'border-primary bg-primary/5 ring-1 ring-primary',
              )}
            >
              <Icon className="size-5" /> {label}
            </button>
          ))}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="voiceLanguage">Voice input language</Label>
          <select
            id="voiceLanguage"
            value={preferences?.voiceLanguage ?? ''}
            onChange={(e) => void setLanguage(e.target.value)}
            className="flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm sm:w-64"
          >
            {LANGUAGES.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">Auto-detect works for most languages; choose one for better accuracy.</p>
        </div>
      </CardContent>
    </Card>
  );
}

const RETENTION_OPTIONS: [string, string][] = [
  ['', 'Keep forever'],
  ['7', '7 days'],
  ['30', '30 days'],
  ['90', '90 days'],
];

function DangerCard() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { logout, preferences } = useAuth();
  const [clearOpen, setClearOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [busy, setBusy] = useState(false);

  const setRetention = async (raw: string) => {
    const retentionDays = raw ? (Number(raw) as 7 | 30 | 90) : null;
    try {
      const { preferences: p, deletedConversations } = await userApi.updatePreferences({ retentionDays });
      qc.setQueryData(ME_KEY, (old: { preferences: Preferences } | null) => (old ? { ...old, preferences: p } : old));
      if (deletedConversations) {
        qc.removeQueries({ queryKey: ['conversation'] });
        await qc.invalidateQueries({ queryKey: ['conversations'] });
        toast.success(`Retention saved (${deletedConversations} expired conversation${deletedConversations === 1 ? '' : 's'} removed).`);
      } else {
        toast.success('Chat retention preference saved.');
      }
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const clearHistory = async () => {
    setBusy(true);
    try {
      const res = await conversationApi.clearAll();
      qc.removeQueries({ queryKey: ['conversation'] });
      await qc.invalidateQueries({ queryKey: ['conversations'] });
      toast.success(res.message);
      setClearOpen(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const deleteAccount = async () => {
    if (!password) return setDeleteError('Please enter your password to confirm.');
    setBusy(true);
    setDeleteError('');
    try {
      await userApi.deleteAccount(password);
      qc.setQueryData(ME_KEY, null);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      toast.success('Your account has been deleted.');
      navigate('/', { replace: true });
    } catch (e) {
      setDeleteError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Card className="border-destructive/30">
      <CardHeader>
        <CardTitle>Account & data</CardTitle>
        <CardDescription>Manage auto-expiry retention, your session and your stored data.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-1.5">
          <Label htmlFor="retentionDays">Auto-delete inactive chats after</Label>
          <select
            id="retentionDays"
            value={preferences?.retentionDays ? String(preferences.retentionDays) : ''}
            onChange={(e) => void setRetention(e.target.value)}
            className="flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm sm:w-64"
          >
            {RETENTION_OPTIONS.map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">Automatically purges older conversations and their encrypted files to keep storage minimal.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            onClick={async () => {
              await logout();
              navigate('/login');
              toast.success('You have been logged out.');
            }}
          >
            <LogOut /> Log out
          </Button>
          <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setClearOpen(true)}>
            <Trash2 /> Clear chat history
          </Button>
          <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
            <Trash2 /> Delete account
          </Button>
        </div>
      </CardContent>

      <Dialog open={clearOpen} onOpenChange={setClearOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear all chat history?</DialogTitle>
            <DialogDescription>All conversations, messages and uploaded images will be permanently deleted. This can’t be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setClearOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" loading={busy} onClick={clearHistory}>
              Delete everything
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteOpen}
        onOpenChange={(o) => {
          setDeleteOpen(o);
          setPassword('');
          setDeleteError('');
        }}
      >
        <DialogContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void deleteAccount();
            }}
          >
            <DialogHeader>
              <DialogTitle>Delete your account?</DialogTitle>
              <DialogDescription>
                Your account, conversations, images, feedback and settings will be permanently deleted. This can’t be undone.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="deletePassword">Enter your password to confirm</Label>
              <PasswordInput id="deletePassword" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
              <FieldError message={deleteError} />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDeleteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" loading={busy}>
                Permanently delete
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export default function SettingsPage() {
  const { openSidebar } = useOutletContext<AppOutletContext>();
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3 md:px-5">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={openSidebar} aria-label="Open sidebar">
          <Menu />
        </Button>
        <h2 className="text-sm font-medium">Settings</h2>
      </header>
      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 md:px-6">
          <ProfileCard />
          <AppearanceCard />
          <PasswordCard />
          <DangerCard />
        </div>
      </div>
    </div>
  );
}
