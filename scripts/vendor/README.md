# Shared calibration runtime

These five Python files come from the [SelfLearning engine snapshot](https://github.com/liddar12/SelfLearning/tree/b029b20a5305c6804514ec40a3be4ea09e72fb98/packages/selflearn-core/selflearn_core) used by the NFL canary. They are unchanged. The daily process can calculate a second estimate without network access to another repository. The hosted service independently records player forecasts and outcomes.

Keep domain logic in `scripts/game_learning.py`. Update the package from the engine repository using the same pin as the canary. Verify all five file hashes and run `SELFLEARNING_CHECKOUT=/path/to/SelfLearning node --test tests/feature/selflearning_games.test.mjs` with that checkout at the intended revision. Replay actual archived locks before adopting any new scoring method.
