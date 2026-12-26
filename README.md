# legogi-site

Public pages for the [L'egogi](https://play.google.com/store/apps/details?id=com.grittydude.legogi) app, served with GitHub Pages:

- `/` — landing page
- `/privacy/` — privacy policy (linked from Google Play and the app)
- `/app/notices.json` — announcements, update notices and feature switches, read by the app about once a day. **Changes here reach every user.** Edit it on the admin page.
- `/admin/` — private admin page for the file above. The page is public but does nothing without a GitHub key for this repo. Its rules (`admin/rules.js`) must match the app's `notices.dart`. Never add outside scripts to any page on `grittydude.github.io`: they'd share the admin page's address, and could read a key as it's typed or filled in.

Keep the privacy policy in step with the app; see the "Update these before new features launch" table in the Play Console answers doc.
