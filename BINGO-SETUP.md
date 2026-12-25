# Bingo — HomeswithR React website

## What's included
- Full original `src/` folder with the new Bingo section after Appraisal and the last Bingo navigation tab.
- `bingo-server/`: small Node.js backend; no third-party dependencies.
- A 1–75 History grid: white boxes with black numbers before drawing; green boxes for drawn numbers.
- Public read-only live updates, master-only controls, duplicate and range checks, and click-to-delete with confirmation.
- Latest drawn number and count displayed above History.

## 1. Merge these files into your React project

Unzip this archive into your existing React project's root (the folder containing your existing package.json and public folder). Replace its src folder with the included src folder, or copy only the following changed files:

- src/App.jsx
- src/components/Header/Header.jsx
- src/components/Header/Header.css
- src/components/Bingo/Bingo.jsx
- src/components/Bingo/Bingo.css

Add the entire bingo-server/ folder next to src/. Keep your original package.json, public folder, images and any other project files. They were not included in the original upload.

## 2. Local development

Install Node.js 18 or newer if necessary. No npm install is required for the Bingo backend.

In a new PowerShell terminal, from the project root:

```powershell
$env:BINGO_MASTER_PASSWORD = "password1234"
$env:BINGO_ALLOWED_ORIGINS = "http://localhost:3000"
node bingo-server/server.cjs
```

macOS/Linux equivalent:

```bash
BINGO_MASTER_PASSWORD=password1234 BINGO_ALLOWED_ORIGINS=http://localhost:3000 node bingo-server/server.cjs
```

The Bingo server listens on port 8787 by default.

In your React project's existing .env.local file (create it if absent), add:

```dotenv
REACT_APP_BINGO_API_URL=http://localhost:8787
```

Restart your usual React development server, e.g. `npm start`, so the frontend picks up this setting. If your React app uses a different local port, change BINGO_ALLOWED_ORIGINS to the correct origin. Do NOT put the master password in the React .env file.

## 3. Publish for real users

You must deploy the backend as well as the React frontend. A static-only site (including GitHub Pages) cannot share data across devices or securely check a master password on its own.

Deploy bingo-server/ as a persistent Node.js web service (start command: `npm start` inside bingo-server). Configure:
- BINGO_MASTER_PASSWORD = password1234 (server-side environment variable only; change to a stronger secret if the game is public)
- BINGO_ALLOWED_ORIGINS = your exact public frontend origin, for example https://your-website.example (no trailing slash)
- BINGO_DATA_FILE = an absolute path on a persistent writable disk, e.g. /data/bingo-history.json
- PORT = supplied by your hosting provider, or 8787 by default

Keep one backend instance running with its persistent disk. History saves on every successful change; master sessions are in memory and must be renewed after a server restart (or 24 hours / logout). The backend uses Server-Sent Events; ensure your host/proxy supports long-lived streaming and disables response buffering for /api/bingo/events. Use HTTPS for both frontend and API.

For a separately hosted backend, set REACT_APP_BINGO_API_URL to its public HTTPS origin (no /api/bingo suffix) in your frontend production build environment, then rebuild and redeploy your React app. All visitors must use the same backend, not localhost.

Alternatively configure your existing host/reverse proxy to forward /api/bingo/* to the Bingo server on the same public origin. In that case omit REACT_APP_BINGO_API_URL and no cross-origin setup is needed.

## 4. How to run the game
1. Open Bingo at the very bottom of the website.
2. On the master device, select Master login and enter password1234.
3. Enter each drawn number (1–75) and press Enter. The field clears for the next draw. The public History updates automatically.
4. To correct a mistake, tap the green number (while logged in as master) and confirm removal. It returns to white on every connected device.
5. Other users do not need any password. They simply open the same website and see History. They cannot add or delete numbers.
6. Log out when finished. The same tab remembers the master login after reload until logout, expiry or server restart.

## 5. Test
Backend automated tests:
```bash
cd bingo-server
npm test
```
The tests cover password enforcement, unauthenticated add/delete rejection, two independent live event streams, invalid and duplicate numbers, deletions, viewer reconnect, CORS, logout and persistence after restart.

Manual UI test after merging into your full project:
- Open two browser windows (one normal and one private/incognito).
- In the first, log in as master, type 17, press Enter, then type 75 and press Enter.
- In both windows verify that only those two numbers become green without refreshing.
- Click the green 17 in the master window and confirm: both displays should turn 17 white.
- Refresh the spectator window; 75 should remain green.
- Verify the spectator cannot modify the grid.
- Try adding 75 again, 0 and 76 in the master window; each should be rejected.

The original upload was source-only (no React dependencies, assets or project-level package.json). The backend integration tests were run; a complete build of the original React project must be performed in your full local project.
