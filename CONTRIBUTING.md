# Contributing to freeRP

Start with the [six product requirements](AGENTS.md) and [roadmap](docs/roadmap.md). All features are free for every user. A module is optional because a business can choose its workflows.

Run `node server.mjs` with a recent Node.js release (24.2 or later). Set `FREERP_HOME` to an empty test directory and use fictional records. Reproduce the problem, identify the smallest change that fixes it and include a test of both success and failure. Run `node --test` with no dependency install. Exercise changed forms with a keyboard and a small screen.

Describe the workflow, data implications, migration and recovery steps in the change. For a posting change include expected debits, credits, quantities, linked events and invalid cases. Include a source for documented external behavior. Never contribute client data, proprietary application code, credentials, recordings containing private information or unlicensed assets.

## Release checks

1. Run tests on a clean checkout. Verify the sample and empty books independently. Rehearse the upgrade and restore on disposable copies.
2. Review tracked files for private details, third-party notices and unexpected artifacts. Update version, limitations and release notes. Use a local tag for the exact reviewed commit.
3. From the repository root, use `git archive --format=zip --prefix=freeRP/ -o freeRP-VERSION.zip TAG` with the actual version and tag. Extract in an empty folder and run tests there. Record the archive SHA-256. Confirm publication with the owner before distributing anything.
