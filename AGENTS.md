# freeRP development requirements

These product rules apply to every contribution, release and optional module.

1. **Free forever.** Ship every freeRP feature in the open source distribution. No payment checks, premium editions, trial expirations or metered features.
2. **Unlimited users.** No seat quotas, user licensing or per-user charges. Document tested capacity honestly. Permissions protect records independently of licensing.
3. **Self-hosted.** The business controls the database, backups and exports. No required vendor account, remote activation or telemetry. Keep local operation available. External integrations require explicit opt-in.
4. **Modular.** Each company can choose optional workflows. Disabling a workflow stops new work through both the UI and API, preserves history and leaves financial traceability and recovery available.
5. **Auditable.** Every financial posting must link to the originating action. Post all changes atomically. Correct with linked, explained entries and keep originals. Test both balanced amounts and stock. Never represent an unverified name as authenticated.
6. **Accessible.** A small business owner must be able to install, configure, use and recover the app without a consultant. Use plain language, keyboard-accessible controls, labeled fields, helpful errors, guided examples and sensible defaults.

## Before shipping

Read the affected flows in docs/roadmap.md. Check callers, UI, exports, tests, migrations and existing data. Keep private records, credentials and exports outside Git. Test upgrades and recovery on disposable copies. Run node --test and exercise changed screens with fictional data. Use Reverse Engineer Anything for relevant workflow evidence, distinguish observations from inferences and record limitations. Update the public documentation when behavior changes. Keep the release local until the project owner approves publication.
