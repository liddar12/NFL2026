/* Deterministic test-only market board. Never written to data/adp.json.
 * With a real ADP document supplied, retain names/ids/ranks so browser
 * interception is coherent with the projection pool served by the test. */
const POS = ['QB', 'RB', 'WR', 'TE'];
const baseBoard = () => ({
  updated_utc: '2026-07-01T00:00:00Z',
  source: 'fantasyfootballcalculator ppr 12-team',
  format: 'ppr', league_size: 12, join_rate: 1,
  players: Array.from({ length: 128 }, (_, i) => ({
    gsis_id: `espn-fixture-${i}`, name: `Fixture Player ${i}`,
    position: POS[i % POS.length], team: null, adp: i + 1,
  })),
});

export function auctionBoard(base = baseBoard(), { available = true, budget = 200 } = {}) {
  const players = base.players.map(({ auction_value: _, ...r }, i) => ({
    ...r,
    ...(available && i < 120 ? { auction_value: i === 0 ? 0.29 : Math.max(1, 31 - Math.floor(i / 4)) } : {}),
  }));
  const priced = players.filter((r) => r.auction_value != null).length;
  return {
    ...base, players,
    auction_source: available ? 'espn kona ownership.auctionValueAverage' : null,
    auction_budget: available ? budget : null,
    auction_join_rate: available ? Math.round(1000 * priced / players.length) / 1000 : null,
    auction_status: available ? 'priced' : 'unavailable',
    auction_reason: !available ? 'insufficient_source_coverage' : budget == null ? 'budget_unknown' : null,
    auction_season: 2026,
  };
}
