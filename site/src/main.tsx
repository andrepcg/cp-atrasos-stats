import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Fallback, Layout, RouteError } from './components/Layout.tsx';
import './styles.css';

/** Every page file exports `Component`. */
const router = createBrowserRouter([
	{
		Component: Layout,
		ErrorBoundary: RouteError,
		HydrateFallback: Fallback,
		children: [
			{ index: true, lazy: () => import('./pages/Overview.tsx') },
			{ path: 'comboios', lazy: () => import('./pages/Trains.tsx') },
			{ path: 'comboios/:n', lazy: () => import('./pages/Train.tsx') },
			{ path: 'dias/:data', lazy: () => import('./pages/Day.tsx') },
			{ path: 'estacoes', lazy: () => import('./pages/Stations.tsx') },
			{ path: 'estacoes/:code', lazy: () => import('./pages/Station.tsx') },
			{ path: 'rotas', lazy: () => import('./pages/Routes.tsx') },
			{ path: 'dados', lazy: () => import('./pages/Data.tsx') },
		],
	},
]);

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<RouterProvider router={router} />
	</StrictMode>,
);
