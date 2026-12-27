# xiaopai

The weekly staff roster for one restaurant. One manager, running on a laptop. See
[SPEC.md](SPEC.md) for what it does, [ARCHITECTURE.md](ARCHITECTURE.md) for
how it's built, and [tickets/](tickets/README.md) for the build, one ticket at a
time.

## First run

Install [Node](https://nodejs.org) 20 or later, then:

```bash
git clone https://github.com/andychangdev/xiaopai.git
cd xiaopai
npm run setup
```

That installs the exact dependencies in `package-lock.json`, builds the app,
creates `xiaopai.db` and makes [the Dock icon](#the-dock-icon). A new database
starts with placeholder staff, shift templates and trading hours. Name the
business on the Settings page; until then it's *Your restaurant*.

**To bring your data from another laptop**, copy its `xiaopai.db` into the
project folder before `npm run setup`. Each laptop then has its own copy, and
they don't sync.

## Getting the latest code

Click the Dock icon. If GitHub has newer code, it offers to update, which
takes about a minute, or to open the version you have. **Check for updates**
on the Settings page does the same without leaving the app. Neither updates a
laptop with edits or commits of its own. By hand, it's:

```bash
npm run latest
```

That pulls, then runs `npm run setup` again, which backs up `xiaopai.db` to
`backups/` before updating it. Stop `npm run dev` before updating. If an
update fails partway, the next click offers to try again.

Don't use `npm install` or `npm update` for this: they can change
`package-lock.json`, which puts laptops out of step and can block the next
pull or stop the icon offering one. If that's happened, run
`git checkout package-lock.json` and try again. `npm install <package>` is only
for adding a dependency.

## Scripts

| | |
|---|---|
| `npm run setup` | Dependencies, build, database and Dock icon, for the code that's here |
| `npm run latest` | Pull the latest code, then set it up |
| `npm run dev` | Development server with hot reload, on http://localhost:3000 |
| `npm run build` / `npm start` | Production build, then serve it |
| `npm test` | Vitest, for the rules in `lib/roster/` |
| `npm run typecheck` | TypeScript, no output |
| `npm run db:generate` | Write a new migration after changing `lib/db/schema.ts` |
| `npm run db:migrate` | Apply migrations to `xiaopai.db` |

`xiaopai.db` holds real staff names and is never committed. Back it up by
copying the file somewhere outside the project folder. Export backup on the
Settings page also downloads everything as JSON, to read and keep, but
it can't be imported.

## The Dock icon

Once it's in real use, one click starts the app: the icon starts the
production server on port 3210 if it isn't already up, then opens it in a
Chrome window with no address bar or tabs. If it's already open, the click
brings that window back instead. The server only listens on this machine,
since the app has no login.

`npm run setup` makes it if it isn't there. Drag `Roster.app` from
`~/Applications` to the Dock. The first click asks to let Roster access the
folder the project is in, such as Documents. Allow it, as that's where the server runs; if it's ever refused, turn Roster on
under System Settings → Privacy & Security → Files & Folders. The app runs
`scripts/launcher/run` from the project, so run `scripts/launcher/make-app.sh`
again only if the project folder moves, which may ask again.

It also asks to let Roster control Google Chrome, which is how it finds the
window that's already open. If that's refused, every click opens a new window;
turn it on under System Settings → Privacy & Security → Automation.

**After changing code yourself**, run `npm run db:migrate` if there's a new
migration, then `npm run build`. The icon only builds when you accept an update,
as building every time would make every open slow. A server that's already
running keeps serving the old build until the next click, which stops it and starts one on the new build.
That click reloads a window that's already open.

Closing the window leaves the server running until you log out. The icon
always uses the project's own `xiaopai.db`, even if `XIAOPAI_DB` is exported.
If it can't start the server, it says so and points at the server's log,
`/tmp/xiaopai.log`.
