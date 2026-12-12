import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FormAlert } from '@/components/FormAlert';
import { PasswordInput, PasswordStrength } from '@/components/PasswordInput';
import { Button } from '@/components/ui/button';
import { FieldError, Input, Label } from '@/components/ui/input';
import { AuthLayout } from '@/layouts/AuthLayout';
import { authApi } from '@/services/endpoints';
import { apiFieldErrors, isEmail, isStrongPassword, type FieldErrors } from '@/utils/forms';

export default function SignupPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirmPassword: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [general, setGeneral] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: '' }));
  };

  const validate = () => {
    const e: FieldErrors = {};
    if (form.fullName.trim().length < 2) e.fullName = 'Please enter your full name.';
    if (!isEmail(form.email)) e.email = 'Please enter a valid email address.';
    if (!isStrongPassword(form.password)) e.password = 'Use 8+ characters with upper & lower case letters, a number and a symbol.';
    if (form.confirmPassword !== form.password) e.confirmPassword = 'Passwords do not match.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setGeneral('');
    if (!validate()) return;
    setLoading(true);
    try {
      const res = await authApi.signup(form);
      setSuccess(`${res.message} Redirecting to login…`);
      setTimeout(() => navigate('/login', { state: { email: form.email.trim(), signedUp: true } }), 1500);
    } catch (e) {
      const { fields, general: g } = apiFieldErrors(e);
      setErrors(fields);
      setGeneral(g);
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-primary hover:underline">
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormAlert message={general} />
        <FormAlert kind="success" message={success} />
        <div className="space-y-1.5">
          <Label htmlFor="fullName">Full name</Label>
          <Input id="fullName" autoComplete="name" value={form.fullName} onChange={set('fullName')} aria-invalid={!!errors.fullName} placeholder="Ada Lovelace" />
          <FieldError message={errors.fullName} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" value={form.email} onChange={set('email')} aria-invalid={!!errors.email} placeholder="you@example.com" />
          <FieldError message={errors.email} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <PasswordInput id="password" autoComplete="new-password" value={form.password} onChange={set('password')} aria-invalid={!!errors.password} />
          {form.password && <PasswordStrength password={form.password} />}
          <FieldError message={errors.password} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirmPassword">Confirm password</Label>
          <PasswordInput
            id="confirmPassword"
            autoComplete="new-password"
            value={form.confirmPassword}
            onChange={set('confirmPassword')}
            aria-invalid={!!errors.confirmPassword}
          />
          <FieldError message={errors.confirmPassword} />
        </div>
        <Button type="submit" variant="brand" className="w-full" size="lg" loading={loading} disabled={!!success}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
