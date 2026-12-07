Wallet
======

Backend for a wallet: NestJS + Prisma + GraphQL + PostgreSQL. Two stateless
replicas of the app run behind nginx; every rule about money is enforced in
the database, so it holds whichever replica serves a request.

Design decisions and their rationale are in [`DECISIONS.md`](DECISIONS.md).


## Running

Requires Docker with a current Compose plugin (`make up` uses
`--abort-on-container-failure` and `--wait`). Only port 3000 is published.

```bash
make up                    # build and run in the foreground (Ctrl+C to stop)
make up background=yes     # build, run detached, wait until every service is healthy
make down                  # stop and remove containers, images and the database volume
docker compose up --build  # the same without make
```

`make up` starts from an empty database every time (`make down` runs first).

| Service   | What it does                                                         |
|-----------|----------------------------------------------------------------------|
| `db`      | PostgreSQL 19                                                        |
| `migrate` | one-off job: `prisma migrate deploy` (schema + seed), then exits      |
| `app` ×2  | NestJS, starts only after `migrate` succeeded; no published port      |
| `nginx`   | round robin over both replicas on `localhost:3000`, adds `X-Upstream` |

- GraphQL: `POST http://localhost:3000/graphql`. Opened in a browser it shows
  Apollo Sandbox (introspection is enabled by `GRAPHQL_INTROSPECTION=true`
  in `docker-compose.yml`; it is off by default in production).
- Health: `GET http://localhost:3000/health` (checks the database too).
- `X-Upstream` in every response shows which replica answered:

  ```bash
  for i in 1 2 3 4; do curl -s -o /dev/null -D - localhost:3000/health | grep -i x-upstream; done
  ```


## API

```graphql
type Query {
  user(name: String!): User            # exact, case-sensitive; null if absent
}

type User {
  id: Int!
  name: String!
  accounts: [Account!]!
  monthlyStats: [MonthlyStats!]!       # ordered by month, then currency
}

type Account {
  id: Int!
  currency: String!
  balance: Money!                      # completed in − completed out
  available: Money!                    # balance − open outgoing holds
  transactions(statuses: [TransactionStatus!]! = [COMPLETED], first: Int! = 100): [AccountTransaction!]!
}

type AccountTransaction {
  id: Int!
  amount: Money!                       # signed: + came in, − went out
  status: TransactionStatus!
  createdAt: DateTime!
  counterpartyAccountId: Int
  parentId: Int
}

type MonthlyStats {
  month: String!                       # YYYY-MM in UTC
  currency: String!                    # one row per month and currency
  income: Money!
  expense: Money!
  count: Int!
}

type Mutation {
  deposit(input: DepositInput!): Transaction!
  withdraw(input: WithdrawInput!): Transaction!
  transfer(input: TransferInput!): Transaction!
}

input DepositInput  { accountId: Int!, amount: Money!, idempotencyKey: String! }
input WithdrawInput { accountId: Int!, amount: Money!, idempotencyKey: String! }
input TransferInput { fromAccountId: Int!, toAccountId: Int!, amount: Money!, idempotencyKey: String! }
```

`Money` is a decimal **string**: output always has two fraction digits
(`"1012.00"`, `"-19.89"`), input takes up to two (`"10"`, `"10.5"`). A JSON
number is rejected, because it cannot carry cents exactly.

### Mutations

```bash
curl -s localhost:3000/graphql -H 'content-type: application/json' -d '{
  "query": "mutation($i: DepositInput!) { deposit(input: $i) { id accountToId amount status createdAt } }",
  "variables": { "i": { "accountId": 1001, "amount": "25.50", "idempotencyKey": "7f1c2a4e-deposit-1" } }
}'

curl -s localhost:3000/graphql -H 'content-type: application/json' -d '{
  "query": "mutation($i: WithdrawInput!) { withdraw(input: $i) { id accountFromId amount } }",
  "variables": { "i": { "accountId": 1001, "amount": "10", "idempotencyKey": "7f1c2a4e-withdraw-1" } }
}'

curl -s localhost:3000/graphql -H 'content-type: application/json' -d '{
  "query": "mutation($i: TransferInput!) { transfer(input: $i) { id accountFromId accountToId amount } }",
  "variables": { "i": { "fromAccountId": 1001, "toAccountId": 801, "amount": "5.25", "idempotencyKey": "7f1c2a4e-transfer-1" } }
}'
```

Sending the same request again with the same `idempotencyKey` returns the
original transaction and moves no money. Business errors come back with
`errors[0].extensions.code`:

