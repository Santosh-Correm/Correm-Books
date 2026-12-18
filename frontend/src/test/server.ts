import { setupServer } from 'msw/node';

/** Mock API for component tests only (never bundled into the app). */
export const server = setupServer();
