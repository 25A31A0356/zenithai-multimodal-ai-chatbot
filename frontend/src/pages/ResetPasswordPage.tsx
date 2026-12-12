import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { FormAlert } from '@/components/FormAlert';
import { PasswordInput, PasswordStrength } from '@/components/PasswordInput';
import { Button } from '@/components/ui/button';
import { FieldError, Label } from '@/components/ui/input';
import { AuthLayout } from '@/layouts/AuthLayout';
import { authApi } from '@/services/endpoints';
import { apiFieldErrors, isStrongPassword, type FieldErrors } from '@/utils/forms';

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirm] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [general, setGeneral] = useState(token ? '' : 'This reset link is missing its token. Please request a new one.');
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const er: FieldErrors = {};
    if (!isStrongPassword(password)) er.password = 'Use 8+ characters with upper & lower case letters, a number and a symbol.';
    if (password !== confirmPassword) er.confirmPassword = 'Passwords do not match.';
    setErrors(er);
    if (Object.keys(er).length || !token) return;
    setLoading(true);
    setGeneral('');
    try {
      await authApi.resetPassword({ token, password, confirmPassword });
      navigate('/login', { replace: true, state: { reset: true } });
    } catch (err) {
      const { fields, general: g } = apiFieldErrors(err);
      setErrors(fields);
      setGeneral(g || (fields.token ?? ''));
      setLoading(false);
    }
  };

  return (
    <AuthLayout title="Choose a new password" subtitle="Your new password must be different and strong.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormAlert message={general} />
        <div className="space-y-1.5">
          <Label htmlFor="password">New password</Label>
          <PasswordInput id="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!errors.password} />
          {password && <PasswordStrength password={password} />}
          <FieldError message={errors.password} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirmPassword">Confirm new password</Label>
          <PasswordInput
            id="confirmPassword"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={!!errors.confirmPassword}
          />
          <FieldError message={errors.confirmPassword} />
        </div>
        <Button type="submit" variant="brand" size="lg" className="w-full" loading={loading} disabled={!token}>
          Reset password
        </Button>
        <p className="text-center text-sm">
          <Link to="/forgot-password" className="font-medium text-primary hover:underline">
            Request a new link
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
