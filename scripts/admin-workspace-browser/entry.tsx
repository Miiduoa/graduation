import React from 'react';
import { createRoot } from 'react-dom/client';
import { AdminWorkspace } from '@/features/admin/AdminWorkspace';
import { SchoolAdminConsole, type SchoolAdminPage } from '@/features/school-admin/SchoolAdminConsole';
import '@/app/globals.css';
import { initializeFixtureSession } from './session';

const params = new URLSearchParams(window.location.search);
document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';
// A signed-in session survives in-app links that drop ?role=, as a real session cookie would.
const role = params.get('role') || sessionStorage.getItem('fixture-role') || 'operator';
sessionStorage.setItem('fixture-role', role);
initializeFixtureSession(role);
// /school/admin and its pages (members, review, records, settings), as the app routes them.
const schoolPage = /^\/school\/admin(?:\/(members|review|records|settings))?$/.exec(
  window.location.pathname,
);
createRoot(document.getElementById('root')!).render(
  schoolPage ? (
    <SchoolAdminConsole page={(schoolPage[1] as SchoolAdminPage | undefined) ?? 'home'} />
  ) : (
    <AdminWorkspace />
  ),
);
