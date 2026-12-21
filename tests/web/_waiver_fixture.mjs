// The real roster can beat every available player after a daily refresh.
// Exercise the positive-gain path with a release in the mock league only.
export function releaseFromOtherRoster(json) {
  const rosters = JSON.parse(json);
  const team = rosters.find(r => r.roster_id !== 4 && r.players.includes('4984'));
  if (!team) throw new Error('Expected Josh Allen on a different fixture roster');
  team.players = team.players.filter(id => id !== '4984');
  team.starters = team.starters.map(id => id === '4984' ? '0' : id);
  return JSON.stringify(rosters);
}
