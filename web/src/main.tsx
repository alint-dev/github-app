import { ThemeProvider } from 'next-themes'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'

import { MeProvider } from './app/me'
import { StatusProvider } from './app/status'
import { HomePage } from './routes/home'
import { NotFoundPage } from './routes/not-found'
import { DashboardRedirect, LegacyRunRedirect } from './routes/redirects'
import { RootLayout } from './routes/root'
import { ScopeRoute } from './routes/scope'
import { SetupDonePage, SetupPage } from './routes/setup'

import './index.css'

const router = createBrowserRouter([
  {
    children: [
      { element: <HomePage />, index: true },
      { element: <SetupPage />, path: 'setup' },
      { element: <SetupDonePage />, path: 'setup/done' },
      { element: <DashboardRedirect />, path: 'dashboard/*' },
      { element: <LegacyRunRedirect />, path: 'runs/:id' },
      // `/github/acme`, `/github/acme/api/-/pulls/7`, … see `app/paths.ts`.
      { element: <ScopeRoute />, path: ':host/*' },
      { element: <NotFoundPage />, path: '*' },
    ],
    element: <RootLayout />,
    path: '/',
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <StatusProvider>
        <MeProvider>
          <RouterProvider router={router} />
        </MeProvider>
      </StatusProvider>
    </ThemeProvider>
  </StrictMode>,
)
