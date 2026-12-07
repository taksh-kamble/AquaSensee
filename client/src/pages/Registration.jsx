import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthSplitLayout from '../components/AuthSplitLayout';
import { AlertBanner, Button, InputField } from '../components/ui';
import { useAuth } from '../context/AuthContext';

export default function Registration() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function validateForm() {
    const errors = {};
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName || trimmedName.length < 2) {
      errors.fullName = 'Full name must be at least 2 characters.';
    }
    if (!trimmedEmail) {
      errors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = 'Enter a valid email address.';
    }
    if (!password || password.length < 8) {
      errors.password = 'Password must be at least 8 characters.';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitError('');

    if (!validateForm()) return;

    setSubmitting(true);
    try {
      await register({
        fullName: fullName.trim(),
        email: email.trim(),
        password,
      });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setSubmitError(
        err.message || 'Unable to create account. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthSplitLayout subtitle="Connect your ESP32 controller in minutes and keep water parameters, feeding schedules, and fish health on track.">
      <div className="w-full max-w-md bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-8 shadow-sm flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h2 className="font-headline text-headline-lg text-light-on-surface">
            Create your account
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Start managing your smart aquarium with AquaSense.
          </p>
        </header>

        <AlertBanner
          tone="error"
          message={submitError}
          onDismiss={() => setSubmitError('')}
        />

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          <InputField
            label="Full Name"
            type="text"
            icon="person"
            required
            autoComplete="name"
            placeholder="Taksh Patel"
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              if (fieldErrors.fullName) {
                setFieldErrors((prev) => ({ ...prev, fullName: '' }));
              }
            }}
            error={fieldErrors.fullName}
          />

          <InputField
            label="Email Address"
            type="email"
            icon="mail"
            required
            autoComplete="email"
            placeholder="taksh@aquasense.io"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) {
                setFieldErrors((prev) => ({ ...prev, email: '' }));
              }
            }}
            error={fieldErrors.email}
          />

          <InputField
            label="Password"
            type="password"
            icon="lock"
            required
            minLength={8}
            autoComplete="new-password"
            placeholder="Minimum 8 characters"
            helperText="Must be at least 8 characters."
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) {
                setFieldErrors((prev) => ({ ...prev, password: '' }));
              }
            }}
            error={fieldErrors.password}
          />

          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={submitting}
            className="mt-2 w-full"
          >
            {submitting ? 'Creating Account...' : 'Create Account'}
          </Button>
        </form>

        <footer className="pt-4 border-t border-light-outline-variant text-center">
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Already have an account?{' '}
            <Link
              to="/login"
              className="font-label text-light-primary hover:underline"
            >
              Sign in
            </Link>
          </p>
        </footer>
      </div>
    </AuthSplitLayout>
  );
}
