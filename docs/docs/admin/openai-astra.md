---
title: GPT-6.3 Astra
---

# GPT-6.3 Astra

In **AI Settings**, add an OpenAI provider with access to `gpt-6.3-astra`.
Select **GPT-6.3 Astra** for a chat tier and save it. A dedicated tier lets
members choose when to use the model. Existing tier assignments stay in place.

## Persistent reasoning (beta)

Choose **Persistent** under **Reasoning effort** for that tier. Use a task
with a clear stopping condition, such as checking a schedule against a list
of constraints. The model can spend more tokens and cost more than with
a fixed effort. Choose **Medium** to return to a fixed effort.

OpenAI gives the task a 24-hour deadline. Bee Flow keeps the request in the
foreground. Keep the chat connected. Stopping the response, closing the
connection, deployment timeouts, token limits or tool-round limits can end
the task earlier. There is no background job to resume.

Bee Flow sends the hosted clock and preserves the deadline across tool
rounds. Persistent and video requests use the Responses API with
`store: false`, even when ordinary responses use server-side storage.

## Analyze an MP4 in direct chat

Select the Astra tier, attach a short MP4 and ask a specific question, such
as “When does the price change on screen, and what are the two prices?”
The usual attachment limits apply. Keep all files together under 14 MB.
Video works with either fixed or persistent reasoning.

Hosted video requires the global OpenAI endpoint and a turn without an active
Privacy Shield. When these conditions are unmet, the attachment is marked
unreadable. Bee Flow never switches endpoints to process the clip.

OpenAI receives the original video via its Files API. Bee Flow requests
deletion when the chat response closes and sets a 24-hour expiration in case
cleanup fails. Normal Bee Flow attachment storage still applies. Attach the
video again for a later question. OpenAI bills for the frames and audio read.

See OpenAI's guides to [persistent reasoning](https://developers.openai.com/api/docs/guides/persistent-reasoning)
and [video understanding](https://developers.openai.com/api/docs/guides/tools-video-understanding).
