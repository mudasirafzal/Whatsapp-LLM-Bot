# AwayLine

**WhatsApp while you're away.**

AwayLine connects to your personal WhatsApp via QR code, lets you enable auto-reply per chat from a web dashboard, and uses OpenAI to send context-aware replies on your behalf.

## Requirements

- Node.js 20+
- Chrome/Chromium (used by whatsapp-web.js via Puppeteer)
- OpenAI API key

## Setup (developers)

```bash
cd whatsapp-auto-reply
cp .env.example .env
# Edit .env and add your OPENAI_API_KEY

npm install
npm start          # server only — open http://localhost:3001 in your browser
npm run desktop    # same backend in an app window
```

`npm start` uses Electron’s embedded Node (so native modules match `npm run desktop`). Open http://localhost:3001 in your browser.

## Mac desktop app

Install dependencies once, then run or build the desktop app:

```bash
npm install
npm run desktop        # run AwayLine in an app window (no browser tab needed)
npm run build:mac      # create dist/AwayLine-x.x.x.dmg for distribution
```

**First launch (installed app):**

1. Open **AwayLine** from Applications (or run `npm run desktop` during development).
2. On first run, a `.env` file is created in your app data folder with `OPENAI_API_KEY=` empty.
3. Add your OpenAI API key:
   - **Installed app:** `~/Library/Application Support/AwayLine/.env`
   - **Dev desktop mode:** `./whatsapp-auto-reply/.env` (project folder)
4. Restart AwayLine, scan WhatsApp QR, and use the app window like the web dashboard.

WhatsApp session, database, and media are stored under the same app data folder when packaged.

### “AwayLine.app is damaged” (macOS)

This usually means **Gatekeeper blocked an unsigned app** — the DMG is not actually corrupt.

**Option A — remove quarantine (most common fix):**

```bash
xattr -cr /Applications/AwayLine.app
```

Then open AwayLine again from Applications.

**Option B — first open via right-click:**

Right-click **AwayLine** in Applications → **Open** → confirm **Open** (only needed once).

**Rebuild after config fix:**

```bash
npm run build:mac
```

Recent builds use ad-hoc signing for local installs. For public distribution you still need an [Apple Developer ID](https://developer.apple.com) plus notarization.

1. Scan the QR code with WhatsApp on your phone (Settings → Linked Devices → Link a Device)
2. Fill in your profile on the dashboard
3. Enable auto-reply only on the chats you want

## How it works

- **Default:** auto-reply is OFF for all chats
- **Groups:** supported — enable auto-reply per group; AI tracks who said what via member names
- **Safety:** never replies to your own messages; logs all auto-replies for review
- **First reply:** introduces your assistant friend (e.g. "Mudasir is away, I'm Sam...") with a warm greeting
- **Memory:** stores full conversation history per chat in SQLite and uses it for context-aware replies
- **Backfill:** imports recent WhatsApp messages when auto-reply first handles a chat
- **Global pause:** instantly pause all auto-replies from the dashboard
- **Quiet hours:** block auto-replies during set hours (e.g. 10pm–8am)
- **Per-chat notes:** add context per contact so the AI replies more accurately
- **Typing indicator:** shows "typing..." before sending auto-replies
- **Live toasts:** dashboard notifications when auto-replies are sent
- **Stats bar:** active chats, replies today, total replies at a glance
- **Images:** understands photos/stickers via AI vision; DALL-E image replies are opt-in per chat (off by default)
- **Emojis:** matches emoji tone naturally in replies

## Important notes

This uses an unofficial WhatsApp Web library. It is for personal use only and may violate WhatsApp Terms of Service. Use at your own risk.

If your session expires, restart the app and scan the QR code again. Session data is stored in `.wwebjs_auth/`.

## Configuration (.env)

| Variable | Default | Description |
|----------|---------|-------------|
| `OPENAI_API_KEY` | — | Required |
| `OPENAI_MODEL` | `gpt-4o-mini` | OpenAI model |
| `PORT` | `3001` | Dashboard port |
| `REPLY_DELAY_MS` | `3000` | Delay before sending reply |
| `MAX_HISTORY_MESSAGES` | `50` | Stored messages sent to LLM per reply |
| `BACKFILL_MESSAGES` | `40` | WhatsApp messages imported on first auto-reply |
