'use client';

import type { OrderVenue } from '@parallax/registry';
import type { VenueListing } from '@/lib/server/venueListings';
import { NetworkSelect } from './NetworkSelect';

/** Picks the network a stock is bought or sold on. Only networks that list it are offered. */
export function VenueSelect({
  venues,
  value,
  onChange,
}: {
  venues: VenueListing[];
  value: OrderVenue;
  onChange: (id: OrderVenue) => void;
}) {
  return (
    <NetworkSelect<OrderVenue>
      label="Network"
      value={value}
      onChange={onChange}
      options={venues.map((v) => ({ id: v.id, name: v.label }))}
    />
  );
}
