# ADR-0007: Incident ack accepts the install token

- Status: accepted
- Date: 2026-12-11

## Context

When the user answers or declines a Red Phone call, the phone sends `POST /v1/incidents/{id}/ack` over native HTTP.
The request comes from `IncomingAlarmActivity` and `AlarmActionReceiver` without JS, often while the app is killed.
The API specified a JWT for this route (`routes.ts`: `incidentAck: auth 'jwt'`). A JWT lives 15 minutes, and native
code does not refresh it: refresh with token rotation in two stores (JS SecureStore and EncryptedSharedPreferences)
would desynchronize the session. So almost every ack from a sleeping phone would get a 401, and the server would
record the call as missed.

## Options

1. `incidentAck` accepts the install token, like `POST /v1/devices`. The server checks that the incident is addressed
   to that install.
2. Native JWT refresh: duplicates the JS logic, and refresh-token rotation breaks the JS session.
3. Keep the JWT: the ack almost always gets a 401, and answering or exiting from the alarm does not work unless the
   app is open.

## Decision

Option 1. `packages/shared/src/api/routes.ts` sets `incidentAck.auth = 'install'`. The native `IncidentAck` always
sends `x-install-token`, and `authorization: Bearer` when a JWT is present, so it worked with the server both before
and after the change.

## Consequences

- Contract: `incidentAck` in `routes.ts` moves from `jwt` to `install`. The server accepts the ack only for an
  incident addressed to the wallet that this install signed in with.
- Affected modules: server, native, mobile (the client takes the auth mode from `routes`).
