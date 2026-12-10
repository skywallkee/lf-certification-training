# Testing

What the test suite covers, where each part lives, when CI runs it, and how to run it on your machine.

## The suites

| Suite | What it checks | Where | Runs in CI |
| --- | --- | --- | --- |
| Unit | Pure logic: scoring, quotas, study plan, readiness, CSP, content validation, lab check commands | `platform/*/*/test/*.test.ts` | Every PR (`CI / Lint, typecheck, test`) |
| Integration (web) | The web app's server modules against a real Postgres: lesson progress, notes, limits, lab sessions and the waiting line, multiple-choice mocks, configurable mocks, discussions, unsubscribe links, search, review queue | `platform/apps/web/test/integration/` | Every PR |
| Integration (lab controller) | The controller as the web app and browser use it: `start()` with the fake provider, the internal API with its shared secret, the terminal WebSocket with tokens and origins, configuration checks | `platform/apps/lab-controller/test/app.test.ts`, `sessions.test.ts` | Every PR |
| Narrator | The narrator HTTP service with the voice model replaced by a fake: request validation, errors, log hygiene | `platform/narrator/tests/` | Every PR |
| Coverage floors | Each package fails its run if coverage drops below its floor | `vitest.config.ts` in each package | Every PR |
| End-to-end and accessibility | Every page in a real browser against a production build, axe on every page | `platform/apps/web/e2e/` | Every PR (`CI / End-to-end and accessibility`) |
| Docker stack smoke | Every image builds, the stack starts healthy, `scripts/smoke.sh` | `.github/workflows/ci.yml` | Every PR |
| Lab self-test | Each lab's reference solution scores 100 and each wrong answer fails, on real clusters | `.github/workflows/labs.yml` | Changed labs on PRs, all labs nightly |

## Running it locally

Unit tests need nothing:

```sh
pnpm test
```

Integration tests need a Postgres they may wipe. They create their own databases next to the one you name
(`lfct_test_web`, `lfct_test_labs`, `lfct_test_controller`) and skip when `TEST_DATABASE_URL` is not set:

```sh
docker compose up -d postgres
export TEST_DATABASE_URL=postgres://postgres:postgres@localhost:4432/lfct_test
pnpm test             # unit + integration
pnpm test:coverage    # the same, with the coverage floors CI enforces
```

The coverage floors only hold with the integration tests included, so run `test:coverage` with `TEST_DATABASE_URL` set.

Narrator tests need only Python 3.12 or later, no packages:

```sh
python3 -m unittest discover -s platform/narrator/tests -v
```

End-to-end tests: see the comment at the top of `platform/apps/web/playwright.config.ts`.

## Writing integration tests

- Make users with `newLearner()` (`test/integration/helpers.ts`) so every test has rows of its own and files can run
  in parallel.
- Wrap database tests in `describeDb(...)` so they skip without `TEST_DATABASE_URL`.
- Lab capacity counts every running session in the database, so only `labs-limits.test.ts` creates lab sessions.
- Check that a new test can fail: break the code it guards for a moment and watch it go red.

## Coverage floors

The floors sit just under today's numbers. Raise a package's floor when you add tests; never lower it to make a PR
pass. The web app counts only `src/lib` and `src/server`; pages and components are covered by the Playwright suite.
The lab controller's Docker provider is exercised by the lab self-test on real clusters rather than by unit tests.
