import { describeRepoContract } from './repos.contract';
import { openMemoryDatabase } from './test-helpers';

describeRepoContract('SQLite (memoria)', async () => {
  const opened = openMemoryDatabase();
  return {
    uow: opened.uow,
    advanceTime: (ms) => opened.clock.advance(ms),
    close: () => opened.close(),
  };
});
