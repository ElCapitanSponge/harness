# Torii

Pools local language models on the owner's devices, and Claude, behind one endpoint, and lets a coding session work on the files of whichever device the owner chooses.

## Language

**Torii** (the harness):
The name of the whole system. The repository and packages are still called harness. The system is: the gateway, the node agents, the CLI and the web page.
_Avoid_: platform, framework

**Auto**:
The model choice where Torii, not the person, picks the model for each message by fixed rules, and shows the reason with the reply. See ADR 0010.
_Avoid_: smart routing, router

**Skill**:
A folder with a SKILL.md (a name, a description and instructions) in the Agent Skills layout. The model sees its name and description and loads the rest with the skill tool. See docs/guides/skills.md.
_Avoid_: plugin, macro

**Instruction file**:
A project's AGENTS.md or CLAUDE.md, or the person's own CLAUDE.md, added to the model's instructions in a coding session.

**Import**:
Bringing a conversation from another tool in as a saved conversation, marked with where it came from. Nothing is sent to a model. See docs/guides/importing.md.

**Session panel**:
The panel beside a coding session showing the model's plan and the files it changed, with their diffs. See docs/guides/coding-sessions.md.

**Project memory**:
The section of the session panel that lists a project's AGENTS.md and CLAUDE.md, opens one to edit and saves it back to the device. A save is the person's own act, so it asks for no approval, and it is refused if the file changed after it was opened. See docs/guides/coding-sessions.md.

**Question**:
A decision the model puts to the person with the ask tool, shown as a card with options and a box for their own words. With nobody to answer, the model is told so and must not guess. See docs/guides/coding-sessions.md.

**Sub-agent**:
A task the model hands, with the agent tool, to a conversation of its own on the same device and folder, with a subset of its tools. Its approvals reach the person through the conversation that started it. Limited to 8 per conversation and 2 levels deep. See docs/guides/coding-sessions.md.

**This device**:
The connected device the browser is on, found by address or chosen by the person, where New code session here starts a session. It needs a node agent, since a browser cannot read files. See docs/guides/coding-sessions.md.

**Project group**:
The sidebar gathers conversations by project, a folder on a device, with chats in a group of their own. A group names its folder and says "This device" or the other device's name, collapses and expands (kept on the gateway so every client agrees), and has a button to start a new session in that project. A conversation can be pinned to a **Pinned** group above the projects; the pin is stored on the gateway with the conversation. A conversation can be archived into an **Archive** section at the bottom, which stays closed until opened; nothing is deleted, and archiving unpins. See docs/guides/coding-sessions.md.

**Parity checklist**:
The list of what Torii does that Claude Code does, and what it still lacks, kept in docs/reference/claude-code-parity.md and the tracking issue #112. A gap becomes a ticket when it is picked up.

**Built-in command**:
A slash command the page itself runs (`/compact`, `/clear`, `/model`, `/permissions`, `/init`), listed with the skills but marked as a command. See docs/guides/coding-sessions.md.

**Mention**:
Typing `@` and a name in a coding session's message box searches the project's files; choosing one puts its path in the message and its text below as context. See docs/guides/coding-sessions.md.

**Waiting / unread**:
A conversation is *waiting* while it is stopped for an answer from the person (an approval or a question), and *unread* when it holds events beyond the **read position** the person last reached in any client. The gateway keeps both, and the sidebar shows them beside *working*. See docs/guides/coding-sessions.md.

**Limited**:
A device state while a call or meeting runs: the device keeps working, but only with models up to a size the owner sets. Different from busy, where nothing is sent to it. See docs/guides/devices.md.

**Agent browser**:
A throwaway headless browser a device can offer to coding sessions, in a temporary profile per conversation, reaching only the public web, off unless the owner turns it on. See docs/guides/browser.md.

**Permission mode**:
How a conversation treats changes: ask before every change (default), accept file edits, plan first (read-only until the plan is approved), or run without asking. The device's own allow list has the last word in every mode. See docs/guides/coding-sessions.md.