| Code                      | When                                                        |
|---------------------------|-------------------------------------------------------------|
| `ACCOUNT_NOT_FOUND`       | an account id does not exist                                |
| `INSUFFICIENT_FUNDS`      | the amount is more than `available` of the debited account  |
| `CURRENCY_MISMATCH`       | a transfer between accounts in different currencies         |
| `SAME_ACCOUNT`            | a transfer from an account to itself                        |
| `INVALID_AMOUNT`          | amount is zero                                              |
| `INVALID_IDEMPOTENCY_KEY` | key is blank or longer than 255 characters                  |
| `IDEMPOTENCY_KEY_REUSED`  | the key was already used for a different operation          |
| `ACCOUNT_BUSY`            | the debited account stayed busy too long; retry with the same key |
| `BAD_USER_INPUT`          | malformed `Money` (`"1.005"`, `"-1"`, `"abc"`, `1.5`)       |


## Query.user for Alice, Bob and Charlie

The query from the task, run against a fresh `make up` (seed data only).
`transactions` uses its defaults: completed transactions, newest first,
amounts signed relative to the account, so they add up to `balance`.
`monthlyStats` has one row per month **and currency**; the query from the
task does not select `currency`, so the table at the end of this section
shows it. Bob and Charlie were queried the same way, with their names.

```graphql
query {
  user(name: "Alice") {
    name
    accounts {
      currency
      balance
      available
      transactions { amount createdAt }
    }
    monthlyStats {
      month
      income
      expense
      count
    }
  }
}
```

### Alice

```json
{
  "data": {
    "user": {
      "name": "Alice",
      "accounts": [
        {
          "currency": "USD",
          "balance": "5723.68",
          "available": "5423.68",
          "transactions": [
            {
              "amount": "-9.97",
              "createdAt": "2026-12-01T08:00:00.000Z"
            },
            {
              "amount": "500.00",
              "createdAt": "2026-03-20T12:00:00.000Z"
            },
            {
              "amount": "2500.10",
              "createdAt": "2026-03-12T09:00:00.000Z"
            },
            {
              "amount": "-64.50",
              "createdAt": "2026-03-07T10:00:00.000Z"
            },
            {
              "amount": "100.00",
              "createdAt": "2026-02-28T22:00:00.000Z"
            },
            {
              "amount": "-1100.00",
              "createdAt": "2026-02-20T12:00:00.000Z"
            },
            {
              "amount": "75.25",
              "createdAt": "2026-02-15T10:00:00.000Z"
            },
            {
              "amount": "-33.33",
              "createdAt": "2026-02-12T10:00:00.000Z"
            },
            {
              "amount": "-33.33",
              "createdAt": "2026-02-11T10:00:00.000Z"
            },
            {
              "amount": "-33.33",
              "createdAt": "2026-02-10T10:00:00.000Z"
            },
            {
              "amount": "49.99",
              "createdAt": "2026-02-03T11:00:00.000Z"
            },
            {
              "amount": "-12.34",
              "createdAt": "2026-02-01T04:30:00.000Z"
            },
            {
              "amount": "0.30",
              "createdAt": "2026-02-01T00:00:00.000Z"
            },
            {
              "amount": "-20.00",
              "createdAt": "2026-01-31T23:59:59.999Z"
            },
            {
              "amount": "50.00",
              "createdAt": "2026-01-25T11:00:00.000Z"
            },
            {
              "amount": "-199.99",
              "createdAt": "2026-01-20T14:00:00.000Z"
            },
            {
              "amount": "2500.10",
              "createdAt": "2026-01-15T09:00:00.000Z"
            },
            {
              "amount": "-1000.00",
              "createdAt": "2026-01-10T12:00:00.000Z"
            },
            {
              "amount": "-45.67",
              "createdAt": "2026-01-06T03:00:00.000Z"
            },
            {
              "amount": "0.20",
              "createdAt": "2026-01-02T10:05:00.000Z"
            },
            {
              "amount": "0.10",
              "createdAt": "2026-01-02T10:00:00.000Z"
            },
            {
              "amount": "2500.10",
              "createdAt": "2025-12-15T09:00:00.000Z"
            }
          ]
        },
        {
          "currency": "USD",
          "balance": "501.23",
          "available": "301.23",
          "transactions": [
            {
              "amount": "-500.00",
              "createdAt": "2026-03-20T12:00:00.000Z"
            },
            {
              "amount": "1.23",
              "createdAt": "2026-02-01T00:00:01.000Z"
            },
            {
              "amount": "1000.00",
              "createdAt": "2026-01-10T12:00:00.000Z"
            }
          ]
        },
        {
          "currency": "EUR",
          "balance": "972.62",
          "available": "972.62",
          "transactions": [
            {
              "amount": "-0.10",
              "createdAt": "2026-03-26T10:00:00.000Z"
            },
            {
              "amount": "0.70",
              "createdAt": "2026-03-25T10:00:00.000Z"
            },
            {
              "amount": "19.99",
              "createdAt": "2026-03-03T10:00:00.000Z"
            },
            {
              "amount": "-19.99",
              "createdAt": "2026-02-24T10:00:00.000Z"
            },
            {
              "amount": "-19.99",
              "createdAt": "2026-02-23T10:00:00.000Z"
            },
            {
              "amount": "-19.99",
              "createdAt": "2026-02-22T10:00:00.000Z"
            },
            {
              "amount": "1012.00",
              "createdAt": "2026-02-20T12:00:00.000Z"
            }
          ]
        },
        {
          "currency": "GBP",
          "balance": "0.00",
          "available": "0.00",
          "transactions": []
        }
      ],
      "monthlyStats": [
        {
          "month": "2025-12",
          "income": "2500.10",
          "expense": "0.00",
          "count": 1
        },
        {
          "month": "2026-01",
          "income": "2500.40",
          "expense": "215.66",
          "count": 7
        },
        {
          "month": "2026-02",
          "income": "1012.00",
          "expense": "59.97",
          "count": 4
        },
        {
          "month": "2026-02",
          "income": "76.78",
          "expense": "1062.34",
          "count": 10
        },
        {
          "month": "2026-03",
          "income": "0.70",
          "expense": "-19.89",
          "count": 3
        },
        {
          "month": "2026-03",
          "income": "2500.10",
          "expense": "64.50",
          "count": 2
        },
        {
          "month": "2026-12",
          "income": "0.00",
          "expense": "9.97",
          "count": 1
        }
      ]
    }
  }
}
```

