# Fix a bug

1. Reproduce the report with the shortest program, on the versions it names.
2. Find out whether the fault is here or in core (`@billfold/server`). A fault of core is an issue in
   https://github.com/BlueRival/billfold, and it is fixed there, never worked around here.
3. Write a test in `test` that fails the same way, before any fix.
4. Find the first wrong decision in the code, and fix it there. Do not add a special case where the fault only
   shows.
5. Run the commands in AGENTS.md.
6. Open a draft pull request with scope `revision`, and a change log item that starts with `Fixed:`.
