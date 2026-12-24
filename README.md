# Veewpot

See your website on every device at once, in sync. Scroll, click or type on one screen and the others follow. Veewpot is a desktop app for Mac and Windows.

![Veewpot showing one site on a phone, tablet and laptop](site/shots/app-light.jpg)

**Website:** [veewpot.vercel.app](https://veewpot.vercel.app) · **Downloads:** [veewpot-releases](https://github.com/zaane-co/veewpot-releases/releases/latest)

## What it does

- **Synced devices:** 12 built-in phones, tablets, laptops and desktops, plus custom sizes. Lock any device to keep it out of the sync.
- **Local projects:** finds running dev servers, or opens a folder with live reload.
- **Layout check:** flags sideways scrolling, cut-off text, small tap targets and more.
- **Alt+click to code:** opens the matching source line in VS Code.
- **Phone preview:** scan a QR code to use your real phone over the same Wi-Fi.
- **Screenshots:** one device, the full page, or a sheet of every device.
- **Page conditions:** light and dark mode, touch, and slower networks.
- **Apps mode (new, lightly tested):** previews iOS simulators (Mac with Xcode) and Android emulators or USB phones (needs `adb`).

## Run it locally

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/zaane-co/veewpot.git
cd veewpot
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Desktop app with live reload |
| `npm run build` | Type-check and build into `dist/` |
| `npm start` | Run the built app |
| `npm run dist` | Build Mac and Windows installers into `release/` |

To open Veewpot from a terminal, run `npm run build` and `npm link` once, then:

```bash
veewpot 3000
veewpot ./my-site --devices iphone,ipad
```

No environment variables or accounts are needed.

## Browser login and your privacy

To test pages behind a login on a Mac, you can sign in with your own browser and bring that login into Veewpot. Because this reads browser cookies, here is exactly what it does:

- It runs only when you choose it, for the site you are previewing.
- macOS asks for your permission before Veewpot can read the browser's cookie key.
- It copies cookies for that one site and its subdomains from Chrome, Brave, Arc or Edge.
- The cookies go into Veewpot's own session on your computer. The temporary copy of the cookie database is deleted afterwards.

The code is in [`electron/browser-login.cjs`](electron/browser-login.cjs). Phone preview shares the logged-in session with your phone over your local network, protected by a random token in the QR code, so only share that code with people you trust.

## Tech stack

Electron, React, TypeScript and Vite.

| Path | What is there |
| --- | --- |
| `src/` | The app window: device grid, toolbar, panels |
| `electron/` | Desktop features: servers, phone preview, capture, simulators |
| `bin/` | The `veewpot` command |
| `site/` | The website |

Some internal names still say `breakpoint` or `bp`, from the project's first name.

## Contributing

Bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE), Copyright (c) 2026 Zaane Technologies.

The license covers the code. It does not grant rights to the Veewpot or Zaane names and logos, or to the third-party logos and brand names that appear in screenshots.
