# Workspace and Daily sync

Open **Workspace** to see unfinished work and manage parallel downloads. For recurring checks, use **More → Daily sync**, then choose **Novels** or **Manga**.

<img src="../public/docs-media/workers.webp" width="238" alt="Worker limits and active counts"> <img src="../public/docs-media/schedules.webp" width="238" alt="Daily sync for saved novels">

## Understand the queue

Tabs with work running appear first. Their counters include unfinished jobs, including those that need attention. **Needs attention** includes failed jobs, partial downloads and paused work. **History** shows completed, skipped, unavailable and canceled jobs in pages of five.

Each running or queued job shows its estimated remaining time and finish time in Jakarta (WIB) when enough data is available. The queue estimate covers all tabs and accounts for workers running in parallel. Jobs still being estimated or on hold are listed separately. Times adjust with recent progress, source pacing and worker allocations.

Choose **Logs** on a failed, paused or retried job to see its message, recent attempts and any available chapter or page errors. **HTTP 429** means a source asked Inkrail to slow down. A local cooldown means Inkrail held a request after the source signaled a limit. The pacing switch controls the interval between requests. Switching it off leaves source limits in effect.

In **Download settings → Rate limits**, enter a delay from 0 to 300,000 milliseconds per source. The default is 3,500 ms between novel chapter starts, 350 ms between manga pages and 0 ms of added delay for forum and reel downloads. Novel workers share the source interval. Turning pacing off preserves your value. **Reset** restores the default.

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

## AI agent settings

Open **Settings → AI agent settings** or follow the link in **Workspace → Workers**. Inkrail Router lists the text and character art providers in the order workers will try them. The host must have translation enabled and a nonzero worker count for the queue.

