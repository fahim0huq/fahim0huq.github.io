# AppTester

A private portal for testing apps with people you pick. Testers sign up with an email and
password, you approve them, and they work through their task list each day.

- `server/` one small Node server: accounts, rules, data and files. Its only package is `pg`.
- `src/` the site (React)
- `test/` security tests (`npm test`) and a browser test (`test/e2e.py`)

## Settings

| Name | What it is |
| --- | --- |
| `ADMIN_EMAIL` | The developer's login email |
| `ADMIN_PASSWORD` | The developer's password, 8 characters or more |
| `DATABASE_URL` | A Postgres address. Leave it out to use a local SQLite file |

## Run it on your computer

Needs Node 22.13 or newer.

    npm install
    npm run build
    ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=choose-one INSECURE=1 npm start

Then open http://localhost:3000. On Windows PowerShell, set each value with `$env:NAME="value"`.
