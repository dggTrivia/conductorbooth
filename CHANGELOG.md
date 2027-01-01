# Conductor’s Booth v0.3.0

## Highlights

- **Chat polls** run alongside movie rounds with their own OBS overlay. Create 2–10 choices, paste images, and let viewers vote by sending numbers in DGG chat. Choose hidden results, multiple selections, a timed top-two runoff or a tiebreaker.
- **Marbles signups** now have a searchable roster and an optional 15- or 30-second last call. Glass and the other overlays animate arrivals, group repeat signups and clearly mark when entries close.
- **People’s Choice** shows remaining spots, hides the signup command at 50 viewers and rotates crowded ballots through readable pages.
- **Overlay showcase** remembers your layout. Try a signup rush, last call, full ballot or title race without posting to chat.

## Fixes

- Editing rules keeps requests rejected for a viewer limit out of review while the viewer remains at the limit.
- Chat runoffs reject delayed votes from the previous ballot. Request overlays hide raw submitted links.
- Marbles previews keep title and viewer rosters separate. Removing an entrant clears their repeat-signup confirmation.

## Windows update

Close the old instance, extract **Conductors-Booth-Windows-x64.zip**, and run **Start Conductors Booth.bat**. Node is included. Saved keys and settings stay in your local profile.

# Conductor’s Booth v0.2.1

## Changes

- **Marbles rematches.** Play one more game keeps the existing roster and reopens !play for new racers. The overlay briefly confirms when a viewer is already entered.
- **Reset round in every format.** Clear the current round and choose a new format after confirming. The button only appears after a round starts, and your saved setup stays intact. Any poll already published stays on DinkDonk.
- **Simpler OBS setup.** Overlay links live in the top bar, with short reminders in the SFB7 and runoff trailer settings.
- **More reliable settings.** Fixed stale settings after a reset in another tab and made it easier to recover from errors and timeouts. Pressing Enter in a settings field no longer starts a round.

## Windows update

Download and extract **Conductors-Booth-Windows-x64.zip**, close the old instance, and run **Start Conductors Booth.bat** from the new folder. Node is included. Saved keys and settings stay in your local profile.

# Conductor’s Booth v0.2.0

## Major updates

- **SFB7 is a new round format.** Chat’s top two from the first poll advance, the conductor picks a third title from the same ballot, and a wheel draws one or two distinct wildcards. A dedicated 1080p OBS source covers requests, the shortlist, the wildcard draws, trailers, and the final. After trailers, viewers get a two-minute single-choice vote, with an exact-tie vote available.
- **Trailer playlists for SFB7 and standard runoffs.** For a regular runoff, choose to play trailers before or during voting. During voting, the timer adjusts to fit the playlist and leaves time to vote. Find trailers through TMDB and optional YouTube search. Review candidates privately, compare source and runtime, pick a trailer or paste a YouTube link, and skip missing or unwanted trailers. Playback controls include a volume slider, timeline seeking, +10 and +30 seconds, and skip. The host can see playback and lookup problems. If an embed fails, the playlist can advance to the next trailer.
- **Clearer host setup and OBS handoff.** Round format, wheel finale, and trailer timing use visible controls with setup-dependent guidance. The compact round flow highlights the active stage and expands into a diagram. The host page shows the next action, the OBS sources required for this round, copyable URLs, dimensions, and audio setup. API settings distinguish saved and verified keys and offer read-only connection tests.
- **Smoother wheel finales.** The dedicated OBS wheel has click and landing sounds. First Spin Wins runs for 15–25 seconds. Last One Standing uses short elimination spins, including 2.5–3.6 seconds with six or more choices, then gives the final matchup more time. Each spin starts at the previous landing angle, including successive SFB7 wildcards. People’s Choice defaults to a first multi-choice vote into a wheel seeded by the top 10 scores, with an adjustable cutoff.

## Smaller changes and fixes

- Auto-publish offers Manual, 10, 20, and 30 presets alongside a custom threshold. The default stays at 20 approved titles.
- When an approval fills a viewer’s limit, their remaining pending or in-flight requests are rejected with the limit reason. Rejecting or removing an approval frees the slot.
- Setup saves preserve unrelated edits from another host tab. Closing suggestions cancels the first-poll preflight, and failed result lookups can be retried or ended from the host page.
- Trailer layout previews cannot take playback away from OBS. Playback status distinguishes waiting, buffering, and blocked autoplay, and the trailer source shows instructions for the active runoff voting method.
- The overlay showcase now rehearses SFB7, both runoff trailer timings, and successive wheel eliminations with sample data. Browser checks also run before the release workflow packages Windows builds.

## Windows update

Download and extract **Conductors-Booth-Windows-x64.zip**, close the previous instance, and run **Start Conductors Booth.bat** from the new folder. Node is included. Saved keys, settings, and round data remain in your local profile.

For the dedicated wheel and trailer sources, enable **Control audio via OBS**. Refresh your existing OBS Browser Sources once after updating.
