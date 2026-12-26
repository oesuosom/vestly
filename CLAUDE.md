# Working on Vestly

- **Read in one step.** Send file reads, searches and git lookups that don't depend on each other
  together, not one after another.
- **No local checks after docs-only edits.** If only Markdown files changed since the code last
  passed, don't run lint, tests or the build. CI still runs everything.
- **Don't repeat what CI already ran.** When reviewing a branch or PR, read the CI result for its
  latest commit. If it passed, don't run the same checks again. Run `npm run check` yourself if CI
  is pending, failed, or ran on an older commit.
