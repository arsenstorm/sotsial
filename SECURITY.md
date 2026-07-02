# Security Policy

## Reporting a vulnerability

If you believe you have found a security vulnerability in Sotsial, do not
create a public issue, discussion, or pull request.

Use GitHub's private vulnerability reporting flow for this repository:

https://github.com/arsenstorm/sotsial/security

Useful reports include:

- a clear description of the vulnerability and its impact
- steps to reproduce or a proof of concept
- the affected package surface (provider, OAuth flow, publishing), version, or
  commit SHA
- any relevant logs, requests, or responses with access tokens, client
  secrets, and personal data redacted
- the best way to contact you for follow-up questions

Sotsial handles OAuth tokens and client secrets on behalf of its users —
reports involving token leakage, secret exposure in URLs or logs, and CSRF in
the grant/exchange flow are particularly valuable.

## Disclosure

Please do not publicly disclose the issue until it has been investigated and a
fix or mitigation has been coordinated. Responsible disclosures will be
credited when appropriate and requested.
