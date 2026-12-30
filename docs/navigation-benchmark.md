# Finding a change in StreamsPlease

We gave fresh agents the same five small tasks on the source before and after a refactor. Both revisions predate version 1.0.0 and are no longer in the Git history. Each cell compares the median of three trials.

| Trial change | Seconds | Text read in kB | Reads |
| --- | ---: | ---: | ---: |
| [Destructive button](../src/lib/ui/button/button.svelte) from red to rose in light mode | 9.5 → 10.6 | 16.3 → 5.9 | 3 → 3 |
| [Hide controls](../src/lib/player/controls/auto-hide.ts) after four seconds | 15.7 → 9.4 | 19.5 → 6.5 | 4 → 3 |
| [Save resume points](../src/lib/library/resume.ts) starting at 12 seconds | 11.0 → 9.3 | 20.1 → 8.4 | 3 → 3 |
| [Cap local playback magnets](../src-tauri/src/torrent/magnet.rs) at 24,576 bytes, preserving room limits | 11.6 → 8.2 | 17.3 → 8.8 | 3 → 3 |
| [Add an uppercase F fullscreen assertion](../tests/player/shortcuts.test.ts) during episode playback | 10.8 → 9.8 | 20.1 → 5.3 | 3 → 3 |
| **Sum of medians** | **58.6 → 47.3** | **93.3 → 34.8** | **16 → 15** |

All 30 patches applied cleanly and changed the intended symbol. Four tasks were faster. The button change took about a second longer, with one agent checking additional consumers. Total text returned fell 63% and the sum of the time medians fell 19%. Totals use unrounded measurements.

## What changed during the comparison

The first five trials on the original code took 50.31 seconds and read 93,070 bytes. The first refactor reduced that to 39,601 bytes but took 53.97 seconds. Agents spent extra steps locating guides and searching the same folder.

We combined scoped Git status, applicable guides and a short search in [locate.sh](../scripts/locate.sh). The next comparison exposed two unclear boundaries. The library guide now distinguishes the minimum resume position from how often playback writes it. The Rust magnet module now owns both playback and room limits, with one room limit shared by the link builder and receiver. After testing those two changes, we reran all five tasks on the finished source. The 26 exploratory trials are separate from the table.

The root guide shrank from 15,225 to 1,709 bytes. That accounts for much of the reduction. Agents still read local guides, tests and surrounding code. The comparison measures navigation on these five tasks. It cannot predict time savings on larger changes.

## How to repeat it

1. Use clean checkouts and a fresh agent with no conversation history per trial. Give it one change from the table, no path or symbol, and ask for a single-file trial patch plus verification advice. For the button, preserve the shade, background and dark theme.
2. Read the root guide first. Record the UTF-8 bytes returned by that read and each subsequent read-only command, including scoped guides, search output, errors and repeated content. One kB is 1,000 bytes. A combined lookup counts as one read.
3. Generate a unified diff from one unique literal replacement outside the checkout. Time from the start of the root read to the end of `git apply --check`. Exclude agent launch, final prose and running tests. Review the diff for scope and correctness.
4. Repeat three times for each revision and take independent medians for elapsed seconds, bytes and reads. Preserve failed trials and investigate why they failed.

The first baseline run preceded any edits. Two further runs used a detached worktree at the original commit. Trials used the same agent settings and local shell wrapper, with up to three agents active at a time. Elapsed time includes reasoning, tool latency and scheduling. Text returned is a proxy for context consumption. It excludes prompts, model output and any automatically supplied context. The proposed keyboard test passed on temporary copies of both revisions. The trial edits stayed out of the release.

<details>
<summary>Individual measurements in seconds / bytes</summary>

| Task | Original trials | Final trials |
| --- | --- | --- |
| Button | 9.49 / 16286, 10.21 / 16625, 7.03 / 15939 | 10.55 / 5926, 8.78 / 4714, 13.93 / 12814 |
| Controls | 13.81 / 19498, 15.72 / 19789, 19.32 / 19208 | 9.44 / 6455, 7.11 / 4102, 10.52 / 8469 |
| Resume | 9.66 / 20652, 11.09 / 18503, 10.99 / 20122 | 9.42 / 8355, 9.16 / 8273, 9.28 / 12350 |
| Magnets | 6.33 / 16576, 12.52 / 17340, 11.60 / 18612 | 8.20 / 8784, 7.52 / 8784, 9.35 / 8784 |
| Keyboard | 11.02 / 20058, 8.38 / 20479, 10.83 / 19420 | 7.96 / 4835, 9.84 / 5317, 10.29 / 5317 |

</details>