1. Choose **Connect** next to a provider on localhost or over Inkrail HTTPS as the owner. The wizard detects signed-in [host CLI sessions](hosting.md#provider-sign-in) for Codex, Antigravity, Gemini CLI, OpenRouter Ori and OpenCode Zen. Select **Choose models** to reuse an active login. OpenCode also offers **Free access**. Direct browser sign-in and API keys remain available.
2. Choose a text model. OpenRouter can filter for free models. OpenCode free access is text-only and subject to usage limits. Its Console key connects paid models. Gemini usage depends on your Google project. Character art can send a reference image and use two image requests per pair.
3. Review the models and any charges. **Test & connect** sends a short text test without library content. Inkrail saves the key on the host only after the test passes. Workers can then send chapter text, dictionary entries, metadata or character prompts to that provider, including during fallback.
4. Use **Edit order** to move a connected provider up or down. New API connections join the end. Turn a provider off to keep the key without using it. Open its settings to retest, change models, replace a key or disconnect. Turning off Codex leaves its host session intact.

When a provider runs out of quota, rejects its credentials, times out or goes offline, workers try the next enabled provider that supports the task. For free text routes, Inkrail sends a zero price limit to OpenRouter and checks the current OpenCode price before sending text. A model that changes to paid needs your approval.

For an existing connection, **Manage** opens **Models** with the saved choice selected. Use **Account** to change credentials or disconnect. New connections and signed-out CLI sessions start at **Account**. Opening the model picker does not send a test prompt.

Gemini reads its model list from the selected connection. With Antigravity, choose **Text model** and then **Reasoning effort**. Each menu uses the options the active host session reports for that model. A previously saved base model keeps its CLI default until you confirm a specific variant. The Gemini API uses the catalog available to the connected Google project. A model missing from the current catalog must be reselected before saving.

Select **Usage** on any provider to see Inkrail worker activity over the last 24 hours, including fallback attempts and excluding wizard probes. The hourly chart shows attempts. Reported token totals cover only completed text requests that returned counts. Disconnecting a provider removes access to account data and keeps the rolling local activity history.

On a secure connection, Codex and Gemini through [Antigravity](https://antigravity.google/docs/cli/commands/usage/) show account limits. [OpenCode Go](https://opencode.ai/docs/console/go/#usage) shows 5-hour, weekly and monthly limits with an eligible API key. The card shows the most used limit. Tap it for all windows and reset times. [OpenRouter](https://openrouter.ai/docs/api_reference/limits) shows daily spending and remaining key allowance where supported. These figures can include usage outside Inkrail. For CLI sessions and free plans without account counters, the card shows worker activity instead.

**Recent activity** shows the model and outcome. If all eligible providers are waiting, jobs stay queued until a provider recovers or you connect one. A canceled request or explicit content refusal ends that attempt without trying other providers.

Chapter translations use batches of up to 80 paragraphs. The next provider receives the same unfinished batch, chapter details, glossary and relevant characters. Later batches include the translated title and an excerpt of the last three source and translated paragraphs for continuity. If all routes are waiting, Inkrail keeps the completed batches in the job's local working folder. It resumes from that point if the source, language, glossary, character context and prompt still match. The worker clears the checkpoint on completion.

## Translation settings

In **Settings → Translation settings**, choose **Target language** for chapter translations and the reader. Queued chapters retain their language. Each language has its own saved translation. Switch back to read a previous version. This setting does not change the Indonesian book listing feature.

**Consistent identities** applies across the library. Turn it off to use the Legacy dictionary. Switching modes leaves saved translations in place. New jobs use the selected mode.

When you request a translation, the worker scans the requested chapter for names and short translated terms. It preserves each distinct original name in the translation. A confirmed nickname or rename links to the earlier identity from the chapter that establishes it. Characters who share a romanization stay separate. If a character takes on a different body, the earlier name remains in the timeline while the new body gets its own physical details and skins.

When a character lacks gender or physical details, the worker checks short passages from earlier chapters in the original language. Complete profiles skip the lookup. The worker can still record changes that appear in the current chapter. It also remembers the setting, period, clothing and technology when the story establishes them.

Open a name while reading to see the original spelling, romanization, confirmed aliases and a short account of the character’s appearance, introduction and latest activity. Tap the illustration to see the full outfit and its description. The image is dated to the last illustrated look you have unlocked. The text can include more recent details. Both stop at the last completed chapter or the chapter before the one you opened, whichever is earlier.

In **Character skins**, choose **Detect skins** to scan local original chapters. The worker samples passages across the story and groups lasting changes in clothing, equipment, role or form. It keeps evidence about local dress separate from personal traits. Repeated scans reuse the results when the source and identity are unchanged. With more than three unlocked proposals, **Select 3 across the story** selects a spread of looks for review. **Generate selected** starts image generation.

The image worker can use the face from an earlier illustration to maintain identity. It designs the outfit from that stage’s evidence, then uses the new full-body view to create the matching portrait. Unspecified design choices stay out of the dictionary. If an image provider runs out of quota between views, the next available image provider receives the completed illustration and portrait instructions.

The worker checks the dimensions and contents of both files. When Codex is the active image provider and can review images, it also compares the face, clothing, framing and visible gear. A clear mismatch stops publication. A failed revision leaves the previous artwork available. If the visual reviewer is unavailable, the worker keeps the file checks and original description. Details in a skin caption describe that illustration and do not update the underlying character facts.

Back up `data/settings/dictionary.sqlite` with the library database. It contains the mode and dated source evidence. Changed source chapters invalidate their earlier observations.

## Schedule a title

Open a saved novel and tap **Daily sync**. Choose a time, time zone and what to do with new chapters, then tap **Schedule**.

- **Download & translate** saves each new chapter, scans its dictionary entries and queues a translation. This requires translation to be enabled on the host.
- **Download only** saves new chapters in their original language. You can translate them later from the novel page.

In **More → Daily sync → Novels**, use the dropdown under a title to change its mode. The new choice applies at the next check. It keeps the current check time, pause state and any jobs already queued.

For manga, **Daily sync** schedules downloads at 06:00 in your time zone. Use [Sync now](reading.md#check-a-manga-for-updates) for an immediate check.

Keep Inkrail running on the host. Both lists show the previous result and next check. Tap the time or **…** to edit the schedule. Removing it keeps the title and existing files.
