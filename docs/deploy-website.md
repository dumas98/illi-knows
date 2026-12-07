# Deploying the website

The website deploys itself. When **CI** passes on `main`, the [Deploy website](../.github/workflows/deploy-website.yml) workflow builds `web/` and publishes it to Firebase Hosting (https://illi-knows.web.app). The API deploys the same way through Render.

- Pull requests don't deploy. Only pushes to `main` that pass CI do.
- If `main` moves on while CI runs, the older run skips its deploy, so a slow run can't put an older site back.
- To redeploy by hand: **Actions → Deploy website → Run workflow** on `main`.
- The build uses `web/.env.production` (in git). The Firebase web settings in it are public by design.

## One-time setup: the `FIREBASE_SERVICE_ACCOUNT` secret

GitHub needs a key that is allowed to publish to Firebase Hosting, and nothing more.

1. Open [Service accounts for illi-knows](https://console.cloud.google.com/iam-admin/serviceaccounts?project=illi-knows) in Google Cloud (same Google account as Firebase).
2. **Create service account**:
   - name it `github-deploy-website`, then click **Create and continue**;
   - add the roles **Firebase Hosting Admin** and **API Keys Viewer**;
   - click **Done**.
3. Create the key:
   - open the new account and go to **Keys**;
   - click **Add key → Create new key → JSON**. A `.json` file downloads.
4. Add it to GitHub:
   - in the repository, go to **Settings → Secrets and variables → Actions**;
   - click **New repository secret**;
   - set the name to `FIREBASE_SERVICE_ACCOUNT` and paste the whole contents of the `.json` file.
5. Delete the downloaded `.json` file. It's a password for the site, and GitHub now keeps its own copy.
6. Check it works: go to **Actions → Deploy website → Run workflow**, and expect a green run ending in "Deploy complete".

To revoke access later, delete the key (or the service account) in Google Cloud.

## Deploying from your own computer

Still works, for anyone added to the Firebase project:

```bash
npm run build -w @illi-knows/shared && npm run build -w @illi-knows/web && npx firebase deploy --only hosting
```
