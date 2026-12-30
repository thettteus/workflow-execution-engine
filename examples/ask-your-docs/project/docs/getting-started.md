# Getting started with the Tidepost API

Tidepost follows parcels. You register a tracking number once, and Tidepost tells you each time the parcel moves.

## Get a key

Open **Settings → API keys** and choose **New key**. A test key starts with `test_` and a live key with `live_`.
Tidepost shows a key only once. When you lose one, make another and delete the old one.

## Register a parcel

Send the tracking number and the carrier:

```http
POST /v2/parcels
Authorization: Bearer live_...

{ "carrier": "postnl", "number": "3SABC1234567" }
```

The answer has an `id`. Use it to read the parcel later, with `GET /v2/parcels/{id}`.

## Try it without a real parcel

With a test key, the number `TEST-DELIVERED` moves through every state in one minute.
