export function propInjuryDeadline(pool) {
  if (!pool || !Object.hasOwn(pool, 'prop_injury_expires_utc')) return Infinity;
  const value = pool.prop_injury_expires_utc;
  const deadline = typeof value === 'string' && value.endsWith('Z') ? Date.parse(value) : NaN;
  return Number.isFinite(deadline) ? deadline : -Infinity;
}

export const PROP_INJURY_HOLD = 'Player props are on hold until fresh injury data is published.';

// Player participation is a condition of the estimate. A recent injury
// report and an open game cannot establish who will take the field.
export function provisionalPropNote(cards) {
  const hasPlayer = cards.some(card => card.legs?.some(leg =>
    ['qb_pass_yds', 'rb_rush_yds', 'wr_rec_yds', 'anytime_td'].includes(leg.market)));
  return hasPlayer ? '<div class="corr prop-availability"><span><strong>Provisional player lines.</strong> '
    + 'Probabilities assume the player participates. Check official game-day status before kickoff.</span></div>' : '';
}
