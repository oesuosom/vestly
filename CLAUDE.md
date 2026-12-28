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
- **Run the full check in the background while reading.** When a review needs the full check, start
  `npm run check` as a background task and carry on with the review. Don't edit files until it ends,
  or its result won't match the code.
- **Ask Figma for exact nodes.** Fetch nodes by ID and split big edits into small calls. In scripts,
  set `figma.skipInvisibleInstanceChildren = true`, and don't walk a whole page or use `findAll` on it.
- **Don't wait on a stuck GitHub connection.** Give `git fetch` and `git pull` a 10-second limit, using
  the tool's own timeout (macOS has no `timeout` command), then try again. Never cut off a push.
