# SJN Mail

Webmail for mail.sjn.bd: several mailboxes in one sign-in, profile pictures, drafts, attachments and search.
It reads and sends through the Stalwart mail server that `mailserver.sh` installs. It keeps no mail of its own.

    bash webmail/install.sh            # install or update, on the VPS as root
    bash webmail/install.sh uninstall  # put the old webmail back on mail.sjn.bd

To change the app: edit `server/` or `web/`, then `npm ci && npm run build`, and commit `dist/` too.

Passwords of linked mailboxes are encrypted with a key made from the main mailbox's password.
If the main password changes, the linked mailboxes ask for their passwords once more.
Data is in `/opt/sjnmail/data`. It is private: never copy it into this repository.
