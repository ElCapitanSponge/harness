---
title: The desktop app is local first, and the gateway keeps a backup per instance
description: Each desktop app instance keeps its settings, folders and conversations in a local SQLite database and syncs it to the gateway, which keeps one backup per instance; a folder opened in the app is never added to the device's saved project folders.
status: proposed
sidebar:
  order: 13
---

# The desktop app is local first, and the gateway keeps a backup per instance

Each desktop app **instance** keeps everything it knows (its settings, the folders it has opened and its conversations) in a **local database**: a SQLite file in the app's data folder, using Node's built-in `node:sqlite` as the gateway does ([ADR 0007](0007-sqlite-on-the-data-volume.md)). The app reads and writes that first, and syncs it to the gateway, which keeps one **backup** per instance, keyed by an instance id and kept apart from the gateway's own state. This is how Claude Code desktop treats a folder: you open it, and it is yours, on your machine.

**Folders.** A folder opened with the system picker is a record in the instance's local database. It is not written to the device's saved project folders (the Devices page setting), so opening a folder changes no settings and the list does not grow. The instance's agent exposes it for the run, with the same limits as any root (read-only folders, tool levels). The Devices page keeps its list for devices that have no desktop app. This replaces what [ADR 0012](0012-the-desktop-app-is-electron-and-runs-the-agent-in-a-child-process.md) says about saving a chosen folder as a project root.

**Why this shape.** Conversations are already append-only numbered events with ids a client can mint (ADR 0007), so an instance syncs by sending the events the gateway has not seen. Each conversation has one writer, its instance, so conversations need no merging. Settings are the open part: one value per key, and which side wins is for the first issue to settle.

**Remote work stays.** Local first is for the folders on the machine the app runs on. Everything that can be done today from the desktop app or the web page stays possible on top of it: starting a coding session on another connected device's folders through the gateway, chatting with any model, and using Claude on a device that has it. A remote session runs on the gateway as it does now (ADR 0003), so its conversation is kept there, and the app lists it beside the instance's own. The command-line tool does the same on any machine: `harness code` on a folder here with the gateway's models, and `harness code -d <device> -r <root>` for a remote one. Whether the command-line tool also gets a local database is not decided.

**What it costs.**

- **The window can no longer just load the gateway's page.** ADR 0012 has the app show the gateway's own interface, which talks to the gateway. A local-first app needs the interface to talk to the local database, so it has to be bundled with the app or served by it. Interface updates then ship with the app, not with the gateway. This is the largest part of the work.
- **A turn still needs the gateway.** It runs the model loop and reaches the models ([ADR 0003](0003-tools-run-on-the-device-the-gateway-runs-the-loop.md)). Offline, the app can read and write what it has, and cannot run a turn.
- **A browser sees an instance's conversations only once they have synced**, and only if the gateway serves backups to browsers at all.
- **The backup holds what the conversations hold**, which can include file contents, so it is private to the owner as the database is.

**Considered.** Leaving everything on the gateway, as today: it works from any browser, but a gateway that is down takes the history with it, and choosing a folder changes device settings. A synced database such as libSQL: not chosen for now, because it needs a native build on every machine, which ADR 0007 avoided; revisit if sync by hand proves hard.
