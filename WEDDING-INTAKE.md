# Wedding enquiry intake release gate

The Frisk & Swing form writes directly to the existing Love in Motion Notion Lead Desk. It does not use the trial waitlist. The public endpoint sets `Source = Frisk & Swing`; the caller cannot supply its own source. No confirmations or marketing messages are sent.

## Cloudflare production setup

In the `friskandswing` Pages project's **Production** bindings, set the following. Do not add the bindings to Preview, commit values, or paste secrets into chat.

- `WEDDING_NOTION_DATA_SOURCE_ID`: the existing Love in Motion Lead Desk data source ID.
- `WEDDING_NOTION_API_TOKEN`: encrypted; use a dedicated Notion connection with insert permission scoped to that tracker.
- `WEDDING_TURNSTILE_SITE_KEY`: the site key for a managed Turnstile widget allowing `friskandswing.com` and `www.friskandswing.com`.
- `WEDDING_TURNSTILE_SECRET_KEY`: encrypted; the corresponding widget secret.
- `WEDDING_INTAKE_ENABLED`: set to `1` only for launch, after the release checks below. A missing setting disables the endpoint.

## Release checks

1. Confirm the Pages production branch in Cloudflare rather than assuming it is GitHub's default. Prepare a targeted release from the current production tip; don't merge unrelated staging changes.
2. Ensure the Love in Motion Lead Desk optional-date change is live before opening intake. Confirm anonymous `/leads/` is still protected.
3. Verify the existing monitor candidate against a synthetic fixture and isolated state. Update the existing monitor only, preserving its seen state and schedule; do not run a live alert job to test it.
4. `node --test` must pass. Confirm staging still only accepts preset records and live HTML stays unchanged until the production deployment.
5. After enabling production, confirm Cloudflare deploy success, GET readiness on the public domain, and that the real Turnstile widget loads without submitting synthetic PII. Verify the first genuine, authorized enquiry in the Lead Desk and that the existing monitor reports it once. Do not insert synthetic leads into the live tracker.

To stop intake, disable `WEDDING_INTAKE_ENABLED` and redeploy (or roll back the Pages deployment). Existing leads are not deleted by rollback.

## Diagnosing a failed submission

Before an approved retry, start live Functions logs from the production deployment in the Cloudflare dashboard. Filter for `wedding_intake_failure`. The JSON log contains a generated request ID, the failing stage (`turnstile` or `notion`), a reason, and, when available, the upstream HTTP status and an allowlisted error code. Do not share the full request log or payload. A missing event does not prove success: check the browser POST status and the Lead Desk. After a timeout, verify whether a record exists before retrying.
