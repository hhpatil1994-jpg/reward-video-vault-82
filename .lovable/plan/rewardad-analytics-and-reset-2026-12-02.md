# RewardAD analytics and reset

## Goal
Ensure successful understanding checks are stored as verifications, scored at 100%, and reflected immediately in admin analytics. Add an admin-only reset that clears analytics history without changing advertisements or their settings.

## Work
1. Align the event-insert rule with the app's fixed 2-point reward. The current database requires 10 points while the app submits 2, which rejects successful reward events. Preserve existing event rows and advertisement records.
2. Verify completion/verification pairing, pass/fail scores, and dashboard totals. Ensure analytics loading is not truncated and live updates recalculate after new events.
3. Add a visible Successful Verifications metric and a confirmed Reset Metrics action. Protect reset on the server with the authenticated admin role check; clear only ad-view history, then refresh the dashboard.
4. Add focused tests for successful and failed verification counts, scores, and rate calculations, and verify the reset's database target and authorization.

## Technical details
- Reuse the existing `ad_views` event stream and analytics calculation; do not introduce a second score source.
- Implement the reset as a narrowly scoped, role-checked database function that deletes only `public.ad_views` rows.
- Keep the confirmation copy exactly as requested: “Reset all analytics metrics? Advertisements and verification questions will remain intact.”
