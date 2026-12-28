# Alpha Mail Courier employee portal

Runs on Cloudflare (Workers + D1 database). Log in is through Discord.

## 1. Install the tools
Install Node.js (LTS) from https://nodejs.org, unzip this folder, open a terminal inside it, then:

    npm install
    npx wrangler login

## 2. Create the database

    npx wrangler d1 create alpha-mail

Copy the `database_id` it prints into `wrangler.toml`. If it offers to add the config for you, say no.
Then create the tables:

    npx wrangler d1 execute alpha-mail --remote --file=schema.sql

Optional: load the van plates from your old sheet (no people or earnings are imported):

    npx wrangler d1 execute alpha-mail --remote --file=seed-fleet.sql

## 3. Create the Discord app
1. Go to https://discord.com/developers/applications and choose New Application.
2. On the OAuth2 page, copy the Client ID and the Client Secret. No bot is needed.
3. In Discord, turn on Settings > Advanced > Developer Mode.
4. Right-click your server and Copy Server ID.
5. In Server Settings > Roles, right-click the employee role and the manager role and Copy Role ID.

Put the Client ID, server ID and role IDs into `wrangler.toml`. Do not put the secret in that file.

## 4. Publish

    npx wrangler deploy
    npx wrangler secret put DISCORD_CLIENT_SECRET

Paste the secret when asked. The deploy prints your address, such as
`https://alpha-mail.yourname.workers.dev`.

Back on the Discord app's OAuth2 page, add this Redirect and save:

    https://alpha-mail.yourname.workers.dev/auth/callback

Open your address and log in. After editing any file, run `npx wrangler deploy` again.

## How it works
- Anyone with the employee or manager role can log in. Their profile is created on first login.
- Weekly payments start from the week of a person's first login. Weeks run Monday to Sunday.
- Employees press "I have paid"; a manager checks the in-city bank and presses Mark paid, or Reject.
- Changing the weekly amount does not change past unpaid weeks.
- Employees can see everyone's shifts, earnings and the fleet. They can only change their own shifts
  and take or return vans. Managers can change anything.
- Role changes in Discord apply at the next login (at most 12 hours). To remove someone at once,
  untick Active on the Team page.
