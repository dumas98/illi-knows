import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventSummaryDTO, PlaceDTO } from '@illi-knows/shared';
import { CampusMap } from '../components/CampusMap';

const stateFarm: PlaceDTO = {
  id: 'p1',
  key: 'state-farm-center',
  name: 'State Farm Center',
  kind: 'venue',
  center: [-88.235907, 40.096262],
  outline: null
};

// A game at State Farm Center, one per day.
function game(i: number): EventSummaryDTO {
  const startsAt = new Date(Date.UTC(2026, 11, 1 + i, 1)).toISOString();
  return {
    id: `game-${i}`,
    title: `Game ${i}`,
    category: 'Sports',
    startsAt,
    endsAt: new Date(Date.parse(startsAt) + 2 * 3_600_000).toISOString(),
    place: { id: stateFarm.id, key: stateFarm.key, name: stateFarm.name },
    locationText: 'State Farm Center',
    locationDetail: null,
    host: { name: 'Illini Athletics', organizationId: null },
    price: { isFree: true, amountCents: null, note: null },
    freeFood: false,
    source: { kind: 'organizer', handle: null, url: null },
    goingCount: 0,
    viewer: null
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('CampusMap', () => {
  it('groups events in the same building into one bubble', () => {
    // Skip the basemap so only the event markers draw.
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ layers: null })))));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <CampusMap
            places={[stateFarm]}
            events={Array.from({ length: 20 }, (_, i) => game(i))}
            onSelect={() => {}}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.getAllByRole('button', { name: /^20 events:/ })).toHaveLength(1);
    expect(screen.queryAllByRole('button', { name: /^\d+\. Game/ })).toHaveLength(0);
  });
});
