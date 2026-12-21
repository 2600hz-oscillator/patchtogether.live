---
name: deploy
description: Inspect or operate application releases, GitHub Actions deploy workflows, dev/autotest/prod environments, post-deploy verification, incidents, and secrets.
---

# Deploy

Deployment changes external state. Inspect freely, but deploy, roll back, rerun,
or change shared configuration only when the user explicitly asks.

## Establish current truth

1. Read `.github/workflows/deploy.yml`, `.github/workflows/daily-prod-deploy.yml`,
   and `runbooks/deployment.md` before acting, and check which workflows are
   enabled with `gh workflow list --all`. Workflow code and its enabled state
   win over prose.
2. Resolve the full commit SHA and verify its CI conclusion.
3. Confirm the requested tier. Each web deploy also deploys that tier's
   rendezvous Worker (`packages/signal`) first; the Fly relay is retired.

Current topology (checked 2026-12-20): pushes to `main` deploy autotest and dev.
Production ships from `deploy.yml` in two ways only:

- A push to `main` that changes `version` in `package.json` (the
  `detect-version-bump` job compares it with `HEAD~1`). The `deploy-prod` job
  starts at once and does not wait for that commit's CI run on `main`; the gate
  is the required checks a PR must pass before it can merge.
- A manual `workflow_dispatch` with a prod target. Its `verify-ci` job requires
  the CI run for that exact commit to be green.

`daily-prod-deploy.yml` (the nightly "latest fully-green `main`" deploy) is still
in the repo but is disabled in GitHub (its last run was on 2026-11-09), so it
ships nothing. Re-check the triggers rather than trusting this summary.

## Operate safely

- Use the checked-in workflow/Taskfile entry point and follow
  `runbooks/deployment.md`.
- Never deploy an unverified/red commit. Do not infer permission for production
  from permission for dev.
- Never print secret values, credential-file locations, account identifiers, or
  endpoint topology. `runbooks/secrets-and-accounts.md` is the only repository
  home for that inventory.
- After deployment, verify the live tier reports the intended full SHA and run
  its smoke/health path. Report a partial deploy plainly; do not hide it behind a
  green build step.
- Prefer fix-forward. Rollback is a shared-system action and needs explicit
  owner direction.

Do not create an issue unless the owner explicitly approves it. A PR does not
need an issue; automated alert issues keep their workflow-owned lifecycle.
