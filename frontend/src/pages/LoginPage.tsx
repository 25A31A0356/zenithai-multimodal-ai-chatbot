import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { FormAlert } from '@/components/FormAlert';
import { PasswordInput } from '@/components/PasswordInput';
import { Button } from '@/components/ui/button';
import { FieldError, Input, Label } from '@/components/ui/input';
import { ME_KEY } from '@/context/AuthContext';
import { AuthLayout } from '@/layouts/AuthLayout';
import { authApi } from '@/services/endpoints';
import { apiFieldErrors, isEmail, type FieldErrors } from '@/utils/forms';

export default function LoginPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const location = useLocation();
  const state = (location.state ?? {}) as { email?: string; signedUp?: boolean; reset?: boolean; from?: string };
  const [email, setEmail] = useState(state.email ?? '');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [general, setGeneral] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const e: FieldErrors = {};
    if (!isEmail(email)) e.email = 'Please enter a valid email address.';
    if (!password) e.password = 'Please enter your password.';
    setErrors(e);
    setGeneral('');
    if (Object.keys(e).length) return;
    setLoading(true);
    try {
      await authApi.login({ email, password, rememberMe });
      await qc.fetchQuery({ queryKey: ME_KEY, queryFn: authApi.me });
      navigate(state.from && state.from.startsWith('/') ? state.from : '/chat', { replace: true });
    } catch (err) {
      const { fields, general: g } = apiFieldErrors(err);
      setErrors(fields);
      setGeneral(g);
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle={
        <>
          New here?{' '}
          <Link to="/signup" className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {state.signedUp && !general && <FormAlert kind="success" message="Account created successfully. Please log in." />}
        {state.reset && !general && <FormAlert kind="success" message="Password reset. Log in with your new password." />}
        <FormAlert message={general} />
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!errors.email}
            placeholder="you@example.com"
          />
          <FieldError message={errors.email} />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/forgot-password" className="text-xs font-medium text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!errors.password}
          />
          <FieldError message={errors.password} />
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            className="size-4 rounded border-input accent-[var(--primary)]"
          />
          Remember me
        </label>
        <Button type="submit" variant="brand" className="w-full" size="lg" loading={loading}>
          Log in
        </Button>
      </form>
    </AuthLayout>
  );
}
