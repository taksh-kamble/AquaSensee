export const NAV_ITEMS = Object.freeze([
  {
    path: '/dashboard',
    label: 'Dashboard',
    icon: 'dashboard',
    description: 'Overview telemetry, feeding, water, and recent aquarium events.',
  },
  {
    path: '/monitoring',
    label: 'Aquarium Monitoring',
    icon: 'monitoring',
    description: 'Live DS18B20, HC-SR04, turbidity clarity, and sensor health.',
  },
  {
    path: '/feeding',
    label: 'Feeding Management',
    icon: 'restaurant',
    description: 'Manual feeding control, ESP32 schedule sync, and history.',
  },
  {
    path: '/water',
    label: 'Water Management',
    icon: 'water_drop',
    description: 'Tank level gauges, controlled water changes, and emergency stop.',
  },
  {
    path: '/disease-detection',
    label: 'AI Disease Detection',
    icon: 'biotech',
    description: 'Fish photo screening and structured screening history.',
  },
  {
    path: '/history',
    label: 'Activity History',
    icon: 'history',
    description: 'Searchable event log across feeding, water, AI, and sensors.',
  },
  {
    path: '/settings',
    label: 'Settings',
    icon: 'settings',
    description: 'Profile, aquarium thresholds, alerts, and ESP32 diagnostics.',
  },
]);

export function getRouteMeta(pathname) {
  return (
    NAV_ITEMS.find(
      (item) => pathname === item.path || pathname.startsWith(`${item.path}/`)
    ) || NAV_ITEMS[0]
  );
}
