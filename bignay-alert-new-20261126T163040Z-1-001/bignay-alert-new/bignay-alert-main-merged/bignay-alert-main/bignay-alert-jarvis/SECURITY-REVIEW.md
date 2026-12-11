# Security Review

Scope: authentication and authorization, resident data isolation, incident messaging, responder data, and real-time event delivery in the Node API.

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | HIGH | `server.js` | 118-150, 522, 792 | Unauthenticated WebSocket clients can receive resident identity, GPS, incident, and responder-location broadcasts. | 9/10 |
| 2 | HIGH | `server.js` | 984-1012 | Incident-message endpoints do not verify reporter, assigned-responder, or administrator participation, exposing private conversations and allowing unauthorized messages. | 9/10 |
| 3 | MEDIUM | `server.js` | 1128-1157 | Any authenticated user can retrieve all responders' precise GPS coordinates and contact details. | 9/10 |

No security vulnerabilities were changed as part of this review. The requested commit could not be created because the supplied workspace does not contain a Git repository.
