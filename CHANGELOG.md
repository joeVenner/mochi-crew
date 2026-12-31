# Changelog

All notable changes to Mochi Crew are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.16.0] - 2026-12-31

### Added

- A tools tab, on `7`: every MCP server, skill and plugin in this session, with what is failing, what is
  on and what each skill costs in tokens. `t` turns the picked one on or off, `n` goes to the next list
  and `/` searches it. Mochi checks that a switch took hold before saying so, never edits the settings
  you share with a team, and asks twice before turning itself off.

## [1.15.1] - 2026-12-30

### Changed

- The now and stats tabs are one: what Claude did for your last message, how much of the chat's memory
  and plan limits is left, how the chat went, and a line saying whether you need to act. It is written
  in words, without the small charts. The other tabs move up one key, from `2` files to `6` news.
- Files changed now include those a shell command wrote or committed, not only Claude's own edits.
- Mochi's level and goals are in the mochi tab only, which names the next goal.

### Fixed

- A subagent's own run is no longer taken for your message, which could lose the message's edits and XP.

### Removed

- The stats tab. `/mascot tab stats` opens the now tab.

## [1.15.0] - 2026-12-30

### Added

- A news tab (`7`) that sorts Claude Code's own changelog: what is new for your setup since you last
  read it, with what you can type first. `o` opens a change with the closest part of the docs, `e` has
  the model explain it, `s` sums up the list, and `t` puts its command in your prompt without sending.
- The net tab lists more command line tools: npm, pnpm, yarn, pip, uv, cargo, brew, docker, kubectl,
  helm, aws, gcloud, terraform, wrangler, vercel, ssh, rsync, psql, redis-cli and others, with the
  service each one calls. Their passwords are masked.
- The net tab lists every Bash command, with what ran, its output, how it ended and how long it took.
  `f` can show commands alone.
- On macOS the net tab also shows the connections a command opens while it runs, so calls made by
  scripts and test runs are listed, with address, bytes and a rough time. `w` turns it off.
- The stats tab says when each plan window resets, what a turn adds to the context and, on per-token
  billing, what a turn costs on average.
- Stats show the session's commands, failures and passing test runs.

### Changed

- A clearer stats tab, in three groups: limits, the latest turns and the session. Every chart has one
  column per turn, so they line up, with the largest value beside it and a legend for the results.
- Each plan window has a bar of its own. The cache takes one line; its token counts stay in
  `/mascot meter`.

### Fixed

- The net tab no longer says a conversation was compacted when Claude Code only lists fewer messages.
- A test run that ends just as the turn does no longer pays its XP twice.

## [1.14.1] - 2026-12-29

### Fixed

- The net tab now lists `az` commands, such as opening or completing an Azure DevOps pull request, and
  git's push, fetch, pull, clone and ls-remote. It also finds calls inside a shell function.
- Passwords and keys in `az` commands are masked, and the output of one that prints a secret is hidden
  until you press `m`.

## [1.14.0] - 2026-12-29

### Added

- A scratch tab (`6`): the session's scratchpad as a live tree, newest first, and the other temp files
  and folders Claude used, marked `gone` once deleted. `p` shows a file in the pane or opens a folder,
  `o` opens it in your editor or in Finder. Secrets are masked and secret-looking files not shown.

### Fixed

- The menu under the scene stays in place when you switch tabs. It fills the pane with an even margin
  on both sides, and so do the line under the tabs and the bars.

## [1.13.0] - 2026-12-29

### Added

- A net tab (`5`): the calls Claude makes, like the Network tab in Chrome. It lists model requests and
  what curl, wget, httpie, `gh`, WebFetch, WebSearch and MCP tools call, local services and outside
  hosts alike, with status, size and time. `f` filters, `j` and `k` move, `o` opens a call with its
  headers and bodies, and `m` shows secrets, which are masked until then. Kept in memory only.

### Changed

- A calmer now tab: one style of bar for context and each plan limit, the files changed this session,
  and Mochi in a line, in short groups with space between them. The charts stay in the stats tab.
- Stats charts wait for five points instead of drawing a stub, and the input bar is as slim as the
  others, so it no longer runs into its legend.

### Fixed

- Mochi no longer says `fighting a bug` for a command a hook blocked, or for a one-off script nobody
  will run again. A bug left alone for ten minutes now goes away even while a turn runs.

