# Our Dynamic

**A private app for couples who live a power-exchange dynamic** (D/s, M/s, or whatever you call yours): habits and rituals, points and rewards, rules, check-ins, aftercare and letters, shared between two phones. It runs on **your own computer at home**, so your photos, rules and conversations never sit on a company's servers.

> **For adults (18+) only, in a consensual relationship.** Set it up together and agree on your limits. Either of you can stop everything at any moment with the **Safeword** button.

![Setup, Today for each partner, and Safeword](screenshots/overview.png)

## What it does

- **Make it yours:** your own names and titles, praise words, habits, rituals, rewards and punishments.
- **Build it together:** every section is switched on only when **both** of you vote yes.
- **Points, levels and streaks**, wishlists and a monthly goal.
- **Check-ins and aftercare:** a green/yellow/red check-in and a one-tap aftercare request that alerts your partner.
- **Pause and Safeword:** Pause freezes every timer and penalty. Safeword does the same and alerts your partner; only the person who called it can lift it.
- **Discreet mode:** a boring name and icon, and alerts that just say "You have a new update."
- **Your data, your call:** auto-delete photos, download everything, or delete everything.

Works on **Android** (app with alerts even when closed), **iPhone** (Safari → Add to Home Screen, iOS 16.4+ for alerts) and **Windows**.

## Install

**[Download the latest release](../../releases/latest)** → unzip `our-dynamic-1.1.0.zip` → open **START HERE.html**.

Short version, on any Linux machine:

```
sudo bash install.sh
```

The app answers on port **8787**. Phones need an https address for alerts; the installer sets one up with [Tailscale](https://tailscale.com/) (port **8447**). NAS and Portainer users can paste [`docker-compose.yml`](docker-compose.yml) as a stack. The full guide is in [GUIDE.md](GUIDE.md).

## Privacy

Nothing leaves your server. Passwords are stored hashed, photos stay in `/opt/our-dynamic/data/photos`, and there is no tracking, analytics or account with anyone.

## How this was made

The ideas, design decisions and real-world testing are mine; the code was written with help from **Claude**, an AI assistant made by Anthropic.

## License

[MIT](LICENSE.txt). Includes the web-push library (MPL-2.0); see [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). Support is best effort: please open an [Issue](../../issues) for bugs and ideas.
