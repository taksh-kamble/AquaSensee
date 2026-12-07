import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute';
import PublicOnlyRoute from './components/PublicOnlyRoute';
import AppShell from './components/layout/AppShell';
import { Card, EmptyState, StatusBadge } from './components/ui';
import { getRouteMeta, NAV_ITEMS } from './config/navigation';
import { AuthProvider } from './context/AuthContext';
import { DeviceProvider, useDevices } from './context/DeviceContext';
import { NotificationProvider } from './context/NotificationContext';
import Login from './pages/Login';
import Registration from './pages/Registration';
import Dashboard from './pages/Dashboard';
import Monitoring from './pages/Monitoring';
import Feeding from './pages/Feeding';
import WaterManagement from './pages/WaterManagement';
import DiseaseDetection from './pages/DiseaseDetection';
import ActivityHistory from './pages/ActivityHistory';
import Settings from './pages/Settings';

function RoutePlaceholder() {
  const { pathname } = useLocation();
  const { activeDevice, activeDeviceId, devices, devicesLoading } =
    useDevices();
  const routeMeta = getRouteMeta(pathname);

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-headline-lg text-light-on-surface">
            {routeMeta.label}
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            {routeMeta.description}
          </p>
        </div>
        {activeDevice ? (
          <StatusBadge status={activeDevice.connectionStatus} />
        ) : null}
      </div>

      {!devicesLoading && devices.length === 0 ? (
        <EmptyState
          icon="water_drop"
          title="No aquariums linked to this account yet"
          description="AppShell, navigation, aquarium switching, and alerts are active. Full screen widgets and device provisioning will be wired in upcoming Phase 2 milestones."
        />
      ) : (
        <Card className="p-6 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-aqua-soft text-aqua-blue">
              <span
                className="material-symbols-outlined text-[20px]"
                aria-hidden="true"
              >
                {routeMeta.icon}
              </span>
            </span>
            <div>
              <h3 className="font-title text-title-md text-light-on-surface">
                {routeMeta.label} View Placeholder
              </h3>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Milestone 2 AppShell &amp; Navigation active on{' '}
                <code className="font-mono text-mono-sm text-light-primary">
                  {routeMeta.path}
                </code>
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-light-outline-variant text-body-sm">
            <div>
              <dt className="font-label text-label-sm text-light-on-surface-variant">
                Selected Aquarium
              </dt>
              <dd className="font-label text-label-lg text-light-on-surface mt-0.5">
                {activeDevice ? activeDevice.name : 'None'}
              </dd>
            </div>
            <div>
              <dt className="font-label text-label-sm text-light-on-surface-variant">
                Device ID
              </dt>
              <dd className="font-mono text-mono-sm text-light-primary mt-0.5">
                {activeDeviceId || 'Unassigned'}
              </dd>
            </div>
            <div>
              <dt className="font-label text-label-sm text-light-on-surface-variant">
                Capacity
              </dt>
              <dd className="font-mono text-mono-sm text-light-on-surface mt-0.5 tabular-nums">
                {activeDevice ? `${activeDevice.capacityLiters} L` : '-'}
              </dd>
            </div>
          </dl>
        </Card>
      )}
    </section>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <DeviceProvider>
          <NotificationProvider>
            <Routes>
              <Route
                path="/login"
                element={
                  <PublicOnlyRoute>
                    <Login />
                  </PublicOnlyRoute>
                }
              />
              <Route
                path="/register"
                element={
                  <PublicOnlyRoute>
                    <Registration />
                  </PublicOnlyRoute>
                }
              />

              <Route
                element={
                  <ProtectedRoute>
                    <AppShell />
                  </ProtectedRoute>
                }
              >
                {NAV_ITEMS.map((item) => (
                  <Route
                    key={item.path}
                    path={item.path}
                    element={
                      item.path === '/dashboard' ? (
                        <Dashboard />
                      ) : item.path === '/monitoring' ? (
                        <Monitoring />
                      ) : item.path === '/feeding' ? (
                        <Feeding />
                      ) : item.path === '/water' ? (
                        <WaterManagement />
                      ) : item.path === '/disease-detection' ? (
                        <DiseaseDetection />
                      ) : item.path === '/history' ? (
                        <ActivityHistory />
                      ) : item.path === '/settings' ? (
                        <Settings />
                      ) : (
                        <RoutePlaceholder />
                      )
                    }
                  />
                ))}
              </Route>

              <Route path="/" element={<Navigate to="/dashboard" replace />} />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </NotificationProvider>
        </DeviceProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
