# Add a feature or change the connector

1. Take or open the issue, then make a branch from `main` named `<issue number>-<short name>`.
2. Read `decisions.md` for what is decided, and the page of Xero's manual named in `vendor.md`. Never guess an endpoint,
   a field, a limit or an error shape. What the manual does not say is settled by a call against a demo company.
3. Write the test first, in `test`, and see it fail.
4. Change the code in `src`. The rules in AGENTS.md hold.
5. A field or an operation that the capabilities declare needs a fixture in `test/fixtures` that fills or writes it. The
   contract test fails without one.
6. Update README.md when what a user can do changes, and `decisions.md` when something is decided or settled.
7. Run the commands in AGENTS.md. Coverage stays at 90 percent or more; commit the updated `.github/metrics.json`.
8. Open a draft pull request. The scope is `revision`. It is `major` only when the
   connector follows core to a new minor version: before 1.0.0 that scope raises the second number, not the first. A
   change that breaks code waits for that.

A change to the connector contract or the unified model is made in https://github.com/BlueRival/billfold first and
released there. This repository then moves to that version of `@billfold/server` in its own pull request.
