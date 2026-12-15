# ADR-0001: Record decisions as ADRs

- Status: accepted
- Date: 2026-12-11

## Context

Decisions must live in the repository, next to the code they shape, not in chat threads or memory.

## Decision

Each architecture decision is a numbered file `docs/architecture/adr/NNNN-slug.md`, and numbers are never reused.
A later ADR that changes an earlier one says so in the status lines of both files.

## Consequences

A new dependency or a contract change needs an ADR.
