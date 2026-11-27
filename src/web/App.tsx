import HomePage from './pages/Home';
import ReportPage from './pages/Report';
import ScanProgressPage from './pages/ScanProgress';
import { useHashRoute } from './router';

export default function App() {
  const route = useHashRoute();

  if (route.startsWith('#/report/')) {
    return <ReportPage id={route.slice('#/report/'.length)} />;
  }
  if (route.startsWith('#/scan/')) {
    return <ScanProgressPage id={route.slice('#/scan/'.length)} />;
  }
  return <HomePage />;
}
