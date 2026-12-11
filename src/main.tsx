import './app/pageLoaders';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { routes } from './app/routes';
import './styles/tokens.css';
import './styles/app.css';
createRoot(document.getElementById('root')!).render(<StrictMode><RouterProvider router={createBrowserRouter(routes)} /></StrictMode>);
