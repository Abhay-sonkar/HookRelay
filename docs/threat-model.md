# Threat model: SSRF and tenant isolation

## Covered
- URL checks at creation and at every attempt (https, port, IP literals, internal names).
- Every resolved address is checked by the socket's own DNS lookup, which stops DNS rebinding.
- Redirects are not followed.
- Every id-based query filters by the tenant taken from the API key.

## Gaps
- No network egress firewall; these are application checks only.
- IP range list is best effort and not independently reviewed.
- A public proxy or service that forwards to internal hosts is not detected.
- Only event ingestion is rate limited, in process memory. All API keys of a tenant have full rights.
- ALLOW_PRIVATE_DESTINATIONS=true disables the guard (refused when NODE_ENV=production).
