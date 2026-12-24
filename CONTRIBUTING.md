# Contributing to @billfold/xero

Thank you for helping. Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).

- To report a bug or ask for a feature, open an issue and pick its form.
- To report a vulnerability, never open an issue: follow [SECURITY.md](SECURITY.md).
- To change the code or the documentation, open a pull request.

## Build and test

Use the Node.js version in `.nvmrc`, then run `npm ci`.

The tests need no network and no Xero account.

| Command                     | What it does                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `npm run build`             | Compiles `src` into `dist`.                                                                               |
| `npm run format`            | Formats every file with Prettier.                                                                         |
| `npm run lint`              | Builds the package, runs oxlint, and refuses comments that switch a check off and text that is not ASCII. |
| `npm run typecheck`         | Checks the types of the code and its tests.                                                               |
| `npm run typecheck:package` | Checks the built package as a user of it sees it, and that wrong uses of it do not compile.               |
| `npm test`                  | Runs the tests. Fails when coverage drops below `.github/metrics.json`.                                   |
| `npm run metrics`           | Runs the tests and records coverage and tests in `.github/metrics.json`.                                  |
| `npm run test:real`         | Packs the package as it is published, installs it, and runs it.                                           |
| `npm run test:live`         | Runs the live tests against a Xero demo company. README.md names the variables they need.                 |

- Write the test first and see it fail.
- The code has no `any`, no `unknown`, no type assertion, no `!` after a value, and no function that calls itself. The
  linter refuses each one.
- A commit runs the formatter, the linter and the type check. GitHub runs every check on each pull request, and the
  tests on every version of Node.js that `engines` in `package.json` allows.

`.github/pipeline.json` holds what GitHub runs, and on which versions of Node.js.

## Open a pull request

1. Fork the repository on GitHub, make a branch from `main`, and open a pull request against `main`.
2. Fill in every section of the pull request template.
3. The description states the scope of the change on one line: `change_scope: revision`, `change_scope: minor` or
   `change_scope: major`.
4. The section `## Change log` lists each thing a user of @billfold/xero would notice, one item each. A change with
   nothing for users has one item that starts with `Internal:`.
5. Do not set the version, and do not edit `CHANGELOG.md`. The release bot writes them.

## Releases

Every change reaches `main` through a pull request, and every merged pull request is a release on npm, under the tag
`latest`.

Who may merge: anyone may clone or fork this repository, open a pull request, and review one. Only an organization
admin decides what merges into `main`, and the release bot does the merging.

- A pull request from anyone outside the `maintainers` team merges only after an admin approves its current head commit,
  in person. An agent may review it and comment; it never approves it.
- GitHub does not let an author approve their own pull request. An admin puts their own pull request in the release
  queue with the label `release`, or by running the queue by hand.
- The release queue admits a pull request only on one of those approvals, checked against the admin role at that
  moment. The write role is not enough, and the bot never admits its own work.
- The bot merges through a bypass that works only on pull requests: it never pushes to `main`, and it never merges
  past a failing or missing check.

Each GitHub release has the package exactly as npm has it, with its build provenance signed through Sigstore: which
workflow built it, from which commit. The shared workflow signs, so to check a package:
`gh attestation verify billfold-xero-<version>.tgz --repo BlueRival/billfold-xero-connector --signer-repo BlueRival/.github-oss`.

The steps are in the workflow that BlueRival's open-source projects share, https://github.com/BlueRival/.github-oss.
`.github/pipeline.json` holds what is particular to @billfold/xero, and `.github/workflows/release.yml` names the exact
commit of the shared workflow that @billfold/xero uses.

1. The pull request description has one line that states the scope of the change:
   - `change_scope: revision` for a fix, or a change users do not notice. 2.1.4 becomes 2.1.5.
   - `change_scope: minor` for a new feature that keeps existing code working. 2.1.4 becomes 2.2.0.
   - `change_scope: major` for a change that can break existing code. 2.1.4 becomes 3.0.0.
2. The description has a section `## Change log`: a list with one item for each thing a user of @billfold/xero would
   notice. A change with nothing for users has one item that starts with `Internal:`. A description without the
   section, or with an empty one, fails the check `Description`.
3. A pull request enters the release queue only when an admin approves its current head commit. Passing checks alone
   never merge anything. An admin approves a pull request in one of three ways:
   - an approving review on GitHub;
   - the label `release`, for a pull request the admin opened, because GitHub does not let the author of a pull
     request approve it. The label does not count on a pull request from a fork;
   - Actions, Release, Run workflow, or `gh workflow run release.yml -f pull_request=<number>`.

   A push after the approval needs a new approval. Pull requests are merged one at a time, in the order they were
   approved. At its turn, the queue puts the branch on top of `main` as it is then, and adds one commit last. That
   commit sets the version in `package.json` and `package-lock.json`, and writes the release, with its version, the
   day and those items, at the top of `CHANGELOG.md`. Do not set the version or write that file by hand. When the
   branch does not apply on `main`, the queue says so on the pull request and moves on: rebase the branch on `main`,
   push, and approve it again.

4. Lint and the type checks run on the latest LTS version of Node.js, and the tests on each supported version. The
   package is built and packed once, as it is published, then installed and run on each supported version, on Linux x64. @billfold/xero has no code that depends on the operating system or the
   processor, so no other system is tested. Every check has to pass before the merge: lint, the type checks, the
   tests, the real runs, CodeQL, Socket, the dependency review and npm audit. When the service of
   Socket is down, the queue merges without its result, and opens an issue to read it later.
5. The queue marks that commit with the checks `Version` and `Outside checks`, which only the queue sets, waits until
   the required checks pass, and the release bot merges the pull request. Only then does the next pull request get its
   turn. Two rule sets guard `main`. The rule set `main` requires every check, so nothing reaches `main` outside the
   queue. The rule set `main review` requires a review from a code owner (`.github/CODEOWNERS`); the release bot may
   skip that one rule, on a pull request only, because the admin's approval let the pull request into the queue. A
   failed check, or a push to the branch, ends the turn; the pull request needs a new approval. The queue never runs
   code from the pull request. It cannot push to a fork, so for a pull request from a fork it pushes the approved
   commit, with its version commit, to the branch `fork/<number>` of this repository, merges a pull request from that
   branch, and closes the fork's pull request with a link to it.
6. Merging tags the commit `v<version>`, and the tag publishes the package to npm and creates the GitHub release. The
   release packs the package from the tag, and publishes it only when it is the same, byte for byte, as the one the
   real runs installed. Releases
   run one at a time, in the order of their tags. When GitHub cancels a job because no runner took it, the failed jobs
   run again, up to 3 attempts in all. A release that fails for any other reason opens an issue, and is run again by
   hand: Actions, Release, Run workflow, or `gh workflow run release.yml -f tag=v<version>`.

A pull request from Dependabot needs no scope line and no change log. It counts as a revision, its one change log
item is `Internal:` and its title. Like every pull request, it waits for an admin's approval.
