# Release

CONTRIBUTING.md, under "Releases", describes the whole process. The points below are what a maintainer does by hand.

- Every merged pull request is released. A pull request enters the release queue only when someone who may approves its
  head commit (CONTRIBUTING.md has the roles): the label `release` for internal work, an owner's approving review for work
  from the public, or
  `gh workflow run release.yml -f pull_request=<number>`. The queue merges one pull request at a time, so
  several may be approved at once.
- A push after the approval ends the turn. Approve the new head again.
- When the queue says a branch does not apply on `main`: rebase it on `main`, push, and approve it again.
- A pull request from a fork: the queue pushes it, with its version commit, to `fork/<number>`, merges that, and
  closes the fork's pull request with a link.
- A Dependabot pull request needs no scope line and no change log, and it is approved like other internal
  work, after a check that only versions change and that each pinned commit is the one of its release.
- An issue "Read the late result of ...": the queue merged without a check of another company whose service was down.
  Once the service works, read its result for that code, fix what it finds in a new pull request, and close the issue.
- A release that failed: fix the cause, then `gh workflow run release.yml -f tag=v<version>`. Never make a new tag
  for the same version.
- After a release, check: `npm view @billfold/xero version`, the GitHub release with the package attached, and
  `gh attestation verify billfold-xero-<version>.tgz --repo BlueRival/billfold-xero-connector --signer-repo BlueRival/.github-oss`.
