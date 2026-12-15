# Workspace and Daily sync

Open **Workspace** to see unfinished work and manage parallel downloads. For recurring checks, use **More → Daily sync**, then choose **Novels** or **Manga**.

<img src="../public/docs-media/workers.webp" width="238" alt="Worker limits and active counts"> <img src="../public/docs-media/schedules.webp" width="238" alt="Daily sync for saved novels">

## Understand the queue

Tabs with work running appear first. Their counters include unfinished jobs, including those that need attention. **Needs attention** includes failed jobs, partial downloads and paused work. **History** shows completed, skipped, unavailable and canceled jobs in pages of five.

Each running or queued job shows its estimated remaining time and finish time in Jakarta (WIB) when enough data is available. The queue estimate covers all tabs and accounts for workers running in parallel. Jobs still being estimated or on hold are listed separately. Times adjust with recent progress, source pacing and worker allocations.

Choose **Logs** on a failed, paused or retried job to see its message, recent attempts and any available chapter or page errors. **HTTP 429** means a source asked Inkrail to slow down. A local cooldown means Inkrail held a request after the source signaled a limit. The pacing switch controls the interval between requests. Switching it off leaves source limits in effect.

When downloads pause, read the job message first. For source verification, follow [Browser sessions](hosting.md#browser-sessions), then choose **Resume waiting** for that source. Use **Resume all** in a queue to retry its eligible jobs together.

## Cancel jobs

In **Workspace → Queue**, choose a tab. Use **Cancel** on a job, or choose **Cancel failed** under **Needs attention**. Check the tab and the count before confirming. Cancel failed includes failures beyond the visible rows and leaves partial downloads alone. For multiple queued or running jobs, **Cancel queued** and **Cancel running** apply to their own sections.

Canceled jobs move to History. Saved chapters, images, translations and library entries stay on disk. To request the work again, start a new job from the title. Canceling a job leaves recurring schedules in place.

Active jobs show **Stopping…** until the worker reaches a safe point. In-flight transfers can finish. An external app such as qBittorrent may continue its own transfer. Canceling a dictionary scan pauses translations that depend on it. Choose **Resume** on a paused translation to request a fresh scan.

## Set parallel work

**Active** counts workers processing a job right now. An idle worker can be ready without appearing in that count.

- **Auto** starts download workers when work arrives. Automatic queues share a ceiling of 80% of the estimated host capacity, rounded down with a minimum of one. Idle download workers retire after about ten seconds.
- Turn off **Auto** to set a fixed maximum for that queue. Select **Apply** to save it. Zero pauses new work and lets running jobs finish.
- Translation and character art have separate fixed allocations. The host still limits total work based on available resources.

A single title can be processed serially. Increasing sliders may have little effect when a source limits requests. Check **Download settings** for source pacing.

## Schedule a title

Open a saved novel and tap **Daily sync**. Choose a time, time zone and what to do with new chapters, then tap **Schedule**.

- **Download & translate** saves each new chapter, scans its dictionary entries and queues a translation. This requires translation to be enabled on the host.
- **Download only** saves new chapters in their original language. You can translate them later from the novel page.

In **More → Daily sync → Novels**, use the dropdown under a title to change its mode. The new choice applies at the next check. It keeps the current check time, pause state and any jobs already queued.

For manga, **Daily sync** schedules downloads at 06:00 in your time zone. Use [Sync now](reading.md#check-a-manga-for-updates) for an immediate check.

Keep Inkrail running on the host. Both lists show the previous result and next check. Tap the time or **…** to edit the schedule. Removing it keeps the title and existing files.
