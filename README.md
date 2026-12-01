# Conductor’s Booth

Host movie and TV nights with Destiny.gg chat requests, DinkDonk voting, and OBS overlays.

<a href="https://github.com/dggtrivia/conductorbooth/releases/latest/download/Conductors-Booth-Windows-x64.zip"><img src="docs/screenshots/download-windows.png" width="330" alt="Download for Windows x64. ZIP with Node included."></a>

[Release notes and checksums](https://github.com/dggtrivia/conductorbooth/releases)

## Install on Windows

Download and extract the ZIP, then double-click **Start Conductors Booth.bat**. Node is included. The [host page](http://127.0.0.1:18831/) opens in your browser. Keep the terminal open while hosting or showing overlays in OBS.

## What you can configure

**The default is two polls.** A three-minute multi-choice vote narrows the list, then a two-minute instant runoff picks the winner. An exact tie triggers a tiebreaker by default.

- **Requests and approval.** Accept movies, TV shows, or both. Review eligible requests manually or auto-approve them. Set an approved-title limit per viewer, add titles as host, and publish when ready or automatically at a set approval count.
- **Eligibility and rewatch rules.** Limit genres, release years, runtime, how recently a title was watched, and how many times it has been shown. Count only showings within a chosen time window for the rewatch gap, or allow a recent rewatch when its DinkDonk rating poll has few enough **watched** votes.
- **Poll settings.** Set titles, voting methods, durations, runoff spots, and the tiebreak margin. Shuffle choices, hide results from viewers by making them conductors-only or admins-only, or turn off DGG chat announcements. Run a manual top-two vote when available.
- **Who gets the pick.** Add **Conductor’s Choice** or a named chatter’s choice to a title ballot. In **People’s choices only**, viewers enter with `!rqchoice` and the winner picks what to watch.
- **Blind Booking.** Replace titles on the ballot and overlays with selected clues, such as genre, runtime band, or score, then reveal the winner. Titles typed into DGG chat remain visible there.
- **Weighted wheel finale.** Use vote totals or ranked points to set the odds. Spin once to pick the winner or eliminate one choice per spin until one remains.

![Host panel showing round settings and the planned vote flow](docs/screenshots/host.png)

## Run a round

1. Open **API connections** and save your DinkDonk key from your [DinkDonk account](https://dinkdonk.mov/). Add a [TMDB token or v3 key](https://www.themoviedb.org/settings/api) for TV requests, recent US digital-release checks, and more Blind Booking clues.
2. Set approval mode, eligibility, and publishing options in **Round setup → Review all settings**. Changes save automatically. Use **Restore default settings** to reset them.
3. Select **Start suggestions**. Viewers use `!rqmovie The Thing (1982)` for movies or `!rqshow Fargo (2014)` for TV. Both commands accept IMDb links. In manual mode, approve titles from **Needs review**.
4. Select **Publish first poll** when ready, or let the approval threshold start it. **Close suggestions** stops chat intake while you finish reviewing. After voting, **Prepare new round** clears the queue and results and keeps your settings.

Use **Try a demo** to rehearse without API keys or live chat posts.

## OBS overlays

In the host’s **OBS overlays** menu, copy a URL. In OBS, add a **Browser Source**, paste the URL, and enter the size shown in the menu.

| Layout | Browser source size | Placement |
| --- | --- | --- |
| Default or Glass | 640 × 1080 | Narrow side panel |
| Wide default / Wide Glass | 840 × 1080 / 1280 × 1080 | Wider side panel |
| 1080p | 1920 × 1080 | Full ballot and results scene |
| Ribbon or Ribbon + rules | 1920 × 1080 | Scrolling bottom strip |
| Wheel finale | 1920 × 1080 | Separate source in the same scene |

The poll overlay updates as the round progresses. Enable **Show standby screen between rounds** for a waiting screen. For a wheel round, add the **Wheel finale** source alongside your poll overlay.

### Default overlay through a round

| Taking requests | Runoff | Winner |
| --- | --- | --- |
| <img src="docs/screenshots/default-requests.png" width="250" alt="Default overlay taking requests with rules and approval progress"> | <img src="docs/screenshots/default-runoff.png" width="250" alt="Default overlay showing the runoff ballot, countdown, and previous tally"> | <img src="docs/screenshots/default-winner.png" width="250" alt="Default overlay showing the winner and final tally"> |

### Weighted wheel

![Weighted wheel overlay showing four finalists and their odds](docs/screenshots/wheel.png)

## Update or run from source

- **Update on Windows.** Close the app, extract the newer ZIP, and start it from the new folder. Your keys and settings stay in your local profile. Keep the same port if you customized it so that OBS keeps using the same URLs.
- **Run from source.** Install [Node.js 24 or newer](https://nodejs.org/), run `npm start`, and open [the host page](http://127.0.0.1:18831/). No `npm install` is needed. See [the environment template](.env.example) for optional configuration.
- **Build a release.** Run `npm test`, then `./scripts/build-windows-release.ps1` on Windows. Push a tag matching `package.json` to have the [release workflow](.github/workflows/release.yml) build a draft.

Movie and TV artwork comes from [TMDB](https://www.themoviedb.org/). This product uses the TMDB API but is not endorsed or certified by TMDB.