### Bob

```json
{
  "data": {
    "user": {
      "name": "Bob",
      "accounts": [
        {
          "currency": "USD",
          "balance": "620.57",
          "available": "560.57",
          "transactions": [
            {
              "amount": "-400.00",
              "createdAt": "2026-04-20T10:00:00.000Z"
            },
            {
              "amount": "400.00",
              "createdAt": "2026-04-05T10:00:00.000Z"
            },
            {
              "amount": "10.00",
              "createdAt": "2026-03-19T10:00:00.000Z"
            },
            {
              "amount": "-0.10",
              "createdAt": "2026-03-17T10:00:00.000Z"
            },
            {
              "amount": "-0.10",
              "createdAt": "2026-03-16T10:00:00.000Z"
            },
            {
              "amount": "-0.10",
              "createdAt": "2026-03-15T10:00:00.000Z"
            },
            {
              "amount": "-400.00",
              "createdAt": "2026-03-10T10:00:00.000Z"
            },
            {
              "amount": "-88.88",
              "createdAt": "2026-03-01T07:59:59.999Z"
            },
            {
              "amount": "-500.00",
              "createdAt": "2026-02-18T12:00:00.000Z"
            },
            {
              "amount": "-75.25",
              "createdAt": "2026-02-15T10:00:00.000Z"
            },
            {
              "amount": "125.00",
              "createdAt": "2026-02-02T10:00:00.000Z"
            },
            {
              "amount": "-250.00",
              "createdAt": "2026-01-20T10:00:00.000Z"
            },
            {
              "amount": "1800.00",
              "createdAt": "2026-01-15T09:00:00.000Z"
            }
          ]
        },
        {
          "currency": "EUR",
          "balance": "309.40",
          "available": "309.40",
          "transactions": [
            {
              "amount": "0.10",
              "createdAt": "2026-03-26T10:00:00.000Z"
            },
            {
              "amount": "-0.70",
              "createdAt": "2026-03-25T10:00:00.000Z"
            },
            {
              "amount": "50.00",
              "createdAt": "2026-03-01T10:00:00.000Z"
            },
            {
              "amount": "-200.00",
              "createdAt": "2026-02-19T10:00:00.000Z"
            },
            {
              "amount": "460.00",
              "createdAt": "2026-02-18T12:00:00.000Z"
            }
          ]
        },
        {
          "currency": "EUR",
          "balance": "150.00",
          "available": "116.67",
          "transactions": [
            {
              "amount": "-50.00",
              "createdAt": "2026-03-01T10:00:00.000Z"
            },
            {
              "amount": "200.00",
              "createdAt": "2026-02-19T10:00:00.000Z"
            }
          ]
        }
      ],
      "monthlyStats": [
        {
          "month": "2026-01",
          "income": "1800.00",
          "expense": "250.00",
          "count": 2
        },
        {
          "month": "2026-02",
          "income": "460.00",
          "expense": "0.00",
          "count": 1
        },
        {
          "month": "2026-02",
          "income": "125.00",
          "expense": "575.25",
          "count": 3
        },
        {
          "month": "2026-03",
          "income": "0.10",
          "expense": "0.70",
          "count": 2
        },
        {
          "month": "2026-03",
          "income": "10.00",
          "expense": "489.18",
          "count": 6
        },
        {
          "month": "2026-04",
          "income": "0.00",
          "expense": "0.00",
          "count": 2
        }
      ]
    }
  }
}
```

