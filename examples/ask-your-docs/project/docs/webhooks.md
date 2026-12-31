# Webhooks

Tidepost can call your server when a parcel moves, so you do not have to ask.

## Receive a call

Give the address in **Settings → Webhooks**. Tidepost sends a `POST` with the parcel and its new state. Answer with any
`2xx` in up to 10 seconds. Do slow work after you answer.

## When your server does not answer

Tidepost tries again after 1 minute, 10 minutes, 1 hour and 6 hours. After the fourth try it gives up on that call,
and the move is still in `GET /v2/parcels/{id}`. An address that fails for three days in a row is turned off.

## Check that a call is from Tidepost

Each call has the header `Tidepost-Signature`: an HMAC SHA-256 of the body, made with the secret of the webhook.
Compute the same value and compare the two. Refuse the call when they differ.