# Conductor’s Booth

Run a movie or TV night from one local control panel. Take requests from Destiny.gg chat, review them against your rules, publish votes on DinkDonk, and show the whole round in OBS.

<a href="https://github.com/dggtrivia/conductorbooth/releases/latest/download/Conductors-Booth-Windows-x64.zip"><img src="docs/screenshots/download-windows.png" width="330" alt="Download for Windows x64. ZIP with Node included."></a>

Extract the ZIP and double-click **Start Conductors Booth.bat**. [Release notes and checksums](https://github.com/dggtrivia/conductorbooth/releases)

**[Install](#install-on-windows)** · **[Set up a live round](#set-up-a-live-round)** · **[OBS overlays and screenshots](#obs-overlays-and-screenshots)**

## Install on Windows

1. Download the Windows x64 ZIP above and **extract it** into a folder. Node is included.
2. Double-click **Start Conductors Booth.bat**. The host page opens in your browser at [127.0.0.1:18831](http://127.0.0.1:18831/).
3. Leave the terminal open while hosting or using the OBS overlays. Press **Ctrl+C** in the terminal or close it to stop the app.

## Set up a live round

### 1. Connect DinkDonk and TMDB

Open **API connections** in the top bar. Paste your keys and select **Save API keys**. The dialog shows which keys are saved.

| Connection | Where to get it | What it enables |
| --- | --- | --- |
| **DinkDonk API key** | Sign in to [DinkDonk](https://dinkdonk.mov/) and open your account’s API key settings. | Live polls, results, and watch history. Required for live rounds. |
| **TMDB read token or v3 key** | Go to [TMDB account → API](https://www.themoviedb.org/settings/api). | TV requests, automatic US digital-release checks for recent films, and more Blind Booking clues. Basic movie lookup works without it. |

### 2. Choose the round rules

In **Round setup**, pick **Approval mode**, **Accept requests for**, and the limits you want. For a first movie night, choose **Movies only** and **Review eligible requests**. Leave **Auto-publish after** blank if you want to decide when voting starts.

Open **Review all settings** to check how the round will flow, choose your eligibility filters, and confirm the poll durations, who can see results, and whether to post poll links in DGG chat. The standard flow goes from the first poll to an instant-runoff vote, with a tiebreaker if needed.

Setup changes save automatically on this computer, even before you start a round. For example, set **Polls and tiebreaker → Runoff spots** to **4** to keep four spots for future runoffs. Ties at the cutoff still advance together. Clear the field to use the automatic cutoff, or select **Restore default settings** to reset the setup.

![Round settings showing the planned first vote, runoff, optional tiebreaker, and eligibility controls](docs/screenshots/host.png)

### 3. Open requests and start voting

Click **Start suggestions** and share the command for your round in Destiny.gg chat.

| Round setup | Chat command | Example |
| --- | --- | --- |
| Movies | `!rqmovie <title or IMDb link>` | `!rqmovie The Thing (1982)` |
| TV shows | `!rqshow <title or IMDb link>` | `!rqshow Fargo (2014)` |
| People’s choices only | `!rqchoice` | Viewers enter for a chance to pick what you watch. |

Work through **Needs review** from oldest to newest, or let automatic approval handle eligible titles. Use **Add a movie** or **Add a title** to add something yourself. **Close suggestions** stops new chat requests and pauses auto-publish, but you can keep reviewing or publish the ballot manually.

When you’re ready, select **Publish first poll**. If you set an auto-publish threshold, the host and OBS overlays show how close it is. Keep the app running through the vote and the result. Select **Prepare new round** when you want to clear the queue and results while keeping your settings.

## OBS overlays and screenshots

1. On the host page, open **OBS overlays** and click **Copy URL** beside the layout you want.
2. In OBS, under **Sources**, click **＋ → Browser**. Paste the URL and enter the browser source dimensions from the table below.
3. Position the source in your scene. For the ribbons and the wheel, use the full 1920 × 1080 source even when the visible elements only occupy part of it.

| Overlay | Browser source size | Where it fits |
| --- | --- | --- |
| Default / Glass | 640 × 1080 | Narrow panel beside your stream |
| Wide default | 840 × 1080 | Square-cornered panel on the right edge |
| Wide Glass | 1280 × 1080 | Wider translucent panel |
| 1080p | 1920 × 1080 | Full-size ballot, countdown, and results |
| Ribbon / Ribbon + rules | 1920 × 1080 | Scrolling posters along the bottom, with an optional rules box |
| Wheel finale | 1920 × 1080 | Separate source that appears when the wheel is ready |

The overlays switch automatically between requests, paused rule editing, voting, and the winner. Enable **Show standby screen between rounds** in the host’s OBS menu if you want a waiting screen. For a wheel round, add **Wheel finale** to the same scene as your regular poll overlay. The wheel takes over during the finale, then the regular overlay shows the winner.

### Ribbon

Keep most of the screen available for the stream. The ribbon shows posters, request status, and progress toward auto-publish. **Ribbon + rules** adds a separate box for the active eligibility rules. The images are cropped to show the bottom of the scene.

![Movie Ribbon with request statuses and an auto-publish progress bar](docs/screenshots/ribbon.png)

![Ribbon with the active round rules above the scrolling movie strip](docs/screenshots/ribbon-rules.png)

### Glass

Use Glass when you want the request command, rules, and queues in one narrow translucent panel.

<img src="docs/screenshots/glass.png" width="440" alt="Glass request overlay showing the chat command, eligibility rules, approval progress, and poster queues.">

### 1080p

Give voting its own scene. The overlay shows the current ballot and timer alongside the previous tally during the runoff. The winner gets a dedicated view when voting ends.

![1080p runoff overlay with four finalists, a countdown, and the first vote tally](docs/screenshots/obs-voting.png)

![1080p winner overlay with the winning title and final vote totals](docs/screenshots/obs-winner.png)

### Weighted wheel

Use the dedicated wheel source for the spin and its vote-weighted odds.

![Weighted wheel finale with four titles and their chances of winning](docs/screenshots/wheel.png)

## What you can configure

- **Eligibility and review.** Filter by release year, genre, runtime, rewatch gap, or past showings. Set an approved-title limit per viewer. Rejected requests don’t use that allowance. Host additions can follow the same checks or explicitly override them.
- **Voting.** The default flow is a three-minute multi-choice vote followed by a two-minute instant runoff. Run an automatic tiebreaker for exact ties, set a margin in percentage points for close finishes, or choose a top-two **1v1** when available. Configure titles, durations, voting types, visibility, and DGG chat posting.
- **Blind Booking.** The host sees the titles while the overlay and ballots use anonymous clues. Pick any combination of genre, runtime band, TMDB score, original language, US age rating, keywords, and decade. The winner is revealed at the end. Titles typed in DGG chat remain visible in chat.
- **Conductor’s Choice and named choices.** Add choices that let the conductor or a named viewer pick what to watch. In People’s Choices mode, the entire ballot is made of viewer picks.
- **Weighted wheel finale.** Let votes or ranked points set the odds, then spin for an immediate winner or eliminate one choice per spin until one remains. Configure which vote feeds the wheel and how many finalists reach it.

## Update, troubleshoot, or build

- **Update.** Close the old app, extract the new ZIP, and launch it from the new folder. Your local profile is reused. Keep the same port if you configured a custom one so your OBS URLs continue to work.
- **Local storage.** Keys and settings are saved under `%LOCALAPPDATA%\ConductorsBooth` on Windows. On other platforms they’re under `$XDG_DATA_HOME/conductors-booth`, defaulting to `~/.local/share/conductors-booth`. See [the blank environment template](.env.example) for command-line configuration.
- **Missing-key warning.** Use **API connections** to add or replace your DinkDonk key. Add a TMDB key before hosting a TV round.
- **Blank OBS source.** Check that the app is running and the source URL matches the **OBS overlays** menu. Enable standby to see it before a round is open.
- **Interrupted publication.** The app keeps round state on disk. If DinkDonk already has the poll, enter the existing poll ID in the recovery panel. Retry directly only when the app offers that action.
- **Optional rehearsal.** Use **Try a demo**, add sample requests, then run a local poll without publishing to DinkDonk or posting in chat.
- **Run from source.** Install [Node.js 24 or newer](https://nodejs.org/), run `npm start`, and open [127.0.0.1:18831](http://127.0.0.1:18831/). There are no npm dependencies to install.
- **Build a release.** Run `npm test`, then `./scripts/build-windows-release.ps1` on Windows. For GitHub, bump `package.json`, push the commit, then push the matching version tag. The [release workflow](.github/workflows/release.yml) tests the tagged commit and drafts a release with the Windows ZIP and its SHA-256 checksum.

Conductor’s Booth is a community project. It integrates with Destiny.gg and DinkDonk. Movie and TV artwork in the screenshots comes from [The Movie Database](https://www.themoviedb.org/).

This product uses the TMDB API but is not endorsed or certified by TMDB.
