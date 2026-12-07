import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import AuthSplitLayout from '../components/AuthSplitLayout';
import { AlertBanner, Button, InputField, Modal } from '../components/ui';
import { useAuth } from '../context/AuthContext';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath =
    (location.state && location.state.from && location.state.from.pathname) ||
    '/dashboard';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [forgotModalOpen, setForgotModalOpen] = useState(false);

  function validateForm() {
    const errors = {};
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      errors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = 'Enter a valid email address.';
    }
    if (!password) {
      errors.password = 'Password is required.';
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
      await login({
        email: email.trim(),
        password,
      });
      navigate(fromPath, { replace: true });
    } catch (err) {
      setSubmitError(
        err.message || 'Unable to sign in. Please verify your credentials.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthSplitLayout subtitle="Monitor water telemetry in real time, automate feeding and water changes, and screen fish health with AI.">
      <div className="w-full max-w-md bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-8 shadow-sm flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h2 className="font-headline text-headline-lg text-light-on-surface">
            Welcome back
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Sign in to your AquaSense dashboard.
          </p>
        </header>

        <AlertBanner
          tone="error"
          message={submitError}
          onDismiss={() => setSubmitError('')}
        />

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          <InputField
            label="Email Address"
            type="email"
            icon="mail"
            required
            autoComplete="email"
            placeholder="you@aquasense.io"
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
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) {
                setFieldErrors((prev) => ({ ...prev, password: '' }));
              }
            }}
            error={fieldErrors.password}
            labelAction={
              <button
                type="button"
                onClick={() => setForgotModalOpen(true)}
                className="text-label-md font-label text-light-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-aqua-blue/40 rounded"
              >
                Forgot password?
              </button>
            }
          />

          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={submitting}
            className="mt-2 w-full"
          >
            {submitting ? 'Signing In...' : 'Sign In'}
          </Button>
        </form>

        <footer className="pt-4 border-t border-light-outline-variant text-center">
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Don&apos;t have an account?{' '}
            <Link
              to="/register"
              className="font-label text-light-primary hover:underline"
            >
              Create an account
            </Link>
          </p>
        </footer>
      </div>

      <Modal
        open={forgotModalOpen}
        onClose={() => setForgotModalOpen(false)}
        title="Password Recovery"
        subtitle="AquaSense v1 Account Policy"
        icon="info"
        iconTone="aqua"
        footer={
          <Button
            variant="primary"
            onClick={() => setForgotModalOpen(false)}
          >
            Got it
          </Button>
        }
      >
        <p className="font-body text-body-md text-light-on-surface-variant">
          Automated email-based password recovery is outside AquaSense v1 scope
          until an outbound email service is configured. Please contact your
          system administrator if you need your password reset.
        </p>
      </Modal>
    </AuthSplitLayout>
  );
}
