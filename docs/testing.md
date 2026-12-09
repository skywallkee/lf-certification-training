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
| Access control | Every page and API route has a rule (public, signed in, admin, or owner only); anonymous, learner, other-learner and admin requests are checked against it, and a new route without a rule fails the test. Also `next=` redirects, the sign-in origin check, cookie flags, scheduler tokens | `platform/apps/web/e2e/access-control.spec.ts` | Every PR (in the e2e job) |
| XSS | Discussion posts, author names and lesson notes full of script, event handlers and `javascript:` links render inert | `platform/apps/web/e2e/xss.spec.ts` | Every PR (in the e2e job) |
| Secrets, dependencies, Dockerfiles | gitleaks over the git history (`.gitleaks.toml`), `pnpm audit --prod` and `pip-audit` at high, hadolint (`.hadolint.yaml`) | `.github/workflows/security.yml` | Every PR |
| Image vulnerabilities, passive DAST | Trivy on every built image (fails on a fixable critical), ZAP baseline against the running stack (report only) | `.github/workflows/security.yml` | Nightly and on demand |
| End-to-end and accessibility | Every page in a real browser against a production build, axe on every page | `platform/apps/web/e2e/` | Every PR (`CI / End-to-end and accessibility`) |
| Bundle size | The browser JavaScript of the production build stays within its gzipped budget (total and largest chunk) | `scripts/check-bundle-size.mjs` | Every PR (in the e2e job) |
| Load (k6) | Public pages, search, signed-in pages, lab controller health and the terminal WebSocket, narrator, against p95 latency and error budgets; profiles `smoke`, `load`, `stress` | `perf/k6/load.js`, `.github/workflows/perf.yml` | Nightly and on demand |
| Lighthouse | Performance, accessibility, LCP, CLS and blocking time budgets for the main public pages | `perf/lighthouserc.json`, `.github/workflows/perf.yml` | Nightly and on demand |
| Docker stack smoke | Every image builds, the stack starts healthy, `scripts/smoke.sh` | `.github/workflows/ci.yml` | Every PR |
| Image rules | Who each image runs as (non-root, or the controller dropping root), healthchecks, size budgets, no credentials in layers or ENV, the web app cannot rewrite its own code | `scripts/test-images.sh` | Every PR (in the Docker job) |
| Content quality | Over the real `content/`: no duplicate question stems or options, "choose N" matches the correct answers, the correct answer's position is not predictable, https sources, lesson links resolve, every lab and mock task lists the images it runs | `platform/packages/curriculum/test/content-quality.test.ts` | Every PR |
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

Performance tests run against a running stack (`docker compose up --build -d --wait`). k6 runs in Docker, so nothing
needs installing; results land in `perf/results/` (git-ignored):

```sh
mkdir -p perf/results && chmod 777 perf/results
docker run --rm --network host -v "$PWD/perf:/perf" grafana/k6:1.8.3 run -e PROFILE=smoke /perf/k6/load.js
# signed-in pages too: add -e EMAIL=... -e PASSWORD=... for an onboarded learner
npx --yes @lhci/cli@0.16.1 autorun --config=perf/lighthouserc.json
pnpm --filter @lfct/web build && node scripts/check-bundle-size.mjs
```

`smoke` is one user for 30 s, `load` ramps to 30 users (the default), `stress` to 100. On the home server, run
`load` or `stress` at a quiet time, because they share the machine with real learners.

## Writing integration tests

- Make users with `newLearner()` (`test/integration/helpers.ts`) so every test has rows of its own and files can run
  in parallel.
- Wrap database tests in `describeDb(...)` so they skip without `TEST_DATABASE_URL`.
- Lab capacity counts every running session in the database, so only `labs-limits.test.ts` creates lab sessions.
- Check that a new test can fail: break the code it guards for a moment and watch it go red.

## Adding a route

`e2e/access-control.spec.ts` lists every `page.tsx` and `route.ts` with who may open it. Add your route to `ROUTES`
with a URL to try and its access level; the test fails until you do.

## Coverage floors

The floors sit just under today's numbers. Raise a package's floor when you add tests; never lower it to make a PR
pass. The web app counts only `src/lib` and `src/server`; pages and components are covered by the Playwright suite.
The lab controller's Docker provider is exercised by the lab self-test on real clusters rather than by unit tests.
