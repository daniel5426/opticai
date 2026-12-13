# Operations And Integrations Current

Last Updated: 2026-12-14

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
