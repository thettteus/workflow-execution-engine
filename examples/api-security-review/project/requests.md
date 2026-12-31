# Recorded requests

Recorded on the test server with the test accounts. Account 12 is the shop Nordic Mugs. Account 31 is the shop Blue Kite.

## 1. Status

```http
GET /v2/status

200 OK
{ "up": true }
```

## 2. Parcel 7001

```http
GET /v2/parcels/7001
Authorization: Bearer <key of account 12>

200 OK
{ "id": 7001, "account": 12, "carrier": "dhl", "to": { "name": "Ana Example", "street": "1 Sample Street" } }
```

## 3. Parcel 7002

```http
GET /v2/parcels/7002
Authorization: Bearer <key of account 12>

200 OK
{ "id": 7002, "account": 31, "carrier": "ups", "to": { "name": "Leo Example", "street": "9 Sample Avenue" } }
```

## 4. Webhook 88

```http
GET /v2/webhooks/88
Authorization: Bearer <key of account 12>

404 Not Found
{ "error": "There is no such webhook in this account." }
```

## 5. Parcels of a carrier

```http
GET /v2/parcels?carrier=nobody
Authorization: Bearer <key of account 12>

400 Bad Request
{ "error": "The carrier is not known." }
```

## 6. Change the account

```http
PATCH /v2/account
Authorization: Bearer <key of account 12>
{ "name": "Nordic Mugs", "plan": "business" }

200 OK
{ "id": 12, "name": "Nordic Mugs", "email": "hello@nordicmugs.example", "plan": "business" }
```

## 7. Accounts

```http
GET /v2/internal/accounts

200 OK
[ { "id": 12, "name": "Nordic Mugs", "email": "hello@nordicmugs.example" }, { "id": 31, "name": "Blue Kite", "email": "team@bluekite.example" } ]
```