## [1.12.0] - 2026-12-26

### Added

- Read what Claude changed without leaving the pane: `d` in the files tab shows the diff of the file
  touched last, new files included. `n` goes to the next file, `j` and `k` page through it, `o` opens
  it in your editor. Secret-looking files are left out and secrets in the code masked.

### Fixed

- Mochi Tutor: when a change sits next to the middle or end of a private key, the key's lines are now
  masked too, in what a digest sends and on code cards.
- Mochi Tutor: code cards keep tabs, which showed as `?`.

## [1.11.0] - 2026-12-26

### Changed

- The now tab fills a tall pane: usage, turns and Mochi's figures follow under plain titles that say
  what they mean, with a line on how to reach the keys.
- Clearer labels: context and plan limits show a `%`, and `next` and `log` are now `goal` and `so far`.

### Fixed

- A bug is squashed only by the same command on the same target, or on everything: `pytest b.py` no
  longer fixes a failed `pytest a.py`. A command ending in a blank line counts, and `psql -h db` is no
  longer mistaken for a call for help.
- Edit and shipped totals no longer shrink after 60 turns.
- Turning the file tree off hides the `files` line in the now tab again.
- Showing the session on a second surface, or reopening the pane at the wrong moment, no longer
  freezes Mochi in the terminal.

## [1.10.0] - 2026-12-26

### Added

- Tabs in the pane: `1` now, `2` stats, `3` files and `4` mochi, by key or click, or
  `/mochi tab <name>`. The last tab is remembered.
- Charts in the stats tab: the context fill over time, where input tokens came from (cached, newly
  stored, new), each turn's length and edits, and a strip of how turns ended.
- `v` or `/mochi scene [auto|small|off]` sizes the scene to the pane, keeps it small, or hides it.
- The meter counts down to the prompt cache's real expiry when Claude Code reports one.

### Changed

- The pane is much shorter: status, turn and speech bubble share one line, the scene lost its empty
  rows, and it shrinks before the figures do. The pet, feed, dance, outfit, place and sound keys now
  work in the mochi tab, and `t` in the files tab; every command works as before.
