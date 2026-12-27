# Working on Vestly

- **Read in one step.** Send file reads, searches and git lookups that don't depend on each other
  together, not one after another.
- **No local checks after docs-only edits.** If only Markdown files changed since the code last
  passed, don't run lint, tests or the build. CI still runs everything.
- **Don't repeat what CI already ran.** When reviewing a branch or PR, read the CI result for its
  latest commit. If it passed, don't run the same checks again. Run `npm run check` yourself if CI
  is pending, failed, or ran on an older commit.
- **Check the app with `scripts/browser.mjs`.** `npm run shot -- /portfolio --theme light,dark` takes
  screenshots; import `browse` from it to click through a page. It starts the server, fills in
  made-up data and blocks price requests, so don't write a new setup script or `sleep` for the server.
