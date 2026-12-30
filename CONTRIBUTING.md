# Contributing

## Development

Use Node.js ^22.22.2, ^24.15.0, or >=26.0.0 and npm. Install the exact versions recorded in the lockfile, then run the
same checks as CI:

```bash
npm ci
npm run lint
npm run build
npm run coverage
npx playwright install --with-deps chromium
npm run test:e2e
```

Add or update tests alongside behavior changes. The unit and component suite enforces 100% coverage;
Playwright checks the production preview on desktop and mobile.

## Security

Do not commit credentials or secrets. Every `VITE_` variable is public in the shipped bundle; place
protected provider credentials in a server-side relay. Report vulnerabilities privately as described
in [SECURITY.md](SECURITY.md).

## Releases

For each release:

1. Update `CHANGELOG.md` and move the release notes from `Unreleased` under the new version and date.
2. Set the project version in `package.json` and `package-lock.json` with
   `npm version 1.2.3 --no-git-tag-version`, replacing `1.2.3` with the release version.
3. Open and merge a pull request after CI and security checks pass.
4. Create and publish the matching `v<major.minor.patch>` Git tag from the merge commit, then verify
   the GitHub Pages deployment.

Use semantic versioning: breaking changes increment major, backward-compatible features increment
minor, and fixes increment patch. Dependencies remain exactly pinned and changes are reviewed through
the normal Dependabot pull request checks.
