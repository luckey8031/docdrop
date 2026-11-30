# WhatsApp Business Template Catalogue (Meta Cloud API)

Submit these 5 templates in Meta Business Manager under **UTILITY** category before enabling live WhatsApp delivery.

| Template Name | Category | Variables | Sample Body |
|---|---|---|---|
| `swasthya_booking_confirmed` | UTILITY | `{{1}}` Patient name, `{{2}}` Slot time, `{{3}}` Clinic name | Hello {{1}}, your appointment at {{3}} is confirmed for {{2}}. Reply CANCEL to cancel or STOP to opt out. |
| `swasthya_booking_reminder` | UTILITY | `{{1}}` Patient name, `{{2}}` Slot time, `{{3}}` Arrival QR link | Reminder for {{1}}: your clinic visit is at {{2}}. Show this arrival pass at reception: {{3}} |
| `swasthya_intake_link` | UTILITY | `{{1}}` Patient name, `{{2}}` One-time `/patient?token=...` URL | Hello {{1}}, please share your symptoms before seeing the doctor using your private link: {{2}} |
| `swasthya_visit_summary` | UTILITY | `{{1}}` Patient name, `{{2}}` One-time `/patient?token=...` URL | Hello {{1}}, your doctor-signed visit summary, medicine precautions, and UPI receipt are ready: {{2}} |
| `swasthya_followup_reminder` | UTILITY | `{{1}}` Patient name, `{{2}}` Follow-up date, `{{3}}` Clinic name | Hello {{1}}, your follow-up visit at {{3}} is recommended around {{2}}. Reply STOP to opt out. |

## Inbound Keywords Handled Automatically (`/api/webhooks/whatsapp`)
- `STOP` / `UNSUBSCRIBE`: Records withdrawal of `whatsapp_opt_in` & `call_permission` and immediately cancels scheduled callback jobs.
- `CANCEL`: Marks active pre-booked appointments as `cancelled`.
