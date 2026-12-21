# What Week 15 would have looked like with the injury fix

**December 21, 2026 · 11:05 a.m. CST evidence cutoff · 14 decisions, one tie, one pending**

The official record stays **8 right, 6 wrong**. Processing the injury report from the opening build before calculating its picks would have moved one choice from Arizona to the Jets. The alternate record is **9 right, 5 wrong**. Its probability estimates scored slightly worse. More confidence in the losing Tampa Bay pick outweighed the improvement on the Jets.

| Forecast set | Right | Wrong | Accuracy | Two-outcome Brier | Single-outcome Brier |
|---|---:|---:|---:|---:|---:|
| Original published locks | 8 | 6 | 57.1% | 0.4194 | 0.2097 |
| Opening build with that run’s injury report | 9 | 5 | 64.3% | 0.4230 | 0.2115 |
| Last published before each kickoff | 7 | 7 | 50.0% | 0.4506 | 0.2253 |
| Last pregame build with its own injury report | 7 | 7 | 50.0% | 0.4506 | 0.2253 |
| SelfLearning replay of the original locks | 8 | 6 | 57.1% | 0.4265 | 0.2132 |
| SelfLearning replay of the corrected opening build | 8 | 6 | 57.1% | 0.4296 | 0.2148 |

Lower Brier is better. The app sums squared errors for both teams before averaging games. The single-outcome convention scores the home team only. The two-outcome score ranges from 0 to 2. These are winner predictions. A parlay containing several legs is a different event.

## Every matchup

Scores are away first. The replay columns describe a hypothetical opening build. The final column scores that replay. Baltimore and Pittsburgh tied. New England at Kansas City had yet to kick off. Both are excluded from the binary scores.

| Away @ home | Score | Locked pick | Grade | Replayed pick | Grade | Brier |
|---|---:|---|---|---|---|---:|
| SF @ LAC | 31–21 | SF 83.49% | Right | SF 83.49% | Right | 0.0545 |
| SEA @ PHI | 25–17 | SEA 79.09% | Right | SEA 79.09% | Right | 0.0874 |
| CHI @ BUF | 28–34 | BUF 57.41% | Right | BUF 57.41% | Right | 0.3628 |
| MIA @ GB | 7–28 | GB 81.62% | Right | GB 81.62% | Right | 0.0676 |
| IND @ TEN | 14–20 | IND 55.46% | Wrong | IND 55.46% | Wrong | 0.6152 |
| CLE @ NYG | 13–21 | NYG 52.32% | Right | NYG 52.32% | Right | 0.4547 |
| BAL @ PIT | 13–13 | PIT 74.69% | Tie | PIT 74.69% | Tie | — |
| NO @ TB | 32–20 | TB 69.24% | Wrong | TB 77.61% | Wrong | 1.2047 |
| ATL @ WAS | 22–21 | WAS 66.58% | Wrong | WAS 66.58% | Wrong | 0.8866 |
| CIN @ CAR | 20–45 | CIN 56.05% | Wrong | CIN 56.05% | Wrong | 0.6283 |
| JAX @ HOU | 16–10 | JAX 60.44% | Right | JAX 60.44% | Right | 0.3130 |
| NYJ @ ARI | 35–14 | ARI 51.15% | Wrong | **NYJ 59.53%** | **Right** | 0.3276 |
| DEN @ LV | 31–30 | DEN 74.55% | Right | DEN 74.55% | Right | 0.1295 |
| DAL @ LAR | 23–30 | LAR 73.55% | Right | LAR 73.55% | Right | 0.1399 |
| DET @ MIN | 27–24 | MIN 57.02% | Wrong | MIN 57.02% | Wrong | 0.6503 |
| NE @ KC | Pending | KC 59.61% | Pending | KC 59.61% | Pending | — |

## Which errors affected decisions