**Desktop app**:
Torii in its own window on a machine: the gateway's interface, plus this machine's agent run for it, with the system's folder and file pickers. The machine is the device, so nothing is matched or chosen. See docs/guides/desktop.md.

**Instance**:
One installation of the desktop app, with an id of its own, a local database, and a backup of that database on the gateway.
_Avoid_: client, profile

**Local database**:
The SQLite file in an instance's data folder that holds everything it knows: its settings, the folders it has opened and its conversations. The app reads and writes it first and syncs it to the gateway.
_Avoid_: cache

**Backup**:
The gateway's copy of one instance's local database, kept per instance and filled by syncing; instances do not share one.
_Avoid_: replica, mirror

**Gateway**:
The single always-on service that every client talks to. It knows which devices are connected, routes each request, and serves the web page.
_Avoid_: server, hub, proxy

**Device**:
A machine the owner runs a node agent on. Each has a name on the owner's private network.
_Avoid_: machine, host, client

**Node agent**:
The small program on a device that connects out to the gateway, reports the device's state, and does what the gateway asks of that device: answer chat with its local models, run tools on its files, answer Claude, and load or unload models.
_Avoid_: daemon, worker, agent (alone, which also means the coding agent)

**Tunnel**:
The connection a node agent opens to the gateway and keeps open. A device is available only while its tunnel is open.
_Avoid_: socket, link, channel

**Pool**:
All the models reachable through the gateway right now: loaded models on connected devices, plus Claude.
_Avoid_: cluster, fleet

**Route**:
The decision of which device, or Claude, answers a request. A request goes whole to one destination.
_Avoid_: dispatch, balance, shard

**Busy**:
A device's declaration that it should not be given work, for example because the owner is gaming. Busy devices are skipped when routing.
_Avoid_: unavailable, offline

**Claude backend**:
The path that answers Claude requests by running the official `claude` program on a device where the owner is logged in and has switched Claude on. Claude is available only while such a device is connected.
_Avoid_: Claude API, Claude proxy

**Model control**:
The gateway loading or unloading a model on a device's own model server. Each device decides whether to allow it, and refuses while busy.
_Avoid_: remote management, orchestration

**Device settings**:
What a device lets the gateway do: its project roots, allowed tools, model control, Claude and game programs. The device keeps them in a local file, an environment variable on the device overrides and locks one, and the page can change the rest only if the device was started with `REMOTE_CONFIG=1`.
_Avoid_: remote config (as a noun), profile

## Coding sessions

**Coding session**:
A conversation in which a model reads and changes files, one tool call at a time, with the owner approving changes. It is saved, and can be reopened later.
_Avoid_: chat (which means conversation without file access), run

**Turn**:
One message from the owner and everything the model does in answer, until it replies without asking for another tool, is declined, is cancelled or hits the step limit.
_Avoid_: request, step

**Plan**:
What the model works from in a coding session: a list of steps with their progress, and in plan first mode a markdown document (the approach, the steps, the files, the risks) that the owner reads, may edit and approves. Each version of the document is stored with the conversation, not in the project folder. See docs/guides/coding-sessions.md.
_Avoid_: to-do list, spec

**Queued message**:
A message the owner sends while a turn is running. The gateway keeps it, so every client shows the same queue, and starts it as the next turn when the running one finishes; several go one at a time, in order. It can be reworded, removed, or sent now, which cancels the running turn. After a turn that was declined, cancelled or failed the queue is held, not sent for the owner, and goes on after the next turn that finishes. It is lost if the gateway restarts.
_Avoid_: pending message, draft (a draft is what is typed and not yet sent)

