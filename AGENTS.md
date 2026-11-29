# Afterhours deployment workflow

Run the relevant checks after each fix or improvement. Do not automatically commit or push: commit only when asked, and push only when asked. Never push feature changes just to publish an announcement.

Post a concise update in the bot's configured Discord announcements channel for each completed fix or improvement. Say whether the change is local or deployed. Add release notes and use `npm run announce:update` for a local build so the same announcement can be updated on deployment.
