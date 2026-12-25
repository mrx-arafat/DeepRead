# Share each AI service with the people you choose

Status: VERIFIED
Approved: Yes
Type: Feature
Worktree: No

## Why

The admin has several API services (each with its own key and cost) and several profiles.
Until now "the API Model" was one yes or no for each reader, so whoever had it could use every service and every model on offer.
The admin wants to decide, person by person, which service is shared.

## What it does

1. A service belongs to the admin alone until it is shared.
   A service that was just added is shared with nobody.
2. The unit is one service and one person.
   The **In Ask** switch beside a model stays what it is: whether that model is on offer at all.
3. The admin can share from either side: on the service ("who can use this") or on the person ("what can Mina use").
   Both change the same thing.
4. For each person the page says in words what they get: which model answers them, and which others they may pick in Ask.
5. A reader is told only about models of services shared with them.
   They never see the name of a service or model that is not theirs.

## Which model answers a person

- The usual model, when its service is shared with them.
- Otherwise the first model on offer in the services they have, in the order of the page.
- Nothing, when no shared service has a model on offer that can answer.

The rule is one function, `reachedModels` in `shared/apiReach.ts`.
The server answers by it and the admin page shows it, so the page cannot promise something else.

## How it is kept

- `profiles.json`: a profile gets `aiServices`, a list of service ids.
  Invariant: `aiAccess` holds `openrouter` exactly while `aiServices` is not empty.
  An older DeepRead put back on this data still finds `aiAccess` and works.
- Missing never means "all".
  Only the admin and a library without profiles reach every service.
- `main` is an id that is used again: the next service added after the main one is taken away gets it.
  So a service's grants are dropped when it is removed, when a service is added, and when the main service's address changes.

## Upgrade

Once, at start: a profile that has the API Model but no `aiServices` keeps the service of the usual model, and nothing else.
With no usual model it keeps nothing.
A second start changes nothing, also after the usual model has moved.

## Server contract

- `OpenRouter.within(reach: ServiceReach)` is the only way to offered models, the usual model, a pick and a helper for someone.
  The unscoped `offered`, `usual` and `pick` are gone from the type, so a path that forgets the reader does not compile.
- `AiAccess` gets `services`, and a missing list is an empty one.
- `PUT /api/admin/profiles/:id/services/:service` shares, `DELETE` stops sharing; both answer with the profile (`AdminProfile`).
  404 for a profile or service that is not there, 400 `admin_ai` for the admin's own profile, 409 `service_not_ready` when the service has no model a reader could use.
  Sharing answers a waiting request for the API Model.
- `POST /api/admin/ai-requests/:profile/openrouter/approve` takes `{"services": ["main"]}` and refuses an empty choice with 400 `choose_service`.
- `PATCH /api/admin/profiles/:id` with `ai` that leaves out `openrouter` stops sharing every service, and one that adds it to a profile with no service is refused with 400 `choose_service`.

## Tasks

- [x] Contract: `shared/types.ts`, `shared/apiReach.ts`, `src/api.ts`, `src/admin/sharing.ts` with its test
- [x] Server and its tests
- [x] Admin page: sharing on the service, the list of readers, the profile rows
- [x] Admin page: sharing on the person, the requests; reader-side words; README and ROADMAP
- [x] Checked in a browser with an admin, two readers and three stand-in services

Done: 5, Left: 0
