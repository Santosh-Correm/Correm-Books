import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Link, RouterProvider, useSearchParams } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { TableSearch } from '../data-table';

const onSearch = vi.fn<(v: string) => void>();

function ListPage() {
  const [params, setParams] = useSearchParams();
  const value = params.get('search') ?? '';
  return (
    <div>
      <TableSearch label="Search projects" value={value} onChange={(v) => { onSearch(v); setParams(v ? { search: v } : {}, { replace: true }); }} />
      <p>Searching: {value || '(nothing)'}</p>
      <Link to="/projects/p-1">Open Apollo</Link>
    </div>
  );
}

/** The detail page's code takes a moment to load, as a lazy route does on first visit. */
function renderList(detailDelayMs: number) {
  const router = createMemoryRouter(
    [
      { path: '/projects', element: <ListPage /> },
      {
        path: '/projects/:id',
        lazy: () => new Promise((resolve) => { setTimeout(() => { resolve({ Component: () => <h1>Project Apollo</h1> }); }, detailDelayMs); }),
      },
    ],
    { initialEntries: ['/projects'] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe('TableSearch', () => {
  it('applies the search after the user stops typing', async () => {
    onSearch.mockClear();
    renderList(0);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'apo');
    expect(await screen.findByText('Searching: apo')).toBeInTheDocument();
    expect(onSearch).toHaveBeenLastCalledWith('apo');
  });

  it('does not cancel opening a row that was clicked before the search settled', async () => {
    onSearch.mockClear();
    const router = renderList(700);
    const user = userEvent.setup();
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'apo');
    // Clicked within the 300 ms debounce; the detail page is still loading when the search would fire.
    await user.click(screen.getByRole('link', { name: 'Open Apollo' }));
    expect(await screen.findByRole('heading', { name: 'Project Apollo' }, { timeout: 3_000 })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/projects/p-1');
    expect(onSearch).not.toHaveBeenCalled();
  });
});
