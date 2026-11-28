# Our Dynamic — Setup Guide

**A private app for couples who live a power-exchange dynamic** (D/s, M/s, DD/lg, or anything you call yours). Habits and rituals, points and rewards, rules, check-ins, aftercare, letters and much more, shared between two phones. It runs on **your own computer at home**, so your photos, rules and conversations never sit on a company's servers.

> **For adults (18+) only, in a consensual relationship.** Set it up together, agree on your limits (there's a Limits list built in), and remember that either of you can stop everything at any moment with the **🛑 Safeword** button.

---

## Contents

1. [What it does](#1-what-it-does)
2. [What you need](#2-what-you-need)
3. [Install it](#3-install-it)
4. [Reach it from anywhere (Tailscale)](#4-reach-it-from-anywhere-tailscale)
5. [Set it up together](#5-set-it-up-together)
6. [Phones and computers](#6-phones-and-computers)
7. [Safety, privacy and your data](#7-safety-privacy-and-your-data)
8. [Updating and backups](#8-updating-and-backups)
9. [Troubleshooting](#9-troubleshooting)

---

## 1. What it does

- **Make it yours.** Your own names and titles (Sir, Mistress, Daddy, Captain, pet, brat… or first names), your own praise button ("Good girl", "Good boy", "Good job"), and your own list of habits, rituals, rewards and punishments.
- **Build it together.** Every section (rituals, timed challenges, mystery box, punishments, permission requests, kink match, contract, scene log and 30 more) is switched on only when **both of you say yes** in **Build our app**. Either of you can say no.
- **Points, rewards and levels**, streaks, earn-backs, wishlists and a monthly goal.
- **Check-ins and aftercare**: a green/yellow/red light for how the following partner feels today, and a one-tap aftercare request that alerts the other right away.
- **Pause and Safeword**: *Pause* freezes every timer and penalty. *Safeword* does the same, alerts your partner to stop and check in, and only the person who called it can lift it.
- **Discreet mode**: the app's name and icon can change to something boring (like "Daily Habits"), and alerts just say "You have a new update."
- **Alerts** on both phones when the other does something.

<div class="shots">
<a href="screenshots/our-dynamic-1-setup.png"><img src="screenshots/our-dynamic-1-setup.png" alt=""><span>Setting it up together</span></a>
<a href="screenshots/our-dynamic-2-today-leading-partner.png"><img src="screenshots/our-dynamic-2-today-leading-partner.png" alt=""><span>Today (leading partner)</span></a>
<a href="screenshots/our-dynamic-4-today-following-partner.png"><img src="screenshots/our-dynamic-4-today-following-partner.png" alt=""><span>Today (following partner)</span></a>
<a href="screenshots/our-dynamic-6-safeword-active.png"><img src="screenshots/our-dynamic-6-safeword-active.png" alt=""><span>Safeword</span></a>
</div>


---

## 2. What you need

- **A computer that stays on** (an old PC or laptop, a mini PC, a Raspberry Pi 4/5, a NAS with Docker, or a Proxmox VM) running Linux, with about 1 GB of free memory.
- A free **Tailscale** account, so your phones can reach it securely from anywhere (section 4).
- Two phones (Android, iPhone, or one of each).

> **Already running Root Cellar?** Our Dynamic installs alongside it on the same server.

### What's in the download

| Folder / file | What it is |
|---|---|
| `START HERE.html` | This guide |
| `install.sh` | The one-command installer for Linux servers |
| `docker-compose.yml` | The same setup for Portainer / NAS users |
| `server/` | The app itself |
| `apps-for-phones-and-pcs/` | The Android app (`our-dynamic.apk`) and the Windows installer |
| `screenshots/` | Pictures of the app |

---

## 3. Install it

> **New to running a home server?** The **Root Cellar** guide walks through installing Ubuntu Server and connecting with SSH step by step. The short version: install [Ubuntu Server](https://ubuntu.com/download/server) with **OpenSSH** turned on, find its address with `hostname -I`, and connect from your PC with `ssh yourusername@SERVER-ADDRESS`.

### 3a. Copy the folder to your server

On your PC, **right-click the download → Extract All**. Then, in **PowerShell** (Windows) or **Terminal** (Mac), from the folder that contains `our-dynamic`:

```
scp -r our-dynamic yourusername@192.168.1.50:~
```

(Or drag the folder over with the free **[WinSCP](https://winscp.net/)** app.)

### 3b. Run the installer

In your SSH window on the server:

```
cd ~/our-dynamic && sudo bash install.sh
```

It installs Docker if needed (it asks first), asks your **time zone** (used for reminders and the midnight reset), starts the app and prints its address, like `http://192.168.1.50:8787`.

### Or: Portainer (NAS users)

1. Copy the `server` folder to your NAS, into a folder like `/volume1/docker/our-dynamic/server`.
2. Portainer → **Stacks → + Add stack** → name it `our-dynamic` → **Web editor** → paste all of `docker-compose.yml`.
3. **Environment variables:** `OD_DIR` = the folder that **contains** `server` (e.g. `/volume1/docker/our-dynamic`), and `TZ` = your time zone (e.g. `America/Chicago`).
4. **Deploy the stack**, then open `http://YOUR-NAS-ADDRESS:8787`.

---

## 4. Reach it from anywhere (Tailscale)

Your phones need a secure **https://** address for alerts and for installing on iPhone. Tailscale gives you one without opening anything to the internet.

1. Make a free account at [tailscale.com](https://tailscale.com/). In the admin console → **DNS**: **MagicDNS on**, and **Enable HTTPS**.
2. On the server:

```
curl -fsSL https://tailscale.com/install.sh | sh
```

```
sudo tailscale up
```

Open the link it prints and approve the server. Then run the installer again so it turns on the https address:

```
cd ~/our-dynamic && sudo bash install.sh
```

3. Say **yes** to HTTPS. It prints your address, like `https://myserver.tail1234.ts.net:8447`. **This is the address you both use.**
4. Install the **Tailscale** app on both phones and sign in. If your partner doesn't share your Tailscale login, invite them (**admin console → Users → Invite**).

> **NAS users:** after installing Tailscale on the NAS, run `tailscale serve --bg --https=8447 http://127.0.0.1:8787` from its terminal.

---

## 5. Set it up together

Sit down together and open the https address on one phone. The setup takes about two minutes:

1. **Confirm** you're both 18 or older and setting it up together.
2. **Who's who:** each person's name and title, and which one of you is holding the phone.
3. **Passwords:** one for each of you. (Each of you can change yours later in **☰ → Change my password**.)
4. **What should the app do?** Pick a starting point. You can change everything later:
   - **Gentle start** — habits, rewards, check-ins, aftercare, letters, rules and notes.
   - **Classic** — the full daily dynamic. Photo bonus games stay off until you both turn them on.
   - **Everything** — every section on.
   - **Just the basics** — habits, points and rewards.
5. **Create our app.** Then, on the other phone, open the same address, tap your name and sign in.

**Next:**
- Open **☰ → Build our app** together and vote on the sections you want.
- Fill in the **Limits** list (☰ → Notes lists) before anything else.
- Edit or delete the example habits and rewards, and add your own (or use **Task ideas**).
- Each habit has a **When is it due?** choice: on set days, only when the leading partner assigns it (from the habit's card, for today or tomorrow), or on a repeating schedule you set up yourselves (first day, how often it repeats, how many days it lasts). Untick **Counts toward the daily streak** for habits that shouldn't break a streak.
- A **restriction** can end by a time limit, by conditions that all have to be done (with a photo as proof if you like), by the leading partner's OK, or any mix. You can also set a **done by** time with a backup punishment that starts if the conditions are late, either by itself or after the leading partner decides. The restriction stays on until its conditions are met.
- Turn on alerts on each phone (the yellow **Alerts are off** card → **Turn on**).

---

## 6. Phones and computers

### Android (recommended)

1. Copy `our-dynamic.apk` from `apps-for-phones-and-pcs` to the phone and tap it.
2. Allow installs from that app when asked (**Settings → Allow from this source**), then **Install**.
3. Open it, type your **https** address, and sign in.
4. Tap **Alerts are off → Turn on**. The app keeps its own connection for alerts, so they arrive even when the app is closed. Android shows a small "Connected for alerts" notification; long-press it to hide that category if you like.

### iPhone

1. Open **Safari** at your **https** address.
2. **Share → Add to Home Screen → Add**.
3. Open it **from the Home Screen icon**, sign in, and tap **Alerts are off → Turn on**. (iPhone alerts need iOS 16.4 or newer and only work from the Home Screen version.)

> **Discreet mode** (☰ → Settings) changes the name and icon. On Android it changes right away; on iPhone, delete the Home Screen icon and add it again.

### Windows

Run `Our Dynamic Setup 1.1.0.exe`. If Windows says it protected your PC, click **More info → Run anyway**. The first time it opens, type your server address.

---

## 7. Safety, privacy and your data

- **🛑 Safeword** is on the Today screen for both of you. It freezes every timer, task, punishment and penalty, and alerts your partner. Only the person who called it can lift it.
- **⏸ Pause** does the same freeze without the safeword alert, for busy days, travel or illness.
- **Privacy & data** (☰ → Settings → Privacy & data):
  - **Delete photos automatically** after 1 day, 7 days, 30 days, 90 days or a year.
  - **Download all our data** as a file.
  - **Delete everything**: erases every habit, point, note, message and photo for both of you and starts over at setup.
- **PIN lock** for each phone, and **sign out** of a phone at any time.
- Nothing leaves your server. Photos are stored only in `/opt/our-dynamic/data/photos`. Passwords are stored scrambled (hashed), never as plain text.

---

## 8. Updating and backups

- **Update:** copy the new `our-dynamic` folder to the server and run `cd ~/our-dynamic && sudo bash install.sh` again. Your data is kept.
- **Back up:** everything is in **`/opt/our-dynamic/data`** (the app also keeps 14 nightly copies of its data there). To make a single backup file:

```
sudo tar czf ~/our-dynamic-backup-$(date +%F).tar.gz -C /opt/our-dynamic data
```

- **Stop / start:** `cd /opt/our-dynamic && sudo docker compose stop` / `sudo docker compose up -d`
- **Remove completely** (⚠ deletes everything unless backed up):

```
cd /opt/our-dynamic && sudo docker compose down && sudo rm -rf /opt/our-dynamic
```

---

## 9. Troubleshooting

**Alerts don't arrive.** Use the **https** address, keep Tailscale on, and turn alerts on separately on each phone. On iPhone, open the app from the Home Screen icon (not Safari). On Android, let the app ignore battery optimization when it asks.

**"Can't connect."** Is Tailscale on? Is the server on? On the server, `sudo docker ps` should show `our-dynamic`, and `sudo docker logs --tail 50 our-dynamic` shows what it's doing.

**We forgot a password.** On the server, delete just the sign-in file and restart. Everything else (habits, points, notes, photos) stays:

```
cd /opt/our-dynamic && sudo docker compose stop && sudo rm data/auth.json && sudo docker compose up -d
```

Open the app and it asks you both for new passwords. Then sign in on each phone again.

**The Android app needs a new server address.** Tap **Change server address** on the "Can't connect" screen.

---

*Our Dynamic is free and open source (MIT license). It includes the web-push library (MPL-2.0); see `THIRD-PARTY-NOTICES.txt`.*

*How this was made: the ideas, design decisions and real-world testing are by Our Dynamic's creator; the code was written with help from **Claude**, an AI assistant made by Anthropic.*
