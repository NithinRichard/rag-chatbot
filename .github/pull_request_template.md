<!--
  Thanks for opening a pull request!
  Please fill in every section below. Remove sections that genuinely don't apply.
-->

## Summary

<!-- One-paragraph description of what this PR does and why. -->

## Related issue

<!-- e.g. Closes #123 -->

## Type of change

- [ ] Bug fix (non-breaking)
- [ ] New feature (non-breaking)
- [ ] Breaking change (migration / env var / API contract change)
- [ ] Documentation only
- [ ] Refactor / chore

## How was this tested?

<!--
  Concrete steps a reviewer can copy-paste to verify. e.g.
  1. `docker compose up -d --build`
  2. Visit http://localhost:8080 and...
-->

## Screenshots / recordings

<!-- For UI changes, attach before/after screenshots or a short clip. -->

## Checklist

- [ ] I read [CONTRIBUTING.md](../CONTRIBUTING.md).
- [ ] My branch is rebased on the latest `main`.
- [ ] If I touched `models_db.py`, I added an Alembic migration in `backend/alembic/versions/`.
- [ ] If I added env vars, I updated `backend/.env.example` and the env table in `README.md`.
- [ ] If user-visible behaviour changed, I added an entry to `CHANGELOG.md` under `## [Unreleased]`.
- [ ] No secrets, real API keys, or customer data are committed.
- [ ] Frontend builds (`npm run build`) and backend imports (`python -c "from app.main import app"`).
