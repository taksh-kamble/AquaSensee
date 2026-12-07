import { Navigate, useLocation } from 'react-router-dom';
import { FullPageLoader } from '../components/ui';
import { useAuth } from '../context/AuthContext';

export default function ProtectedRoute({ children }) {
  const { user, authLoading } = useAuth();
  const location = useLocation();

  if (authLoading) {
    return <FullPageLoader message="Verifying AquaSense session..." />;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
}
