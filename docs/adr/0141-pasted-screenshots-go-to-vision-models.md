# ADR-141: A pasted screenshot reaches a vision model as an image

**Status:** Proposed
**Date:** 2026-12-08

## Context

The owner pasted three screenshots into the Flisk Code composer and each was refused: "Screenshot … is too large
(a message holds 20000 characters)". Attachments were text only (one message string, ceiling 20,000 characters),
so a screenshot either failed the size check or was refused as binary. The app has no way to show a model a
screenshot, which is how most UI bugs are reported.

The providers the app talks to are OpenAI-compatible, and the ones the owner uses (Nexus on Fireworks, OpenCode Go)
serve vision models that take `image_url` content parts, as does flisk-inference's contract for models that support
them.

## Decision

1. The composer accepts `image/png`, `image/jpeg`, `image/webp` and `image/gif` files, at most 4 per message, each up
   to 4 MB of pixels. Anything else is refused with its own reason; the 20,000-character text limit is unchanged and
   does not count image bytes.
2. An image travels as `{ name, mediaType, base64 }` in the message request, beside the text. The transcript row keeps
   only the words plus `Attached image: name`; the bytes live in memory until the provider call is built.
3. The user message reaches the provider as OpenAI vision content: one `text` part, then one `image_url` part per
   image, as a `data:` URL. Messages without images stay plain strings.
4. The token estimate counts each image as 1,000 tokens, not its base64 length, so budgeting never drops a message
   because of bytes it does not send as text.
5. A model without vision answers with the provider's own error. The composer's text says the image is attached; a
   text-only model may describe or ignore it.
6. Claude (this computer) receives the words and a note that images were attached and not passed to it: its session
   is a prompt string, and it cannot be handed image bytes this way.

## Consequences

- Screenshots work on vision models, which is where the owner's provider sits. On flisk-inference, whose request body
  is capped at 64 KB, an image makes the request fail: the default provider is not a vision path.
- Image bytes are never written to the thread file, so a restored thread shows the words and the image name, and a
  follow-up in the restored task no longer carries the pixels.
- The body limit applies before any turn runs; a 4 MB image becomes about 5.3 MB of base64 inside one JSON request,
  which a direct provider request accepts.
- Same-user secrets are not involved: an image is what the person picked, and redaction does not apply to pixels.

## Alternatives considered

- **Save the image into the project and give the model a path.** No model reads a path; only tools could, and none
  reads pixels.
- **Downscale every screenshot first.** Helps the body limit on flisk-inference but cannot get under 64 KB; still
  needs the vision path.
- **Text extraction (OCR) in the app.** A whole dependency and it loses layout, which is the point of a screenshot.