**Sent time**:
When the gateway recorded a message or event, stored with it as UTC (`at`, milliseconds since the epoch) and shown beside the message in the browser's own zone: the time alone for today, the date as well for an earlier day, and the full date, time and zone on hover, focus or tap. It is the gateway's time, not the client's, so every client and a reload show the same. An imported conversation keeps the time its source gave. Events stored before times were kept have none, and show none. A queued message has the time it was queued.
_Avoid_: timestamp (in code, `at`), received time

**Tool**:
An action a model can ask for during a coding session, such as reading a file, writing a file or running a command.
_Avoid_: function, plugin

**Project root**:
The folder on a device that a coding session may touch. Nothing outside it is reachable, except the other worktrees of the same git repository.
_Avoid_: workspace, sandbox, working directory

**Worktree**:
Another working folder of the same git repository, with its own branch checked out. A session may use its project root's worktrees as well as the root; the device checks that each one points back at the repository.
_Avoid_: workspace, checkout

**Stage**:
Where a request is before the first word arrives: finding a device, freeing memory, loading a model, waiting for it, then thinking and writing. Sent live to the page and the CLI, never stored.
_Avoid_: status, phase

**Ledger**:
The record of every model call the gateway makes: the conversation, device and model, the tokens in and out, the time taken and the model's context window. It feeds the context meter and the usage page.
_Avoid_: log, metrics

**Error log**:
The record of what went wrong, kept in the gateway's database: where it came from (conversation, routing, device or gateway), the conversation, device, model and tool, a message with keys and tokens removed, and some detail. It keeps 30 days or the newest 5,000, and is read on the Errors page. It is not the ledger (which counts model calls) and not `FAILED_CALLS.md` (which lists tool calls an agent could not make while working on this repo).
_Avoid_: crash log, exceptions

**Switching**:
Choosing a different model for the next message of a conversation, on any device or Claude. The history goes with it, and each reply is labelled with the model and device that wrote it.
_Avoid_: handoff, failover

**Effort**:
How hard a model is asked to think, where it can be told: low, medium, high, and for Claude xhigh and max. Chosen for a conversation next to the model, and ignored by a model that cannot be told.

**Compaction**:
Replacing a conversation's older turns, in what is sent to the model, with a short summary the model writes, so the conversation can go on. The system prompt and the latest turns are kept, and what the person sees does not change, except that the thread shows a note when it starts, which becomes a divider with the counts, or a note saying why it failed.
_Avoid_: truncation, trimming

**Context meter**:
How many tokens a conversation holds against the window of the model that last answered. A number marked ~ is an estimate.

**Read-only folder**:
A project root marked so that nothing in it can be written, edited, deleted or committed by a session, and no command runs there. The agent enforces it, and the model is not offered the tools that could.
_Avoid_: locked folder, protected folder

**Developer tool**:
A tool that runs a program on a device for a coding session: fetching a web page, or `gh`, `git`, `jq` or `fzf`. Each is off until the device's owner turns it on, reading and changing are separate tools, and changing always asks first.
_Avoid_: plugin, command

**Approval**:
The owner's yes or no to a tool that would change something. A no ends the turn, and no answer counts as no.
_Avoid_: confirmation, permission

**Allow list**:
The tools a device agrees to run. It is the device's own setting, so the gateway cannot widen it. Reading is allowed by default; changing files and running commands are not.
_Avoid_: permissions, whitelist

**Audit log**:
The device's own record of every tool call the gateway made on it, including refused ones, without file contents.
_Avoid_: history, trace

**Caller**:
The device or browser the owner is using to talk to the gateway, which may differ from the device whose files are being worked on.
_Avoid_: user machine

## Relationships

- A **Gateway** has many **Devices**; each connected **Device** has one open **Tunnel**.
- A **Route** picks one **Device** (or the **Claude backend**) per request, skipping **Busy** and disconnected **Devices**.
- A **Coding session** uses one **Project root** on one **Device**, which may not be the **Caller**.
- A **Device** decides its **Project roots**, its **Allow list** and whether it allows **Model control**; the **Gateway** can only ask.
- A **Coding session** whose **Device** is away can be read but not continued.
