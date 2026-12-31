# Operations And Integrations Current

Last Updated: 2026-12-31

## Clinic workflows in v1.0.122

The orders list, client orders tab and exports accept the full order number and any combination of paid, partially paid and unpaid. Orders without a positive bill have no payment state. Tab follows the right eye, left eye and combined measurements in orders. Passing through combined PD preserves unequal eye values.

The app uses in-app confirmations to keep typing available in Windows. New appointments require a date and time. A new referral follows its saved ID during navigation. Long lookup lists can open above the field. Delete clears an editable single-line text field, while Backspace still removes one character.

## v1.0.121 (2026-12-29)

Server image uploads prefer `SUPABASE_SERVICE_ROLE_KEY` and fall back to `SUPABASE_KEY`. A public key alone cannot upload to the private bucket without an applicable policy.

The desktop app reloads a crashed renderer up to three times in five minutes before offering to reload or close in the last active app language. Hebrew is the fallback. Two graphics crashes in one run disable hardware acceleration on launches for the next week. The local `logs/desktop.log` records event codes, process types, exit reasons and run metadata. The crash handlers omit exception text, stacks and process names.

## Summary
The core operational surface combines clinic workflows with desktop-only integration helpers.

## Operational Domains
- Scheduling and dashboard
  - Appointments, calendar views, drag/resize workflows and [Google calendar synchronization](../references/google-oauth.md).
  - Confirmed and arrived are independent nullable answers. Calendar switches save each answer individually. Related form saves submit only deliberately changed answers.
- Orders and referrals
  - Order and referral detail pages, structured component data APIs, DOCX export for orders
- Files
  - File CRUD plus backend download URL support
- Settings
  - Clinic settings, profile, company data, email settings, lookup tables, user admin
  - The clinic's glasses type lookup supplies the order selector. Built-in types keep stable codes, and custom options store their names in the existing prescription field. Removing a lookup option affects future choices. Existing orders keep their stored value.

## Integration Surfaces
- Google OAuth and Google Calendar
- SMTP email reminders and campaign email sending
- SMS campaign sending
- WhatsApp connection/webhook on the backend
- AI assistant endpoints and AI sidebar generation flows
- Auto-updater and app version checks

## Current Risks
- SMS service in the renderer is still a dummy implementation.
- Email and campaign execution rely on real config correctness and need launch validation.
- Google OAuth/calendar flows depend on Electron callbacks and packaged desktop behavior.
- AI assistant and campaigns are broad, higher-risk surfaces compared with core clinic CRUD.
- Updater/install confidence is especially important because next week’s release is Windows-first.
