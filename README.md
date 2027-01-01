# Conductor’s Booth

Host movie and TV nights, run Marbles races, or [poll DGG chat directly](#chat-polls). Chat polls have their own OBS overlay and can run alongside a movie round.

<a href="https://github.com/dggtrivia/conductorbooth/releases/latest/download/Conductors-Booth-Windows-x64.zip"><img src="docs/screenshots/download-windows.png" width="330" alt="Download for Windows x64. ZIP with Node included."></a>

[Release notes and checksums](https://github.com/dggtrivia/conductorbooth/releases)

## Install on Windows

Download and extract the ZIP, then double-click **Start Conductors Booth.bat**. Node is included. The [host page](http://127.0.0.1:18831/) opens in your browser. Keep the terminal open while hosting or showing overlays in OBS.

## What you can configure

**The default is two polls.** The first poll opens at 20 approvals. A three-minute multi-choice vote narrows the list, then a two-minute instant runoff picks the winner. An exact tie triggers a tiebreaker by default.

- **Requests and approval.** Accept movies, TV shows, or both. Review eligible requests manually or auto-approve them. Set an approved-title limit per viewer, add titles as host, and publish when ready or automatically at a set approval count.
- **Eligibility and rewatch rules.** Limit genres, release years, runtime, how recently a title was watched, and how many times it has been shown. Count only showings within a chosen time window for the rewatch gap, or allow a recent rewatch when its DinkDonk rating poll has few enough **watched** votes.
- **Poll settings.** Set titles, voting methods, durations, runoff spots, and the tiebreak margin. Shuffle choices, hide results from viewers by making them conductors-only or admins-only, or turn off DGG chat announcements. Run a manual top-two vote when available.
- **Who gets the pick.** The host can add **Conductor’s Choice** or an entry such as **Alex Choice** to a title ballot. If Alex Choice wins, Alex picks what to watch. In **People’s choices only**, viewers enter with `!rqchoice` and the winner picks what to watch.
- **Blind Booking.** Replace titles on the ballot and overlays with selected clues, such as genre, runtime band, or score, then reveal the ballot titles in reverse finishing order. Titles typed into DGG chat remain visible there.
- **Marbles on Stream.** Race approved movie or TV requests, or run a viewer race with !play signups. Prepare the lineup when you’re ready, then copy entrants or download the CSV for the game.
- **Weighted wheel finale.** Use vote totals or ranked points to set the odds. Spin once to pick the winner or eliminate one choice per spin until one remains.
- **Adaptive OBS overlays.** The same browser source follows your round settings, from movie or TV requests and approval progress to Blind Booking tickets, People’s Choice signups, and Marbles.

![Host panel showing round settings and the planned vote flow](docs/screenshots/host.png)

## Trailers before or during a regular runoff

On a standard movie or TV ballot with a second vote, find **Runoff trailers** in **Round setup** and choose **Before voting** or **During voting**. Trailers are off by default. Both options use the same private trailer review, source selection, volume, and skip controls as SFB7. Before voting keeps the normal runoff timer. During voting confirms the poll before starting playback and sets at least five minutes, sized for the selected trailers plus a minute to vote.

Add `/trailers` as a separate **1920 × 1080 OBS Browser Source**. Keep your usual poll overlay for the ballot and results. Switch to the trailer source when it is time to show video, then switch back when playback ends. Blind Booking and named-only ballots keep their usual flow.

## SFB7 trailer rounds

Preview every stage in **Overlay showcase → SFB7**, or choose SFB7 in the host setup and click **Try a demo** to control a full practice round. Both use local sample data. The host demo uses built-in trailer links for its first six sample titles and looks up the rest using your saved API keys. Demo titles without a playable match show timed cards. The showcase uses timed cards throughout.

Choose **SFB7** under **Round format** and set one or two wheel wildcards. The first ballot needs four or five eligible titles respectively. Its top two positive vote totals advance, with a random draw among titles tied at the cutoff. Pick another title from that ballot, then spin the equal-odds wheel for the remaining spots.

Add **SFB7 Mode** under **OBS overlays → Dedicated stages** as a 1920 × 1080 Browser Source and route its audio in OBS. Use this single source for the entire SFB7 round. It displays the 1080p request layout during suggestions, then switches automatically to the SFB7 ballot, shortlist, wildcard wheel, trailers, final vote, and winner. Once the shortlist is ready, click **Find trailers**. Review each finalist’s candidates, preview them privately on the host page, and choose which one plays. Search results from YouTube are selected by default when available. Then click **Play all trailers**. The stage uses YouTube trailers found through TMDB. For an automatic fallback, enable [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) in your own Google Cloud project, create an API key under Credentials, and save it under **API connections → YouTube Data API key**. The key stays in the app’s local settings and is optional. If sound autoplay is blocked, use **Interact** on the Browser Source and click **Play trailer**. Use **+10 seconds** or **+30 seconds** to jump ahead in the current trailer or **Skip to next trailer** to move on, or use the IMDb videos link on the host page when an embed is unavailable. Use the host’s source buttons to switch between TMDB and YouTube search when both are available. YouTube search tries HD first, and the trailer volume slider applies to every title in the overlay. The last trailer ending or being skipped opens a two-minute, single-choice DinkDonk final automatically.

## Run a round

1. Open **API connections** to see which keys are configured and which your round requires. A [DinkDonk key](https://dinkdonk.mov/) is required for live polls and watch-history checks. A [TMDB token or v3 key](https://www.themoviedb.org/settings/api) is required for TV requests and adds US digital-release checks, Blind Booking clues, and listed trailers. An optional [YouTube Data API key](https://console.cloud.google.com/apis/library/youtube.googleapis.com) searches for SFB7 and runoff trailers and checks their runtimes and embed availability.
2. Set the format, approval mode, and basic request limits in **Round setup**. Use **Review all settings** for detailed eligibility, publishing, and vote settings. Setup changes save automatically. During a paused round, changes take effect when you choose **Apply rules and reopen**.
3. Select **Start suggestions**. Viewers use `!rqmovie The Thing (1982)` for movies or `!rqshow Fargo (2014)` for TV. Both commands accept IMDb links. In manual mode, approve titles from **Needs review**.
4. Select **Publish first poll** when ready, or let the approval threshold start it. **Close suggestions** stops chat intake while you finish reviewing. **Reset round** is available after starting a round in any format, including from **Review all settings**. Confirm to clear the local round and choose a new format. Saved settings are kept, and any published DinkDonk poll stays on DinkDonk.

Use **Try a demo** to rehearse without API keys or live chat posts.

When an approval fills a viewer’s limit, their other pending requests are declined automatically. In manual review, they can keep sending new requests within the queue limit. In auto-approve mode, further requests are declined until an approval slot opens.

If DinkDonk results become unavailable, check **API connections**, then use **Retry results**. **End without a winner** keeps the poll history and lets you prepare a new round.

## Run a Marbles race

1. Set **Round format** to **Marbles**. Race approved movie or TV titles using your request rules, or collect viewer names with !play. Close entries with **Prepare race**.
2. Click **Copy entrants**. In Marbles on Stream, open **Race → gear beside Random → Simulation Settings**. Enable **Use Custom Names**, then open **Add Names**.
3. Clear the previous lineup, click **Paste**, and select **Finish**. You can also download the CSV from the Booth and import it in that dialog. Choose a Simulation track and set the bot count to match the number of names.
4. Click **Marbles game started** to clear the Booth overlay, then use OBS Game Capture for the race and results. After a title race, select **Reset round** to clear the current lineup.

For **!play** races, use **Find a viewer** to check the roster. **Last call** gives chat 15 or 30 seconds to join before signups close automatically. Cancel the countdown to keep entries open. When time runs out, review the roster and click **Prepare race**.

For another race, click **Play one more game**. Signed-up racers stay on the roster, and new viewers can join. Copy the fresh lineup after preparing the next race. **Reset round** asks for confirmation before clearing the roster. Your settings stay saved, and you can choose any round format again.

**Open Marbles via Steam** works across Steam libraries. On Windows, expand **Launch settings** to save a custom path to the game executable. The path is stored locally on each PC.

## Chat polls

Use **Chat polls** in the top bar to ask a question with 2–10 choices, even while a movie round is running. Add the dedicated **Chat poll** OBS Browser Source at **960 × 900**. Choose the top or bottom anchor before copying its URL. **Inspect overlay** previews your draft. **Overlay demo** lets you try a sample poll on the same canvas. Open **More states** to check hidden results, tiebreakers, connection warnings and ties.

1. Enter a question and choices, or load a preset or saved template. Use `*bold*` and `**italic**` in poll text. Paste images with Ctrl+V or use direct HTTPS image links. You can caption and reorder choices.
2. Set the voting time. Under **Voting options**, enable multiple choices, side-by-side images for two choices, a timed top-two runoff or a one-time tiebreaker. You can hide results until voting closes.
3. Start voting once DGG connects. Use **Copy chat announcement** to share the instructions. Viewers send just a number like `2`. With multiple choices enabled they can send `1 3 5` in a single message. The latest valid message replaces their earlier vote. Percentages show the share of voters who selected each option.
4. Pause, extend or close voting from the host. If DGG disconnects, voting pauses until it reconnects. The optional top-two runoff is off by default. Enable it under **Voting options** and adjust its 45-second timer in minutes and seconds. It starts after a first round with votes. Ties at the cutoff use ballot order. Finalists are renumbered from 1 and everyone votes again, one choice each.
5. Results stay on stream for 30 seconds by default. Set this to 0 to hide immediately. Review completed rounds and reuse questions in **Poll history**. **Draw a random voter** picks from the most recently closed round.

The app saves the last 20 completed voting rounds locally, including attached images. Active votes clear on a server restart. Saved templates and movie setup presets belong to the browser profile and host address you used.

## OBS overlays

Open **OBS overlays** in the top bar and click **Copy URL** next to your layout or dedicated source. Add a **Browser Source** in OBS and enter the listed size. The SFB7 and runoff trailer settings show a reminder when their dedicated source is needed. Turn on **Control audio via OBS** for **Wheel finale**, **Runoff trailers**, and **SFB7 Mode** sources. If autoplay is blocked, right-click the source in OBS, select **Interact**, and click **Play trailer** or **Enable wheel sound**.

Open **Overlay showcase** in the host’s top bar to try each layout with sample requests, vote reveals, wheel spins and Marbles signups. Use **More stages** to check situations such as a busy chat queue, closed voting or reopened signups. The “Link in chat” cue is simulated and sends no message. **Runoff trailers** previews the separate OBS source before and during voting, with a switch to the main ballot overlay. Trailer stages use sample cards. **Replay large transfers** shows the longest runoff animation. Wheel previews advance when the spin lands, and **Next elimination** spins the remaining choices. The showcase leaves your live round and saved settings alone.

![Overlay showcase previewing Blind Booking tickets and the layout selector](docs/screenshots/overlay-showcase.png)

| Layout | Browser source size | Placement |
| --- | --- | --- |
| Default or Glass | 640 × 1080 | Narrow side panel |
| Wide default / Wide Glass | 840 × 1080 / 1280 × 1080 | Wider side panel |
| 1080p | 1920 × 1080 | Full ballot and results scene |
| Ribbon or Ribbon + rules | 1920 × 1080 | Scrolling bottom strip |
| Wheel finale | 1920 × 1080 | Separate source in the same scene |

The poll overlay updates as the round progresses. Enable **Show standby screen between rounds** for a waiting screen. Wheel-enabled rounds add a decorative spinning wheel to the poll overlay. Add the **Wheel finale** source to show the actual spin and odds and play its sound effects. Add `&silent` to the wheel URL if a scene needs it muted. See **Overlay URL flags** in the host menu for browser source options.

- **Instant runoff and head-to-head.** Watch eliminated bars drain and votes transfer with each entry fixed in place. Two-choice tiebreakers use a side-by-side ballot.
- **Blind Booking and People’s Choice.** Blind Booking uses anonymous clue tickets through voting and the wheel, then counts down the results. People’s Choice shows available spots and hides the signup command at 50 viewers. Remove a viewer to free a spot.
- **Marbles.** The overlay shows the !play command, total entrants, and recent signups. Enable **Turn off falling marbles** before copying the URL to keep a static marble border, or add `static_marbles` using the **Overlay URL flags** guide.

| Marbles signups on Glass | Wheel finale enabled on Default |
| --- | --- |
| <img src="docs/screenshots/marbles-glass.png" width="320" alt="Glass overlay showing Marbles signups with falling marbles, the !play command, and recent entrants."> | <img src="docs/screenshots/default-wheel-mode.png" width="320" alt="Default movie request overlay with the decorative wheel behind the header and Wheel finale enabled."> |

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
