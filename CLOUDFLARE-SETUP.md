# Put Bingo online (GitHub Pages + Cloudflare Workers)

Copy this ZIP into the root of your existing Robin-Tsai-RealEstate project, preserving the folder paths. Confirm the replacement of src/components/Bingo/Bingo.jsx. Keep the rest of your project, including the original Bingo CSS, local bingo-server folder, public assets and package.json.

The browser still uses server-sent events when you run the original Node server locally. Production uses WebSockets on a Cloudflare Durable Object, backed by its own SQLite database. All public visitors receive live snapshots without refreshing. Master sessions and numbers persist in the Durable Object database. The cloud history starts empty; existing local history is not imported automatically.

## 1. Prepare Cloudflare

Use a Cloudflare account with Workers & Pages and Durable Objects enabled. You may be asked to enable your workers.dev subdomain. Install a current Node.js 22 or later for Wrangler if needed (your original Node server can still run with Node 20). Check the account's free-plan quotas/usage before a large event.

In bingo-cloudflare/wrangler.toml, the allowed origins currently assume your website is https://robinrealestate.me (with or without www). If your actual domain differs, change BINGO_ALLOWED_ORIGINS so it contains your exact public website origin. Do not include path or trailing slash.

## 2. Deploy the backend
From the React project root, run in PowerShell:

```powershell
cd bingo-cloudflare
npm install
npx wrangler login
npm run deploy
```

A browser opens for Cloudflare authorization. Use your own Cloudflare account. Deployment creates a Worker named robin-bingo and its named SQLite Durable Object. Copy the public HTTPS URL Wrangler prints, for example:
https://robin-bingo.YOUR-SUBDOMAIN.workers.dev

Set the password as a Cloudflare Secret:

```powershell
npx wrangler secret put BINGO_MASTER_PASSWORD
```

Enter the desired master password when prompted (password1234 for the original test, but pick a stronger private password for an internet-facing site). Do not write it into wrangler.toml, React code, GitHub or public files. Cloudflare stores it separately from the code. The original local password.txt continues to work for the old Node server.

The Worker rejects master logins until the secret is configured. Open the actual Worker URL followed by /api/bingo/state in your browser; on a new deployment you should see {"numbers":[]}.

Optional: later, in Workers & Pages > robin-bingo > Settings > Domains & Routes, add a custom domain, e.g. bingo-api.robinrealestate.me if the zone is yours. The workers.dev URL works without a custom domain.

## 3. Deploy React
Return to the repository root:

```powershell
cd ..
$env:REACT_APP_BINGO_API_URL = "https://robin-bingo.YOUR-SUBDOMAIN.workers.dev"
$env:REACT_APP_BINGO_TRANSPORT = "websocket"
npm run deploy
```

Replace the example URL with the actual Worker URL. Do not append /api/bingo or /events. The environment variables above are included in the React production build; they are not secrets. If you use a GitHub Actions build instead of running npm run deploy yourself, set these two values in the workflow build environment. If using Cloudflare Pages to build the React frontend automatically, set them in the Pages project's build environment variables instead.

For convenience you can also add those values to .env.production.local (which should be ignored by Git), but existing process environment values override its settings. Do NOT put the password in any REACT_APP_* variable.

## 4. Git source control
Commit both frontend and backend from the same repository. Check that no password or environment secret is tracked before committing:

```powershell
git check-ignore bingo-server/password.txt
git ls-files bingo-server/password.txt bingo-cloudflare/.dev.vars
git add src/components/Bingo/Bingo.jsx bingo-cloudflare CLOUDFLARE-SETUP.md
git status
git commit -m "Deploy live Bingo on Cloudflare Workers"
git push origin main
```

If git ls-files prints a previously tracked secret file, stop and untrack it using git rm --cached <file>, then rotate any exposed secret. Do not push private secrets. npm run deploy uploads the React build; npm run deploy inside bingo-cloudflare deploys the backend. A Git push alone does not deploy the Worker unless you configure Workers Builds or GitHub Actions.

## 5. Live test
Visit your actual website in two windows, or from your phone and computer. The Bingo connection indicator should say Live. Log in as master in one window, add 25, and verify both windows turn 25 green. Remove 25 in the master window and check both turn white. Verify that the ordinary user has no edit controls. Refresh both windows: history should persist.

## 6. Local testing is unchanged
In terminal 1:
```powershell
node bingo-server/server.cjs
```

In terminal 2, from the React project root:
```powershell
$env:REACT_APP_BINGO_API_URL = "http://localhost:8787"
$env:REACT_APP_BINGO_TRANSPORT = "sse"
npm start
```

To test the Cloudflare backend itself locally, create a private bingo-cloudflare/.dev.vars file with BINGO_MASTER_PASSWORD="password1234" and start npm run dev from bingo-cloudflare. Then set the React API origin to the dev URL Wrangler prints (normally http://localhost:8787) and set REACT_APP_BINGO_TRANSPORT="websocket". Stop the original Node server first if they use the same port.

## Verification
The supplied core tests use Node SQLite with simulated connected clients; they exercise authentication, rejected edits, range/duplicate validation, two-client broadcasts, persistent storage/reconstruction, login rate limits and logout. Run using Node 22.13+ (Node 24 recommended):
```powershell
cd bingo-cloudflare
npm test
```
The Cloudflare runtime and actual domain deployment must still be verified in your own Cloudflare account; no account was connected in the implementation environment.

Official docs:
- https://developers.cloudflare.com/durable-objects/best-practices/websockets/
- https://developers.cloudflare.com/workers/configuration/secrets/
- https://developers.cloudflare.com/workers/wrangler/commands/