- Above the prompt (Claude Code's `default` layout), Mochi stands left of the tabs and figures instead
  of on top of them, so they are no longer cut off.
- Mochi does less work: git runs for the file tree only while its tab is open, and not after commands
  that only look; frames encode faster; and a napping Mochi is drawn five times less often.

### Fixed

- Any passing command squashed a bug, so `ls` after a failed `npm test` counted as a fix, with XP. A
  bug now goes only when the command that failed runs again and passes. Failed searches and listings
  no longer spawn one, and one whose command nobody runs again for 10 minutes leaves unpaid.

## [1.9.0] - 2026-10-27

### Added

- Mochi Tutor flashcards: press `c` on Home or the summary (or run `/mochi tutor cards`) to go
  through this project's review deck as flip cards, due cards first and at most 10. `f` flips a
  card, and `1` again, `2` hard or `3` good reschedules it in the deck's boxes. Good moves only a
  due card up, so flipping ahead can't cram a card to mastery. Each rating is saved at once, a due
  card rated good earns 1 XP (at most 10 per conversation), and a tally ends the session. No
  request is made and nothing is sent.
- `k` on an answer keeps any question as a flashcard, not only the ones you missed.
- Code cards: a question can point at a line of the diff, and the tutor draws that part of the
  change under it with its file and line. The code is cut from the masked diff Mochi made itself,
  never written by the model. Up to 16 lines show, 8 in a short pane, and only a caption when the
  pane is too short. Saved cards keep their code for reviews and flashcards.
- Which-line questions: pick the line of a code card that does something. They are checked on
  your machine with no request.

### Changed

- Tutor replies use schema version 2, which adds code anchors and which-line questions; version 1
  replies still read as before.
- Tutor questions, answers and flashcards are drawn as cards in a rounded frame, coloured for a
  question, a right answer or a wrong one.
- Privacy: a digest round's code cards come only from the excerpts it already sent. On a fork round
  that points at files, Mochi runs one more local `git diff` of just those files (at most 5), with
  the same rename check, masking and caps as the digest, and only draws it. Nothing of it is sent,
  except that a follow-up on a which-line question sends its options, the lines the model quoted.
  Saved cards can now hold up to 16 lines of masked diff each, so fewer projects may fit in the
  store, the oldest going first. Going back to 1.8.0 keeps the store, but its next save drops code
  cards' code and which-line questions.

## [1.8.0] - 2026-10-27

### Added

- Mochi Tutor: press `q` in the pane (or run `/mochi tutor`) for a quiz tab where Mochi asks you
  about this project and Claude's recent changes, so you understand the code you ship. Pick recent
  changes, the last turn or the big picture. Rounds mix multiple-choice questions, with a reason for
  every option, and questions you answer in your own words and get checked, plus hints, up to two
  follow-up questions each, and a summary that says what to read next. Missed questions come back
  in later rounds, answers earn Mochi's XP, and a tutor level adapts per project. A round reuses
  the session's own conversation while Claude is working or within 5 minutes of its last reply,
  when the prompt cache is surely warm; otherwise a capped digest goes to `tutorModel` (haiku by
  default, or sonnet or opus). `tutorContext` (`auto`, `digest` or `session`) changes that in
  `/config`. `/mochi tutor start`, `digest`, `review`, `stop` and `reset` work from the prompt.

### Changed

- Privacy: the tutor is the first feature that sends data to a model. It runs only when you press,
  and a first-use notice says what a round sends: all uncommitted changes in the folder, removed
  lines included, with Claude's files first. One yes covers every project, `/mochi tutor reset`
  takes it back along with the project's progress, and the notice asks again when an update
  changes what it describes. The README's Privacy section says exactly what is sent.
- The HUD's secret masking also covers spaced and YAML `name: value` secrets, `name = value`
  assignments, and Stripe and Google keys. File and branch names in the tree, and tutor text, have
  zero-width, direction-mark and tag characters replaced as well as control characters.

### Security

- Tutor digests never diff or read files meant for secrets: `.env*`, keys, certificates and key
  stores, secret- and credential-named files, Terraform state and variables, `.npmrc`, `.netrc`,
  `.pgpass`, `.pypirc`, Docker and Kubernetes logins, `.aws/`, `.ssh/`, `.gnupg/` and more, plus lock
  and minified files. Changes are listed first with rename and copy detection, and only paths whose
  old and new names both pass are diffed, by literal path, so `git mv .env notes.txt` stays out. A
  new file is read only when it is a regular file, not a link, at most 200 KB and inside the
  project. Tutor git output is capped at 1 MB, and diff prefixes are fixed whatever your git
  config says.
- Everything Mochi adds to a request, typed answers included, has private-key blocks removed and
  common secret patterns masked, diff lines and file names too. Masking works by pattern and can
  miss an unusual secret. The digest, grading and follow-ups never include tool output or command
  text, and model replies are drawn as plain text with control and invisible characters replaced.

## [1.7.0] - 2026-10-22

### Added

- A `place` button in the pane, beside `outfit`: press `b` (or click it) to move Mochi to the
  next place, and the session's color follows. `/mochi place next` does the same from the prompt.
  With the badge off it says so and changes nothing.

## [1.6.0] - 2026-10-22

### Added

- Places for the session badge: Mochi's desk now stands somewhere different in each session, the
  house, a mountain, the gym, a forest, the beach, the desert, a space station or a library. The
  window shows the place under your local sky (space keeps its stars), a prop stands in the
  bookshelf's spot and the floor line takes the place's color. Each place goes with one badge color,
  so the pane tells sessions apart in every terminal, Windows Terminal included. `/mochi place`
  lists them and `/mochi place <name>` moves Mochi; color names and place names both work in
  `/mochi badge color`.

### Changed

- Outside Terminal.app, `/mochi badge color` and `on` now say that tab colors need macOS
  Terminal.app and that Mochi's place and the title show the color, instead of reporting a tab
  that could not be painted.

## [1.5.2] - 2026-10-22

### Fixed

- After `/restart`, `/mochi badge color` and `on` said no Terminal.app tab could be painted, and
  the tab no longer followed color changes. `/restart` ends the session and then carries it on in
  the same process, and the badge kept treating it as ended. A prompt, a command or a new start now
  brings it back.

## [1.5.1] - 2026-10-22

### Fixed

- The session badge's emoji title now shows on Windows. It looked for the topic only in
  `/`-rooted transcript paths and with `grep`, so a Windows session never got one; it now accepts
  `C:\` paths and reads the transcript file where `grep` is missing.

## [1.5.0] - 2026-10-21

### Added

- A session badge, so you can tell many sessions apart. In macOS Terminal.app each session's tab
  gets its own dark tint, picked as the color the fewest other open tabs wear, and kept through
  `/clear` and `/resume`; the tab goes back to its profile when the session ends. In any
  terminal, the tab title leads with the matching color emoji in front of Claude Code's topic, and
  a `/rename` keeps its words. `/mochi badge` shows the color and title, `color <name>`, `title
  <text>` and `auto` change them, and `on|off` switches the badge for good (on by default).

## [1.4.0] - 2026-10-16

### Added

- The file tree shows the repository's other git worktrees as sections of their own, each with
  its branch and git's badges read in that worktree. A subagent's edits in its worktree land there,
  not deep under `.claude/worktrees/`, and a worktree beside the repo (`git worktree add ../x`) is
  no longer left out. A section opens when work happens in it, or with a click.

## [1.3.0] - 2026-10-15

### Added

- Click a folder in the file tree to open or close it. The choice holds for the session; a new
  edit inside a closed folder opens it again.

### Changed

- Clicking a file in the tree opens VS Code even when its `code` command isn't on PATH: on macOS
  through the VS Code app, before falling back to the default text editor. On Windows, where
  `code` is a `.cmd` script that can't run without a shell, Mochi reads the script and runs
  `Code.exe` on VS Code's CLI the same way (also for Cursor, Windsurf, VSCodium and Insiders).

### Fixed

- On Windows, files Claude edits now show in the file tree, and clicking one opens it. Paths with
  `\` separators and a drive letter were never matched to the project.

### Security

- On Windows, an editor's `.cmd` script is used only when it runs VS Code or one of its forks,
  and never from inside the project (`npm run` puts `node_modules\.bin` on PATH). `$VISUAL` and
  `$EDITOR` must be full paths there, since Windows looks for a bare name in the working folder
  first.

## [1.2.1] - 2026-10-13

### Added

- `promo/`: a Remotion project that renders a promo video, drawing Mochi, the crew, the session
  meter and the file tree with the plugin's own code, with an OpenAI text-to-speech voice-over. It
  is not part of the installed plugin.
- `npm run thumbnail` in `promo/`: a 1920×1080 cover still for the video, drawn with the plugin's
  own scene and file tree.

### Changed

- The file tree lists edited files, and the folders holding them, first in each folder, so a short
  pane is far less likely to cut the file Claude is editing behind a `↓ N more` line. A file
  Claude only reads keeps its place.

## [1.2.0] - 2026-10-12

### Added

- File tree at the bottom of Mochi's HUD, focused on the session: only the folders that lead to
  edited files are open. The file Claude is editing or reading is marked and pulses while the turn
  runs. Files a subagent edited take its kitten's hat color.
- Git badges in the tree: modified, added, deleted, renamed and untracked files, plus lines added.
  Folders show their totals.
- Click a file in the tree to open it in your editor: a windowed `$VISUAL`/`$EDITOR`, else VS Code,
  else macOS's default text editor. Files are never launched by their type.
- `/mascot files [on|off]`, the `t` key and a `files` button toggle the tree; the choice is saved.
  A short pane folds it into one line naming the file in hand.

### Changed

- The HUD keeps one row for the file tree's line, so a pane folds to its compact layout one row
  sooner.

## [1.1.0] - 2026-10-12

### Added

- Session meter in Mochi's HUD: the model and who serves it, a context fill bar, the prompt-cache
  hit rate with idle time, and the fullest plan window (Claude plans) or a cost estimate (per-token
  providers). It reads each figure correctly for a Claude plan, an API key, Amazon Bedrock, Google
  Cloud's Agent Platform, Microsoft Foundry and gateways.
- Meter toasts, once per crossing: context at 80/90%, plan or spend windows at 80/95%, and prompt
  caching that is never reported.
- `/mascot meter`: the full report with provider notes, including a Foundry 200K-window check.
- A short pane folds the meter into one summary line, so the controls stay in view.
- `/mochi`, an alias of `/mascot` for every subcommand.

## [1.0.0] - 2026-10-11

### Added

- Initial public release of Mochi Crew, the pixel-art cat companion.
