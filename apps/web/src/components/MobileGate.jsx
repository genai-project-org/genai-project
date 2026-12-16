import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import InstallApp from '@/pages/InstallApp';
import { detectDevice, isExemptPath } from '@/lib/device';

// Phones and tablets (including "desktop site" mode) get the install screen instead of the
// web app. Routes the mobile app itself opens in the browser are exempt (see isExemptPath).
export default function MobileGate({ children }) {
  const { pathname } = useLocation();
  const device = useMemo(() => detectDevice(), []);

  if (device.blocked && !isExemptPath(pathname)) return <InstallApp os={device.os} />;
  return children;
}
