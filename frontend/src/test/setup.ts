import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from './server';

// The app calls the API with relative URLs ("/api/v1/…"); Node's Request needs an absolute one.
const NodeRequest = globalThis.Request;
globalThis.Request = class extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' && input.startsWith('/') ? new URL(input, window.location.origin) : input, init);
  }
};

// jsdom has no ResizeObserver; Radix Switch/Checkbox measure themselves with it. Real browsers have it.
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe(): void { /* jsdom does no layout */ }
    unobserve(): void { /* jsdom does no layout */ }
    disconnect(): void { /* jsdom does no layout */ }
  };
}

beforeAll(() => { server.listen({ onUnhandledFrame: 'error' }); });
afterEach(() => {
  server.resetHandlers();
  cleanup();
  localStorage.clear();
});
afterAll(() => { server.close(); });
