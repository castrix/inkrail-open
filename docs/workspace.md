# Workspace and Daily sync

Open **Workspace** to see unfinished work and manage parallel downloads. For recurring checks, use **More → Daily sync**, then choose **Novels** or **Manga**.

<img src="../public/docs-media/workers.webp" width="238" alt="Worker limits and active counts"> <img src="../public/docs-media/schedules.webp" width="238" alt="Daily sync for saved novels">

## Understand the queue

Tabs with work running appear first. Their counters include unfinished jobs, including those that need attention. The history below the queue groups end states such as completed, skipped, unavailable, failed and canceled jobs in pages of five.

When downloads pause, read the job message first. For source verification, follow [Browser sessions](hosting.md#browser-sessions), then choose **Resume waiting** for that source. Use **Resume all** in a queue to retry its eligible jobs together.

## Set parallel work

**Active** counts workers processing a job right now. An idle worker can be ready without appearing in that count.

- **Auto** starts download workers when work arrives. Automatic queues share a ceiling of 80% of the estimated host capacity, rounded down with a minimum of one. Idle download workers retire after about ten seconds.
- Turn off **Auto** to set a fixed maximum for that queue. Select **Apply** to save it. Zero pauses new work and lets running jobs finish.
- Translation and character art have separate fixed allocations. The host still limits total work based on available resources.

A single title can be processed serially. Increasing sliders may have little effect when a source limits requests. Check **Download settings** for source pacing.

## Schedule a title

Open a saved novel or a manga with chapters and choose **Daily sync**. Select a local time and time zone. Keep Inkrail running on the host so the scheduler can check for new chapters.

In the relevant **Daily sync** list, review the previous result and next run. Edit the time, pause, resume or remove a schedule. Removing the schedule keeps the title and existing files. Use [Sync now](reading.md#check-a-manga-for-updates) for an immediate manga check.
