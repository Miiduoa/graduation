'use client';

import { createContext } from 'react';

/** Account/context used only to hide a stale, server-verified school identity. */
export const SchoolSessionOwnerContext = createContext<string | null>(null);