### Charlie

```json
{
  "data": {
    "user": {
      "name": "Charlie",
      "accounts": [
        {
          "currency": "USD",
          "balance": "1047.23",
          "available": "1047.23",
          "transactions": [
            {
              "amount": "120.00",
              "createdAt": "2026-03-02T10:00:00.000Z"
            },
            {
              "amount": "-120.00",
              "createdAt": "2026-02-06T10:00:00.000Z"
            },
            {
              "amount": "-125.00",
              "createdAt": "2026-02-02T10:00:00.000Z"
            },
            {
              "amount": "-77.77",
              "createdAt": "2026-01-22T10:00:00.000Z"
            },
            {
              "amount": "250.00",
              "createdAt": "2026-01-20T10:00:00.000Z"
            },
            {
              "amount": "1000.00",
              "createdAt": "2026-01-01T01:00:00.000Z"
            }
          ]
        },
        {
          "currency": "GBP",
          "balance": "0.00",
          "available": "0.00",
          "transactions": []
        }
      ],
      "monthlyStats": [
        {
          "month": "2026-01",
          "income": "1250.00",
          "expense": "77.77",
          "count": 3
        },
        {
          "month": "2026-02",
          "income": "0.00",
          "expense": "245.00",
          "count": 2
        },
        {
          "month": "2026-03",
          "income": "0.00",
          "expense": "-120.00",
          "count": 1
        }
      ]
    }
  }
}
```

### Monthly stats with currency

| User | month | currency | income | expense | count |
|------|-------|----------|-------:|--------:|------:|
| Alice | 2025-12 | USD | 2500.10 | 0.00 | 1 |
| Alice | 2026-01 | USD | 2500.40 | 215.66 | 7 |
| Alice | 2026-02 | EUR | 1012.00 | 59.97 | 4 |
| Alice | 2026-02 | USD | 76.78 | 1062.34 | 10 |
| Alice | 2026-03 | EUR | 0.70 | -19.89 | 3 |
| Alice | 2026-03 | USD | 2500.10 | 64.50 | 2 |
| Alice | 2026-12 | USD | 0.00 | 9.97 | 1 |
| Bob | 2026-01 | USD | 1800.00 | 250.00 | 2 |
| Bob | 2026-02 | EUR | 460.00 | 0.00 | 1 |
| Bob | 2026-02 | USD | 125.00 | 575.25 | 3 |
| Bob | 2026-03 | EUR | 0.10 | 0.70 | 2 |
| Bob | 2026-03 | USD | 10.00 | 489.18 | 6 |
| Bob | 2026-04 | USD | 0.00 | 0.00 | 2 |
| Charlie | 2026-01 | USD | 1250.00 | 77.77 | 3 |
| Charlie | 2026-02 | USD | 0.00 | 245.00 | 2 |
| Charlie | 2026-03 | USD | 0.00 | -120.00 | 1 |


## Tests

```bash
npm ci
npm test                         # unit tests (money parsing and formatting)
make up background=yes
npm run test:e2e                 # end-to-end over HTTP against localhost:3000
npm run lint && npm run typecheck
```

End-to-end tests (`test/e2e`) run against the whole stack through nginx:
balances and monthly stats of the seed, error codes, idempotent retries, 20
parallel withdrawals racing for one balance, opposite transfers between two
accounts, and a check that answers come from both replicas. They never change
the accounts of Alice, Bob and Charlie and can be run repeatedly
(`WALLET_URL` points them elsewhere).


## Repository

Created from `hopeinframeworks/template-319` with "Use this template", not
as a fork, with the SHA-256 hash algorithm (public preview on GitHub). The
template itself is a SHA-256 repository, and Git cannot move objects between
repositories with different hash algorithms. The REST endpoint behind
`gh repo create --template` has no hash algorithm parameter: a repository
created that way gets SHA-1 and is never filled from this template, so the
algorithm was chosen in the web form.
