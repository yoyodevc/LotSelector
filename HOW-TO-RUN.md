# How to run Lot Selector on your PC

This guide is for a Windows PC. The project lives in `C:\Users\PC\LotSelector`.

You need three things running at the same time:

| Part | What it is | Address |
|---|---|---|
| Database | MariaDB (the "MySQL" in XAMPP) | port 3306 |
| API | The Express server in `apps/api` | http://localhost:4000 |
| Website | The Vite app in `apps/web` | http://localhost:5173 |

If any one of them is off, the site will not load or will show no lots.

---

## Part 1: One-time setup

Do this once on a new PC. If the project already runs on your PC, skip to Part 2.

### 1. Install the tools

- **Node.js 20 or newer** from https://nodejs.org (the LTS version is fine). After installing, open Command Prompt and check:
  ```
  node -v
  npm -v
  ```
  Both should print a version number.
- **XAMPP** from https://www.apachefriends.org, installed to `C:\xampp`.

### 2. Start the database

1. Open the **XAMPP Control Panel**.
2. Click **Start** next to **MySQL**. The name turns green.

### 3. Create the empty database

Open Command Prompt and run:
```
C:\xampp\mysql\bin\mysql.exe -u root -e "CREATE DATABASE IF NOT EXISTS lot_selector CHARACTER SET utf8mb4"
```
No message means it worked. You can also create it in phpMyAdmin at http://localhost/phpmyadmin.

### 4. Check the settings file

Open `C:\Users\PC\LotSelector\apps\api\.env` in Notepad. If it does not exist, copy `apps\api\.env.example` and rename the copy to `.env`. It should contain:
```
DATABASE_URL="mysql://root@127.0.0.1:3306/lot_selector"
JWT_SECRET="change-me-dev-secret"
PORT=4000
WEB_ORIGIN="http://localhost:5173"
```

### 5. Install packages, create the tables and load demo data

```
cd C:\Users\PC\LotSelector
npm run setup
```
This installs everything, creates the tables, and fills the database with the demo subdivision "Sunrise Hills" (28 lots), 3 house models, sample inquiries, and two logins. It takes a few minutes the first time.

---

## Part 2: Every time you want to use it

### 1. Start the database

Open the **XAMPP Control Panel** and click **Start** next to **MySQL**. Do this after every restart of the PC.

### 2. Start the API (first window)

Open Command Prompt and run:
```
cd C:\Users\PC\LotSelector
npm run api
```
Wait until you see `API listening on http://localhost:4000`. Leave this window open.

### 3. Start the website (second window)

Open a **second** Command Prompt and run:
```
cd C:\Users\PC\LotSelector
npm run web
```
Wait until you see `Local: http://localhost:5173/`. Leave this window open too.

### 4. Open the site

| Page | Address |
|---|---|
| Home page | http://localhost:5173 |
| 3D site map | http://localhost:5173/map |
| Staff area | http://localhost:5173/admin |

**Logins for the staff area**

| Role | Email | Password |
|---|---|---|
| Admin | `admin@lots.local` | `admin123` |
| Staff | `staff@lots.local` | `staff1234` |

These are demo accounts. Change them in the Users tab before anyone else uses the system.

### 5. Stop it

Close the two Command Prompt windows (or press `Ctrl + C` in each). Then click **Stop** next to MySQL in XAMPP if you like.

---

## When something goes wrong

| What you see | What to do |
|---|---|
| "This site can't be reached" on localhost:5173 | The website window was closed. Do Part 2, step 3 again. |
| The page opens but shows no lots, or "Could not load" | The API or the database is off. Check that MySQL is green in XAMPP and the API window is still open. |
| The API window says it cannot reach the database | Start MySQL in XAMPP, then close the API window and run `npm run api` again. |
| "Port 4000 (or 5173) is already in use" | An old window is still running it. Close the old Command Prompt windows and try again. |
| Login says wrong password | The demo data may have been changed. Reset it with `npm run seed -w apps/api` (this wipes all data, including inquiries and users). |
| Want to check the API is healthy | Open http://localhost:4000/api/health. It shows an error if the database is down. |

---

## Handy commands

Run these from `C:\Users\PC\LotSelector`:

| Command | What it does |
|---|---|
| `npm run api` | Starts the API on port 4000 |
| `npm run web` | Starts the website on port 5173 |
| `npm run setup` | First-time install, tables and demo data |
| `npm run seed -w apps/api` | Resets all data to the demo data (deletes everything else) |
| `npm run regrade -w apps/api` | Puts the Sunrise Hills lots on their hillside levels for the 3D map, keeping all other data |
| `npm run refresh-models -w apps/api` | Redraws the three demo house models and their pictures in `uploads/`. The database and your own uploads stay as they are |
| `npm run typecheck` | Checks the code for type errors |
| `npm test` | Runs the smoke tests (the API must be running) |

### Checking the 3D map

Add these to the end of the map address when you want to test the 3D view:

| Address ending | What it does |
|---|---|
| `?tier=0`, `?tier=1` or `?tier=2` | Forces Low, Medium or High detail. Without it the map picks one for the device. Buyers can also change it under **Display**. |
| `?probe=1` | Turns on the counters the test scripts read. Not needed for normal use. |

The scripts in `apps/web/scripts` (speed test, screenshots and the click-through test) are for developers. They need Playwright with Chromium and are explained at the bottom of `docs/3D_REDESIGN_NOTES.md`.

The folder `apps/web/public/draco` is needed to open compressed house models. Do not delete it.

To run it as one server (for a real deployment), see the "Run in production" section of `README.md`.
