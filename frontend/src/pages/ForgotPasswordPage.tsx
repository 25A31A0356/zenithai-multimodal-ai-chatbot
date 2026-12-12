import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { FormAlert } from '@/components/FormAlert';
import { Button } from '@/components/ui/button';
import { FieldError, Input, Label } from '@/components/ui/input';
import { AuthLayout } from '@/layouts/AuthLayout';
import { authApi } from '@/services/endpoints';
import { apiFieldErrors, isEmail } from '@/utils/forms';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [general, setGeneral] = useState('');
  const [sent, setSent] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setGeneral('');
    if (!isEmail(email)) return setError('Please enter a valid email address.');
    setError('');
    setLoading(true);
    try {
      const res = await authApi.forgotPassword(email);
      setSent(res.message);
    } catch (err) {
      const { fields, general: g } = apiFieldErrors(err);
      setError(fields.email ?? '');
      setGeneral(g);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout title="Forgot your password?" subtitle="Enter your email and we'll send you a link to reset it.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormAlert message={general} />
        <FormAlert kind="success" message={sent} />
        {sent && (
          <p className="text-xs text-muted-foreground">
            Running locally without email set up? The reset link is printed in the backend terminal.
          </p>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!error} />
          <FieldError message={error} />
        </div>
        <Button type="submit" variant="brand" size="lg" className="w-full" loading={loading}>
          Send reset link
        </Button>
        <p className="text-center text-sm">
          <Link to="/login" className="font-medium text-primary hover:underline">
            Back to login
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