The [first publication](https://github.com/liddar12/NFL2026/commit/9e05dc1c3416f517f60b07f0f669af076abaa4a8) recorded the lock on December 15 at 1:33:43 a.m. CST. The same job received the injury file at 1:34:34 a.m., **51 seconds later**, and published at 1:40:09 a.m. The original lock could not have seen this later file. The replay asks what would have happened if that job had fetched injuries first. It keeps the other inputs fixed and never rewrites a lock.

- Arizona’s chart still listed Carson Beck first. The opening report marked him out. Applying the existing 75 Elo point adjustment moved that pick to the Jets. The final pregame forecast had moved back to Arizona. The later [gamebook](https://static.www.nfl.com/image/upload/v1797812274/gamecenter/ac60617b-4feb-11f1-abca-2c54536568a9.pdf#page=1) is for verification only. Both Beck and Kedon Slovis threw passes.
- The same adjustment for New Orleans’ Tyler Shough increased Tampa Bay’s probability. A loss at 77.61% costs more than a loss at 69.24%.
- The last pregame refresh picked Houston at 50.20% after the opening Jacksonville pick. Jacksonville won. Pre-kickoff refreshes can move in either direction.
- Both Minnesota charts already named Kirk Cousins. The 57.02% home pick survives the correction. The Vikings [identified Cousins as the starter](https://www.vikings.com/news/inactives-detroit-lions-2026-week-15). The postgame box score records 44 pass attempts for him. The 52% shown after the game uses later information and cannot enter this comparison.

## Explanation defects

The [review behind the original report](https://github.com/liddar12/NFL2026/blob/b6a657ae093862376b56261bee1e07f84d6a2ee3/data/review.json) used a projected player and a recent injury file to describe a past game. The new explanation uses that fixture’s passing attempts and shows multiple quarterbacks when appropriate. An attempt count alone cannot identify a starter.

Among the six misses, five games had nine quarterback or score defects. Four outdoor forecasts also went missing from the explanations and Arizona’s retractable roof was described as indoor without a game-time confirmation. These symptoms cannot be counted as nine incorrect predictions.

| Losing pick | Original quarterback issue | Corrected passing evidence | Winner-first score reversed |
|---|---|---|---|
| Washington | Atlanta showed Daniel Jones | Andy Dalton | Yes |
| Cincinnati | None found | Joe Burrow and Bryce Young | No |
| Indianapolis | Riley Leonard | Anthony Richardson | No |
| Tampa Bay | New Orleans showed Tyler Shough | Spencer Rattler | Yes |
| Arizona | No Arizona passer displayed | Carson Beck and Kedon Slovis | Yes |
| Minnesota | Kyler Murray | Kirk Cousins | Yes |

The same problem affected wins. Philadelphia, the Giants and Jacksonville displayed a different quarterback from the observed passers. Las Vegas had no passer displayed. The tied game lacked passing context for both clubs. The rebuilt review matched both teams in all 223 completed games. It excludes unresolved player identities, byes, mismatched games and late estimates from scored forecasts. Missing evidence is never enough to assign a player zero.

## Learning and remaining games

The Week 15 replay trained on 177 eligible decisions with outcomes recorded before the earliest lock. The later analysis can use 178 eligible earlier-week decisions. Both exclude Week 5 and Thursday results from training. On 143 replayed decisions over ten weeks, the shared calibrator picked 95 winners versus 91 for the baseline. Its two-outcome Brier was 0.419116 versus 0.415227. The 95% interval for the paired change was −0.025667 to +0.038615 from 10,000 resamples of whole weeks. Ten clusters provide limited precision. The added analysis runs alongside the baseline. The original model retains pricing authority.

The separate Monte Carlo calculation holds all completed games fixed, including both ties. It simulates 10,000 remaining seasons and estimates how each side’s playoff chances differ with a win or loss. It uses simplified tiebreakers and assumes future games have a winner. The simulation summarizes uncertainty conditional on the original odds. It supplies no independent evidence that those odds are accurate.

The roster cross-check caught two Kansas City players missing from the ESPN injury feed. The [Chiefs’ transaction history](https://www.chiefs.com/team/transactions/2026) records both Brashard Smith and Tyquan Thornton on reserve. The replay withheld seven lines across those two players. Previously recorded offers remain in history.

## Pregame parlay check

At 1:08 p.m. CST on December 21, 2026, 15 games had started. The last saved
GAME slates before those kickoffs and the WEEK slate before the first game
contained 63 cards. There were 16 full hits, 46 losses and one void. Three
more GAME cards for New England at Kansas City could still change. The
single-outcome parlay Brier was 0.225131 across 50 cards with a saved joint
probability and only binary leg outcomes. The other 13 had at least one
void leg. Twelve of those already lost on another leg.

The 25 hits in 95 review rows include replacements. For example, the
[last pregame Detroit at Minnesota revision](https://github.com/liddar12/NFL2026/blob/23f5b3be8765fb58512092918f684f09771504d7/data/parlays.json)
precedes kickoff. Later combinations cannot earn credit in that matchup.
The [record definition](../POST_GAME_REVIEW.md#pregame-parlay-record)
explains the checks and gives the distinction between saved and delivered cards.

## Reproduce the analysis

The [CSV](week15_decisions_20261221.csv) contains every probability, per-game Brier, pick, result, input timestamp and source revision. The [replay](probes/week15.py) uses the [December 21 data revision](https://github.com/liddar12/NFL2026/commit/352cc48b1fb23feffe1ba5d27acef9be98eaee2e). Run from a full checkout of the fixed source with Python 3.12.

```sh
PYTHONPATH=. python3 docs/qa/probes/week15.py /tmp/week15_decisions.csv
diff -u docs/qa/week15_decisions_20261221.csv /tmp/week15_decisions.csv
```

The replay checks event identity, scheduled status, pre-kickoff publication, scores and the original Brier. It checks the base formula against archived team ratings rounded to two decimals and applies only the change in the quarterback penalty to the published probability rounded to four decimals. Rounding can affect the last digit. The only adopted player-availability term in those game probabilities was quarterback absence. This analysis cannot quantify the effects of a different game model or hypothetical player usage.

## Follow-up on two-way players

The December 21 review found a second source of incorrect history. A weekly stat row can identify a player's defensive position and still contain his offensive production. Filtering those rows before matching a player let the snap fallback substitute zero yards. The [Jaguars list Travis Hunter at WR/CB](https://www.jaguars.com/team/players-roster/travis-hunter/logs/). [NFL Pro records four catches for 59 yards and a touchdown in London](https://pro.nfl.com/players/player/58204).

The graders now use the same player ID linked through the roster and an independent snap sheet from that final game. The sheet must show positive offensive snaps at an offensive position with matching team, opponent and fixture. Unverified or contradictory evidence stays unresolved. A defensive appearance with no offensive snaps or production keeps the existing absence rule. The original forecast, offer and capture bytes stay unchanged.

Replaying the same captured files with the original and revised graders covered 44,516 graded MY cards across the season. The comparison kept the same card IDs and found 135 corrected measurements.

| Week | Receiving yards before → after | MY cards | New full hits | New voids | Still lost |
|---|---|---:|---:|---:|---:|
| 6 | 0 → 59 | 105 | 14 | 8 | 83 |
| 11 | 0 → 3 | 28 | 0 | 0 | 28 |
| 12 | 0 → 29 | 2 | 2 | 0 | 0 |

Those eight voids each had at least one other void leg. They earn no full-hit credit. Separate anytime-TD cards had one Week 9 receiving measurement corrected from zero to −1 with no change in verdict. Week 15 had no change in MY results or game picks. Hunter's Week 15 player review now includes the measured 1.6 PPR points for 16 rushing yards. His 12 additional player scores through Week 14 are historical grading corrections. No prediction was generated from these outcomes in the replay.

A different condition affected Devin Singletary. The [original locked projection](https://github.com/liddar12/NFL2026/blob/ef481ce966b8986d1015e81378323a99813e4986/data/estimates/2026.json) listed Kansas City. The Week 15 event feed placed him with the Giants, consistent with the [Giants' preview](https://www.giants.com/news/numbers-stats-giants-vs-browns-week-15-jj-mccarthy-malik-nabers-isaiah-likely-shedeur-sanders-harold-fannin). The game mismatch prevents his Giants performance from settling a Chiefs forecast. The current roster has him on the Giants.

## Keeping the score histories publishable

Between November 16 and December 21 the MY score file grew from 56.4 MB to 94.0 MB. Another two weekly increases at that rate would have exceeded [GitHub's 100 MiB limit](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github). Both MY and anytime touchdown results now keep one complete card per line. The schema, field order, leg IDs, results, timestamps and browser paths stay the same.

The migration reruns both resolvers using the release's frozen grading inputs and the saved generation times. To verify that only formatting changed, run the following from the migration commit with its first parent available.

```sh
python3 - <<'PY'
import json
import pathlib
import subprocess

for kind in ("my", "atd"):
    path = pathlib.Path(f"data/{kind}_card_scores.json")
    previous = subprocess.check_output(["git", "show", f"HEAD^:{path}"])
    current = json.loads(path.read_bytes())
    assert (json.dumps(current, ensure_ascii=True, indent=2) + "\n").encode("ascii") == previous
    print(kind, len(current["cards"]), len(previous), path.stat().st_size)
PY
```

The normal smoke check compares each file against the exact new representation. A partial write or non-finite number leaves the previous complete file in place.

## Why repeated player refreshes changed a ranking

The [December 21 refresh](https://github.com/liddar12/NFL2026/commit/3939e87388225b707e71fa90dfd33a89deed2a84) ranked 367 projection candidates using history saved for the previous 300. Missing the cutoff made earlier seasons disappear from the next calculation. A second defect switched the stadium lookup to a team identity file with no roof fields when applying injuries.

I held the player pool, five completed seasons, injury report and model weights fixed and reran the ranking six times. The old calculation alternated between two lists. Five players entered and five left at each step. Keaton Mitchell alternated between 63.92 and 42.28 projected season PPR points, and Davis Allen alternated between 40.53 and 58.09. The first replay reproduced all 300 published values.

The revised calculation loads the closed seasons for all 367 candidates before ranking. Both passes use the same stadium fixture. Only after applying injuries does it publish history for the final 300, in projection order. The remaining 67 have their past points and games saved for outages. Those rows are excluded from display and backtest counts.

All six corrected runs and one simulated outage returned identical rankings and scores. The independent pipeline run matched all 300 scores. Compared with the linked snapshot, six players entered, six left and 71 remaining season projections changed. All 59 New England–Kansas City lines had the same model probabilities. The three game cards and the original 16 Week 15 game locks were unchanged. This verifies repeatability. Future accuracy still needs pregame validation.

Run `node --test tests/feature/player_history_stability.test.mjs` to exercise the cutoff, outage, final ordering, stadium handoff and historical stats source preference without network access. The weekly backtest now requests the same nflverse release tag used by the grading pipeline first, keeping the older tag as a fallback.

The projection step used to read the previous 2025 backtest before the workflow scored the new cohort. This left two different numbers on the Model page. In the rehearsal the old panel showed a scenario MAE of 52.804. The new cohort measured 54.184 over 230 players. The normal backtest now updates both records together from that measurement. It leaves the model choice, signal weights, locked estimates and graded outcomes intact. The difference between two cohorts is not an accuracy comparison.
