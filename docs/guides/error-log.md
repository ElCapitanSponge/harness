---
title: The error log
description: What the gateway keeps of what went wrong, the Errors page, and how it is kept safe
sidebar:
  order: 45
---

# The error log

A failed turn leaves one error in its conversation, and that is all the conversation shows. The **error log** keeps more, in the gateway's database, so there is something to go on when a problem is not in front of you.

## What is kept

A row is written wherever an error is shown in a conversation, and whenever the gateway answers a request with a server error (a `5xx`). A request the caller got wrong (a wrong key, a bad body, an unknown device) is not kept, so a wrong key cannot fill the log.

Each row has:

- the **source**: `session` (a turn failed), `routing` (something went wrong getting ready: starting a skill, choosing a model, reading the project), `device` (a request to a device failed) or `gateway` (any other request);
- the time, and the conversation, device, model and tool when there is one;
- the message, and some detail: the step, the status and the stack.

A row outlives its conversation, as the usage ledger does.

## What is not kept

Keys and tokens are removed before anything is stored: bearer tokens, well-known key prefixes, values after names such as `api_key`, `token` or `password`, and the gateway's own key wherever it appears. Messages and detail are cut to a fixed length. File contents and whole prompts are never stored.

It keeps the last 30 days, or the newest 5,000 rows, whichever is fewer.

## The Errors page

**Errors** in the sidebar (`/manage/errors`) lists the newest first. Narrow it by source, device and time. Open one to read its message and detail, to open its conversation, to show only that conversation's errors, or to **Copy as markdown** and paste it into an issue or a chat. On a phone, the one you open replaces the list, with a button back. The desktop app shows the same page.

## The API

`GET /errors` returns `{ errors, next? }`. See the [HTTP API](../reference/http-api.md#errors). It needs the key, like every route.

Until there are users, anyone with the key sees every error ([users and sign-in](https://github.com/ElCapitanSponge/harness/issues/48)).
