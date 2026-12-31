# Limits

## Rate

A live key can send 300 requests a minute, and a test key 30. The limit is for each key, not for each account.

When a key goes over it, Tidepost answers `429` and the header `Retry-After` has the number of seconds to wait. The
requests over the limit are not kept: send them again. A key that goes over the limit for ten minutes in a row is paused
for one hour, and the owner of the account gets an email.

## Size

A request can register up to 100 parcels. The body can have up to 1 MB.

## History

Tidepost keeps the moves of a parcel for 18 months after it is delivered. After that, only the date of delivery stays.
