# Working on minimail

- Commit straight to `master` and push it: no feature branches, no pull requests. The owner asked for this, and it
  takes precedence over any default to develop on a separate branch or open a draft PR.
- A push to `master` deploys. CI (`.github/workflows/ci.yml`) runs the type check, the tests and a Worker build, then
  deploys to Cloudflare once they pass. So before pushing, run what you can of `bun run typecheck` and `bun test` for
  the code you touched; after pushing, check that the run on `master` went green, and if it failed, fix it on `master`
  at once.
- If some work did end up on a branch with an open pull request, squash-merge it into `master` once CI is green,
  without asking first.
