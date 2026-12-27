import { createBrowserRouter, Navigate, Outlet, ScrollRestoration } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import Sidebar from './components/Sidebar.jsx';
import { useRelay } from './data/relay.js';
import NewRunScreen from './screens/NewRunScreen.jsx';
import RunScreen from './screens/RunScreen.jsx';
import ReplayScreen from './screens/ReplayScreen.jsx';
import PoliciesScreen from './screens/PoliciesScreen.jsx';
import PolicyDetail from './screens/PolicyDetail.jsx';
import PolicyForm from './screens/PolicyForm.jsx';
import NotFound from './screens/NotFound.jsx';

function Frame() {
  const { announcement } = useRelay();
  return (
    <div className="frame">
      <a className="skip-link" href="#main">Skip to main content</a>
      <Sidebar />
      <main id="main" className="main" tabIndex={-1}><Outlet /></main>
      <div className="visually-hidden" role="status">{announcement}</div>
      <ScrollRestoration />
    </div>
  );
}

const router = createBrowserRouter([{
  element: <Frame />,
  children: [
    { path: '/', element: <Navigate to="/new" replace /> },
    { path: '/new', element: <NewRunScreen /> },
    { path: '/runs/:id', element: <RunScreen /> },
    { path: '/runs/:id/replay', element: <ReplayScreen /> },
    {
      path: '/policies',
      element: <PoliciesScreen />,
      children: [
        { path: 'new', element: <PolicyForm /> },
        { path: ':id', element: <PolicyDetail /> },
        { path: ':id/edit', element: <PolicyForm /> },
      ],
    },
    { path: '*', element: <NotFound /> },
  ],
}]);

export default function App() {
  return <RouterProvider router={router} />;
}
