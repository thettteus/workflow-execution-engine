# API Security Review

Give it the description of your API and some recorded requests. It says where one account can reach the data of another,
what is open without a key, and which fields the API accepts and should not. It reads two files and sends nothing to the
API.

```text
Read API      ─┐   ┌→ Check access ─┐
               ├──→┤                ├→ Verify → Report
Read requests ─┘   └→ Check data   ─┘
```

- **Check access** (AI) writes, for each recorded request, whose key was used and whose data came back. Only then does it
  say if something is wrong.
- **Check data** (AI) writes the fields each request sent and the ones the description accepts, and compares them.
- **Verify** (AI) did not write the findings. It compares what the API allows with what the answer shows, and drops a
  finding when the two agree.
- **Report** (AI) writes a text for a ticket: what is wrong, how to correct it, and a test that fails until you do. It runs
  only when a flaw was confirmed.

This is a review, not a penetration test. It finds only what the two files show, so an API without findings here can still
have flaws.

## Try it in the app

1. Choose **Browse templates → API Security Review**. You get a copy with the API of Tidepost, a product that does not
   exist, and seven recorded requests.
2. Click **Run** and choose a model. It only reads files, so nothing asks for approval. These are the flaws in the example:

   | Request | Flaw |
   | --- | --- |
   | `GET /parcels/7002` | The key of account 12 reads a parcel of account 31 |
   | `PATCH /account` | It accepts `plan`, which the description does not have, so a shop changes its plan without paying |
   | `GET /internal/accounts` | The list for the support team opens without a key |

   The other four are fine. `GET /webhooks/88` refuses the wrong account, and `GET /status` is public on purpose.

## Use your own API

1. Record requests on a test server that is yours, with two test accounts. Use the key of one to ask for the data of the
   other, send a field the description does not have, and leave the key out once.
2. Write them in a file as in [requests.md](project/requests.md). Take out real keys and personal data: the two files go
   to the model you choose.
3. Change `workspaceRoot` in `wee.yaml` to the folder of the two files, and give their names in the inputs.

## Terminal

```sh
wee run examples/api-security-review/workflow.yaml --model provider:model
```

The budget stops a run at $0.10, 80,000 tokens or ten minutes.

## What a small model does with it

Runs of 2026-12-28 with `Qwen3-4B-4bit` on a laptop, about one minute each, with the instructions of this version:

| Requests | Runs | Result |
| --- | --- | --- |
| The example, with three flaws | 5 | **Two of three each time**, and no false alarm. It wrote that the list of accounts came back without a key, and still called it fine |
| A copy where the three are corrected | 3 | Right each time: nothing found, and the run ends before the report |

A model of this size is not enough to say that an API is safe. Read what `check-access` wrote about each request, which
was right in these runs, and use a larger model for your own API.

## Measuring it

- **Compare:** `verify-findings.verdict`
- **Label source:** a person who reads each recorded request, or a test on the server. For the example, the table above
- **Trigger:** the `requests` input
