# Security and private reports

freeRP is a local preview. Use fictional records on a trusted computer. Keep it on the loopback address. Do not forward its port, expose it to a network or run it on a shared computer. Local programs and other users on this computer may be able to access the records.

Keep the data directory, setup code, temporary passphrases, backups and exports private. The local owner controls all companies and can change approval rules. Give each person a unique login. Never expose the server through a tunnel. The preview uses loopback HTTP. It has no TLS, second factor, external identity provider or independent security review. Browser cookies on the same host can be shared across ports. Use only trusted local software.

The design draws on the OWASP guides to [password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), [sessions](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) and [authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html). Passphrases use salted scrypt (N=65536, r=8, p=2). Sessions stay in memory and expire on restart, after 30 minutes of inactivity or after eight hours. Changing a passphrase ends earlier sessions. Signing out, account suspension and password resets cannot recall an exported file or information already displayed.

If you find a security issue, report it directly and privately to the person who supplied the build. Include the version, affected feature, impact and minimal steps with invented data. Do not post a public issue or send a real database, personal data, credentials or backup. A public distribution needs a maintained private reporting channel before launch.

Maintainers should acknowledge the report privately, verify it on an isolated copy, add a regression test, document affected versions and coordinate the fix and upgrade guidance with the reporter.
