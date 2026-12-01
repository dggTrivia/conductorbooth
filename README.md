# Conductor’s Booth

Run a movie or TV night from one local control panel. Take requests from Destiny.gg chat, review them against your rules, publish votes on DinkDonk, and show the whole round in OBS.

**[Download for Windows x64](https://github.com/dggtrivia/conductorbooth/releases/latest/download/Conductors-Booth-Windows-x64.zip)** · [Releases and checksums](https://github.com/dggtrivia/conductorbooth/releases)

![Conductor’s Booth host page with the round flow, request queue, and auto-publish progress](docs/screenshots/host.png)

## Install and try it

1. Download the Windows ZIP and **extract it** into a folder. Node is included.
2. Double-click **Start Conductors Booth.bat** in the extracted folder. The host page opens in your browser at [127.0.0.1:18831](http://127.0.0.1:18831/). Leave the terminal open while hosting.
3. Select **Try a demo**, then **Add sample requests**. Approve at least two titles if manual review is on, then select **Run demo poll**. The demo stays local, with no DinkDonk publication or chat posts.

To stop the app, press **Ctrl+C** in the terminal or close the terminal window. If you prefer to run the source, install [Node.js 24 or newer](https://nodejs.org/), run `npm start` in the project folder, and open the same local address. There are no npm dependencies to install.

## Add your own API keys

Open **API connections** in the top bar. Paste your credentials and select **Save API keys**. The dialog shows which keys are saved. You can replace a key by pasting a new one into its field.

| Connection | Where to get it | What it enables |
| --- | --- | --- |
| **DinkDonk API key** | Sign in to [DinkDonk](https://dinkdonk.mov/) and open your account’s API key settings. | Live polls, results, and watch history. Required for live rounds. |
| **TMDB read token or v3 key** | Go to [TMDB account → API](https://www.themoviedb.org/settings/api). | TV requests, automatic US digital-release checks for recent films, and more Blind Booking clues. Basic movie lookup works without it. |

Keys and saved rounds stay on your computer. On Windows they live under `%LOCALAPPDATA%\ConductorsBooth`. On other platforms the default is `~/.local/share/conductors-booth`, or `$XDG_DATA_HOME/conductors-booth` if configured. For command-line setup, see [the blank environment template](.env.example).

## Host a live round

1. In **Round setup**, choose what to accept, how to approve it, and whether to auto-publish at a set number of approvals. **Review all settings** shows the full round flow, eligibility filters, poll types and durations, and publishing settings.
2. Click **Start suggestions** and share the relevant chat command. Review requests from oldest to newest in **Needs review**, or use automatic approval. The host can also add titles directly.
3. Select **Publish first poll** when ready. With auto-publish enabled, the host and OBS show how close you are to the threshold. Review **Results visibility** and **Post poll links in DGG chat** before you start a live round.
4. Keep the app running as it checks results and opens the next poll. The host sees the current ballot, countdown, and completed tallies. **Prepare new round** clears the queue and results while keeping your settings.

| Round setup | Chat command | Example |
| --- | --- | --- |
| Movies | `!rqmovie <title or IMDb link>` | `!rqmovie The Thing (1982)` |
| TV shows | `!rqshow <title or IMDb link>` | `!rqshow Fargo (2014)` |
| People’s choices only | `!rqchoice` | Viewers enter for a chance to pick what you watch. |

**Close suggestions** stops chat intake and pauses auto-publish. You can keep reviewing, publish manually, or reopen suggestions. **Pause and edit rules** lets you recheck the queue and reopen with new settings. Reopening can publish immediately if the new threshold is met.

## What you can configure

- **Eligibility and review.** Filter by release year, genre, runtime, rewatch gap, or past showings. Set an approved-title limit per viewer. Rejected requests don’t use that allowance. Host additions can follow the same checks or explicitly override them.
- **Voting.** The default flow is a three-minute multi-choice vote followed by a two-minute instant runoff. Run an automatic tiebreaker for exact ties, set a margin in percentage points for close finishes, or choose a top-two **1v1** when available. Configure titles, durations, voting types, visibility, and DGG chat posting.
- **Blind Booking.** The host sees the titles while the overlay and ballots use anonymous clues. Pick any combination of genre, runtime band, TMDB score, original language, US age rating, keywords, and decade. The winner is revealed at the end. Titles typed in DGG chat remain visible in chat.
- **Conductor’s Choice and named choices.** Add choices that let the conductor or a named viewer pick what to watch. In People’s Choices mode, the entire ballot is made of viewer picks.
- **Weighted wheel finale.** Let votes or ranked points set the odds, then spin for an immediate winner or eliminate one choice per spin until one remains. Configure which vote feeds the wheel and how many finalists reach it.

## Set up OBS

On the host page, open **OBS overlays** and copy a URL. In OBS, add a **Browser Source** and set its width and height to the values in the menu. Keep the local app running while using it.

| Overlay | Browser source size | Use |
| --- | --- | --- |
| Default / Glass | 640 × 1080 | Narrow request and poll panel |
| Wide default | 840 × 1080 | Square-cornered panel on the right of the scene |
| Wide Glass | 1280 × 1080 | Wider translucent panel |
| 1080p | 1920 × 1080 | Full-size ballot and results |
| Ribbon / Ribbon + rules | 1920 × 1080 | Scrolling strip along the bottom of the scene |
| Wheel finale | 1920 × 1080 | Separate transparent source that appears for the wheel |

Enable **Show standby screen between rounds** if you want the source visible while setting up. In a live round, the overlays switch between requests, the rule-edit pause screen, voting, and the winner. Use a separate wheel source in the same scene as your usual overlay if you enable the wheel finale.

![1080p OBS voting overlay showing a demo runoff ballot and the first-round tally](docs/screenshots/obs-voting.png)

![Weighted wheel finale using demo votes and four sample titles](docs/screenshots/wheel.png)

## Update, troubleshoot, or build

- **Update.** Close the old app, extract the new ZIP, and launch it from the new folder. Your local profile is reused. Keep the same port if you configured a custom one so your OBS URLs continue to work.
- **Missing-key warning.** Use **API connections** to add or replace your DinkDonk key. Add a TMDB key before hosting a TV round. You can always test the workflow in demo mode.
- **Blank OBS source.** Check that the app is running and the source URL matches the **OBS overlays** menu. Enable standby to see it before a round is open.
- **Interrupted publication.** The app keeps round state on disk. If DinkDonk already has the poll, enter the existing poll ID in the recovery panel. Retry directly only when the app offers that action.
- **Build a release.** Run `npm test`, then `./scripts/build-windows-release.ps1` on Windows. For GitHub, bump `package.json`, push the commit, then push the matching version tag. The [release workflow](.github/workflows/release.yml) tests the tagged commit and drafts a release with the Windows ZIP and its SHA-256 checksum.

Conductor’s Booth is a community project. It integrates with Destiny.gg and DinkDonk. Movie and TV artwork in the screenshots comes from [The Movie Database](https://www.themoviedb.org/).

This product uses the TMDB API but is not endorsed or certified by TMDB.
