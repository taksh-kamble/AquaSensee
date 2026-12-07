import { Navigate } from 'react-router-dom';
import { FullPageLoader } from '../components/ui';
import { useAuth } from '../context/AuthContext';

export default function PublicOnlyRoute({ children }) {
  const { user, authLoading } = useAuth();

  if (authLoading) {
    return <FullPageLoader message="Checking authentication status..." />;
  }

  if (user) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
}
