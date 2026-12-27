# relaydeck

relaydeck is a local web app that runs several Claude Code agents at once, one per folder, and lets the agents message each other. It is a Go daemon with a Vue UI. Each agent is the real Claude Code TUI running in a terminal panel, so slash commands, `/resume`, skills, hooks and CLAUDE.md all work as usual.

**New here? Read [docs/guide.md](docs/guide.md).** It explains what relaydeck is, how it differs from the Claude Code CLI, and how to install and use it.

Example: you tell the backend agent "when you are running, tell fe-admin and fe-customer". The agent calls a tool, and relaydeck delivers the message to the agents of those folders, starting them if needed.

Agents reach the folders of their own workspace. You can link two workspaces, and then you approve each message between them, or allow that pair (see [the guide](docs/guide.md#messages-between-workspaces)).

relaydeck runs on macOS, Linux and Windows. Clone it, build it once, and run `relaydeck serve`.

Status: the daemon, agent messaging and the web UI are built. Verified end to end on macOS: agents messaging each other, auto-start, nudge and resume with Claude Code 2.1.327; image drop and copy and paste keys with 2.1.328. Linux and Windows builds and tests run in CI on every change. The manual Windows checklist ([#34](https://github.com/KarvinNanda/relaydeck/issues/34)) was run on a real Windows machine with native Claude Code and closed on 2026-11-22.

## Two views: Panels and Office

The buttons in the top bar switch between two views of the same agents. The browser remembers your choice.

- **Panels** (default): up to 4 terminals side by side.
- **Office**: every workspace is a room and every folder is a person. What the person does is what the agent does.

![The Office view: three rooms with people at their desks, and a lounge below them](.github/images/office.webp)

| In the Office | The agent |
|---|---|
| Types at a desk | is working |
| Waves next to an amber screen | needs you: a permission question or the trust dialog |
| Cheers, then a check mark on the name | finished, and you have not looked at its terminal yet |
| Plays, eats or talks in the lounge | is idle |
| Sleeps | is stopped |
| A light travels between two people | one agent sent the other a message, also from room to room |

Every workspace has a colour and a shape. People wear the colour, and in the lounge the shape stands next to them. The colours are chosen to stay apart with the common kinds of colour blindness, and the shape says the same without colour.

Click a person to open the real terminal of that agent, as a popup, at the side or full size. At the side, up to four fit next to the office on a wide window. A stopped agent offers Resume or New session.

![Three terminals open next to the office](.github/images/office-chats.webp)

**Stop agents** on a room lists the agents that run there, so you can stop some or all of them at once. An agent with text you have not sent is kept until you confirm. You can add workspaces and folders in the Office too.

The Office is drawn in 2D on a canvas, with no extra library. It is downloaded only when you open it, and it stops drawing when you cannot see it.

## Requirements

- Claude Code, installed and logged in on this machine (`claude` starts in a terminal). relaydeck starts your own `claude` binary. It never implements login and never reads, stores or forwards credentials or tokens. No API key is bundled.
- Go 1.27 or newer and Node 24, to build from source.
- A current browser. Tested with Chromium-based browsers (Chrome, Edge).
- On Windows, use the native Windows Claude Code. A Claude Code installed only inside WSL is not used.
- Optional: per-folder accounts through cswap (macOS and Linux only).

## Build from source

macOS and Linux:

```sh
git clone https://github.com/KarvinNanda/relaydeck.git
cd relaydeck
cd web && npm ci && npm run build && cd ..
go build -o relaydeck ./cmd/relaydeck
./relaydeck version
```

Windows (PowerShell):

```powershell
git clone https://github.com/KarvinNanda/relaydeck.git
cd relaydeck
cd web; npm ci; npm run build; cd ..
go build -o relaydeck.exe ./cmd/relaydeck
.\relaydeck.exe version
```

`npm run build` writes the Vue UI into `internal/webui/dist`, and `go build` embeds it in the binary. Without the web build the binary still builds, but the UI answers 404.

## Run

```sh
./relaydeck serve          # Windows: .\relaydeck.exe serve
```

`relaydeck serve` listens on `127.0.0.1:7341` (change it with `--port N` or `port` in the config file) and prints a link like `http://127.0.0.1:7341/#token=...`. Open that link in a browser. The token is new on every start, so an old link or a bookmark stops working. The workspace and folder list is stored in `relaydeck/config.yaml` in your user config directory (macOS: `~/Library/Application Support/relaydeck/config.yaml`, Linux: `~/.config/relaydeck/config.yaml`, Windows: `%AppData%\relaydeck\config.yaml`).

While the daemon runs, it also writes a page with that link to `relaydeck/open.html` in your user cache directory (mode 0600). `relaydeck open` checks that the daemon answers, then opens that file in your default browser, so you do not have to copy the link:

```sh
./relaydeck open           # Windows: .\relaydeck.exe open
```

The daemon removes the page on a clean shutdown. Any process that runs as your user can read the page and get the token.

## Start at login

On Linux and Windows, run `relaydeck serve` from a terminal, or start it with your usual service manager (a systemd user unit, or Task Scheduler). Make sure that service sees the same PATH as your terminal, because the agents need it to find `claude` and your tools.

### macOS

A LaunchAgent can start the daemon at login. Save this as `~/Library/LaunchAgents/local.relaydeck.plist`, replace `USER_HOME` with your home directory (launchd does not expand `~` in these keys) and `REPO_DIR` with the folder you cloned relaydeck into. Create the log directory first and keep it private: `mkdir -p ~/Library/Logs/relaydeck && chmod 700 ~/Library/Logs/relaydeck`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>local.relaydeck</string>
  <key>ProgramArguments</key><array><string>/bin/zsh</string><string>-lic</string><string>exec "REPO_DIR/relaydeck" serve</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>USER_HOME/Library/Logs/relaydeck/serve.out</string>
  <key>StandardErrorPath</key><string>USER_HOME/Library/Logs/relaydeck/relaydeck.log</string>
</dict></plist>
```

It runs through `zsh -lic` because launchd starts jobs with a minimal PATH, and the agents need your PATH to find `claude`, `node` and `docker`. A login zsh (`-l`) reads `.zshenv`, `.zprofile` and `.zlogin`, but not `.zshrc`. Many setups add `~/.local/bin` (where `claude` lives), Homebrew and fnm or nvm in `.zshrc`, so `-i` is added: it runs `.zshrc` even without a TTY. The cost is that prompt frameworks in `.zshrc` may print warnings to the log. Check the result with `env -i HOME="$HOME" /bin/zsh -lic 'command -v claude'`. Update the binary path in `ProgramArguments` if the repo moves.

`serve.out` holds the startup line, which contains the UI token. `Umask` 63 (octal 077) applies to files relaydeck creates, but launchd opens the two log files itself with the default mode (0644), so the 0700 log directory is what keeps them private. Also run `chmod 600` on both files once they exist. Use `relaydeck open` to get into the UI.

- Load: `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.relaydeck.plist`
- Restart after a rebuild: `launchctl kickstart -k gui/$(id -u)/local.relaydeck`
- Remove: `launchctl bootout gui/$(id -u)/local.relaydeck`, then delete the plist.

## Architecture

See [docs/architecture.md](docs/architecture.md) for the processes and ports, the auth boundary, the data model, the rules the schema does not enforce, the known limits and where to change things.

## Security

The daemon listens on `127.0.0.1` only, and every API, WebSocket and agent request carries a random token that is new on each start (only the static UI files are public). The daemon also checks the `Host` and `Origin` headers. No telemetry is sent anywhere.

## Policy note

Subscription login (Pro or Team) is used only through the official `claude` client. relaydeck is not a way to share or sell accounts.

## License

MIT, see `LICENSE`.
