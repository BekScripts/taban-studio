---
type: how-to
title: Run Taban Studio on the home server
---

# Run Taban Studio on the home server

Set up the server from nothing, back it up, prove the backup restores, and keep
it up to date. Why it is built this way is in
[ADR 0023](../adr/0023-home-server-hosting.md); what each `make server-…`
command does is in [Commands](../reference/commands.md#on-the-home-server).

Do the parts in order. Each step says how to check it worked: don't go on until
it did. Plan on an afternoon, sitting where you can reach the server's own
keyboard and screen until part 3 is done.

You need:

- the server, running Ubuntu 26.04 with Tailscale, and an account on it that
  can use `sudo`;
- your laptop, on the same tailnet, with an SSH key that already signs you in to
  the server;
- your password manager;
- an AWS account, and a free [healthchecks.io](https://healthchecks.io) account;
- the Mac with this repository and Docker Desktop, for part 7.

Words in `<angle brackets>` are yours to fill in. Never write the real server
name, tailnet name or any key into this repository.

## 1. Check the machine

On the server:

```bash
dpkg --print-architecture
```

It must say `amd64`. If it says anything else, stop and tell the orchestrator:
nothing here has been tried on that.

Then check the version and the room left:

```bash
. /etc/os-release && echo "$PRETTY_NAME"
df -h /
```

It should be Ubuntu 26.04 with at least 40 GB available.

## 2. Decide who can reach the server

Tailscale is the only way in, so whoever is on the tailnet comes first.

### See who and what is on the tailnet

Open the [Tailscale admin console](https://login.tailscale.com/admin) and go
through these pages. On each, remove everyone and everything that isn't yours.

1. **Users**: everyone listed, and every invitation still open. Your former
   partner's account goes here: open its `⋯` menu and remove it.
2. **Machines**: every device. Check the owner and when it was last seen.
   Remove any you don't recognise, any that belonged to someone you removed, and
   any you no longer have.
3. **Machines**, filtered to shared ones: devices shared *into* your tailnet,
   and devices of yours shared *with* someone else. Stop any share you don't
   need, and above all any share of the server.
4. **Settings → Keys**: auth keys and API tokens let a new device or program in
   without you. Revoke any you don't use.

**Check:** reload **Users** and **Machines**. Every line is yours, and you can say
what each device is.

If your other project uses one of these devices or keys, find that out before
you remove it.

### Limit who reaches the server

1. Find the server's Tailscale address, on the server: `tailscale ip -4`.
2. In the admin console, open **Access controls**, copy the whole policy, and
   save the copy somewhere outside this repository.
3. Add these to the policy. If a section exists already, add the line to it:

    ```json
    "hosts": {
      "taban-server": "<the server's Tailscale address>"
    },
    "grants": [
      {
        "src": ["<your Tailscale login>"],
        "dst": ["taban-server"],
        "ip": ["tcp:443", "tcp:22"]
      }
    ],
    "tests": [
      {
        "src": "<your Tailscale login>",
        "accept": ["taban-server:443", "taban-server:22"]
      }
    ]
    ```

4. Save. Tailscale runs the tests, and refuses the policy if one fails.

**What the allow-all rule means.** A new tailnet has a rule that lets everything
reach everything: a grant or an ACL whose source and destination are both `*`.
**While that rule stays, every device in the tailnet can reach the server, on
every port that listens, and the grant above limits nothing.** `ufw` doesn't
help: Tailscale lets tailnet traffic in ahead of it. What protects the team app
then is its sign-in, and what protects SSH is your key.

Removing the rule is your decision, because your other project may rely on it.
When you're ready:

1. list what the other project needs to reach, and add a grant for each;
2. delete the allow-all rule;
3. add `"deny": ["taban-server:3100", "taban-server:631"]` to the test above. It
   can only pass once the rule is gone, so it also tells you if it comes back;
4. check that the other project still works.

**Check:** `ssh <server>` still signs you in from the laptop.

## 3. Prepare the server

### Install Docker

From Docker's own repository: not the snap, and not Ubuntu's `docker.io`.

```bash
sudo apt update
sudo apt install ca-certificates curl git make
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: resolute
Components: stable
Architectures: amd64
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker containerd
```

Don't add yourself to the `docker` group: whoever is in it is root without a
password. Every command here uses `sudo` instead.

**Check:**

```bash
sudo docker run --rm hello-world
systemctl is-enabled docker
```

The first prints a greeting, the second `enabled`. Then check that your other
project still works: Docker adds its own firewall rules.

### Keep Docker up to date

`unattended-upgrades` ignores Docker's repository until it is told. When it
updates Docker, the containers stop for a moment and come back by themselves.

```bash
sudo tee /etc/apt/apt.conf.d/52taban-docker <<'EOF'
Unattended-Upgrade::Allowed-Origins { "Docker:${distro_codename}"; };
EOF
```

**Check:** the list includes `o=Docker,a=resolute`.

```bash
sudo unattended-upgrade --dry-run --debug 2>&1 | grep -i 'allowed origins'
```

Tailscale isn't in that list, because your other project depends on it. Update
it when it suits both: `sudo apt update && sudo apt install --only-upgrade tailscale`.

### Stop the server falling asleep

This is a desktop install, and GNOME suspends an idle computer.

```bash
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
```

**Check:** `systemctl is-enabled suspend.target` says `masked`. To undo it, use
`unmask` in the same command.

### Allow SSH with keys only

1. See who can sign in with a key now, and delete any line that isn't yours:

    ```bash
    sudo sh -c 'tail -n +1 /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys'
    ```

    A former partner's key here still works after they leave the tailnet, if they
    can reach the server some other way.

2. Turn passwords off:

    ```bash
    sudo tee /etc/ssh/sshd_config.d/00-keys-only.conf <<'EOF'
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    PermitRootLogin no
    EOF
    sudo sshd -t && sudo systemctl reload ssh
    ```

    If your other project signs in to this server as root or with a password,
    change that first.

**Check:** keep this session open, and use a second terminal on the laptop.

```bash
ssh <server> true && echo "the key works"
ssh -o PubkeyAuthentication=no <server>
```

The first prints its message. The second must end in
`Permission denied (publickey)`. If the key doesn't work, delete the file you
just made, in the session that is still open, and reload `ssh` again.

### Allow SSH only through Tailscale

1. Let SSH in from the tailnet:

    ```bash
    sudo ufw allow in on tailscale0 to any port 22 proto tcp
    ```

2. If you also want it from your home network, add that:

    ```bash
    sudo ufw allow from <192.168.1.0/24> to any port 22 proto tcp
    ```

3. From the laptop, sign in through the server's *Tailscale* address:
   `ssh <you>@<the server's Tailscale address>`. **Don't go on until this works.**
4. Remove the rules that let everyone in. List them, then delete each one that
   says `22` and `Anywhere` without `on tailscale0`, highest number first:

    ```bash
    sudo ufw status numbered
    sudo ufw delete <number>
    ```

**Check:** sign in over Tailscale again, in a new terminal. If you can't, use the
server's own keyboard: `sudo ufw allow 22/tcp`.

### Turn off what you don't use (optional)

- `cups-browsed` looks for network printers. Without it, printers you already
  added still work: `sudo systemctl disable --now cups-browsed.service`
- Avahi announces the server on your home network and finds `.local` names. Leave
  it on if anything reaches the server as `<name>.local`:
  `sudo systemctl disable --now avahi-daemon.socket avahi-daemon.service`

## 4. Get the code and fill in the settings

### Clone the repository

The server gets a key of its own that can read this one repository and nothing
else.

```bash
sudo ssh-keygen -t ed25519 -N '' -C taban-server -f /root/.ssh/taban-studio-deploy
sudo cat /root/.ssh/taban-studio-deploy.pub
```

On GitHub, open the repository's **Settings → Deploy keys → Add deploy key** and
paste that line. Leave **Allow write access** off. Then:

```bash
sudo sh -c 'umask 022 && git clone \
  -c core.sshCommand="ssh -i /root/.ssh/taban-studio-deploy -o IdentitiesOnly=yes" \
  git@github.com:BekScripts/taban-studio.git /opt/taban-studio'
```

The first time, `ssh` shows GitHub's fingerprint. Compare it with
[the ones GitHub publishes](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints)
before you answer `yes`.

The folder must be `/opt/taban-studio` and belong to root: the timers run what is
in it as root.

**Check:** `sudo git -C /opt/taban-studio status` says `nothing to commit`.

### Turn on HTTPS names

1. The server's name and your tailnet's name become **public**, in the
   certificate logs anyone can search. If the server's name says something it
   shouldn't, rename it under **Machines** first, but only if your other project
   doesn't use the old name.
2. In the admin console open **DNS**. Turn on **MagicDNS** if it is off, then
   **HTTPS Certificates → Enable HTTPS**.
3. Find the server's full name:

    ```bash
    tailscale status --json | grep -m1 DNSName
    ```

    Leave off the dot at the end: `<machine>.<tailnet>.ts.net`.

### Write the settings

```bash
sudo install -d -m 0700 /etc/taban-studio
cd /opt/taban-studio
sudo install -m 0600 .env.server.example /etc/taban-studio/server.env
sudo nano /etc/taban-studio/server.env
```

Set `STUDIO_ORIGIN=https://<machine>.<tailnet>.ts.net`, with no slash at the end.
Leave `HEALTHCHECK_URL` empty for now.

**Check:** `sudo ls -l /etc/taban-studio/server.env` starts with `-rw-------`.

## 5. Start it

From `/opt/taban-studio`, one at a time. The first takes several minutes: it
builds the image.

```bash
sudo make server-secrets
sudo make server-migrate
sudo make server-up
sudo make server-user-add EMAIL=<your address> ROLE=admin
```

The last asks for a new password of at least 12 characters. Make it in the
password manager and keep it there.

**Check:** `sudo make server-status` shows five services, each `running` and
`healthy`. The last line says the backups are `not set up`.

### Put it on the tailnet

```bash
sudo tailscale serve --bg --https=443 http://127.0.0.1:3100
```

**Check:**

1. `tailscale serve status` shows your address with `(tailnet only)`. If it
   mentions Funnel, stop: `sudo tailscale funnel reset`. Funnel puts it on the
   internet.
2. On the laptop, open `https://<machine>.<tailnet>.ts.net` and sign in. The
   first visit can take a few seconds, while the certificate is made.
3. On your phone, with Tailscale off, the same address must not open.
4. On the server, `sudo ss -ltnp | grep docker` shows one line, and its address
   is `127.0.0.1:3100`.

## 6. Back it up

### Make the bucket

In the AWS console, under **S3 → Create bucket**:

1. Pick a region near you, and a name that doesn't mention clients.
2. Leave **Block all public access** on.
3. Turn **Bucket Versioning** on.
4. After it exists, under **Management → Create lifecycle rule**: name it, apply it
   to all objects, and choose
    - **Permanently delete noncurrent versions of objects**, after 30 days;
    - **Delete expired object delete markers or incomplete multipart uploads**:
      both, incomplete uploads after 7 days.

A backup deleted by mistake, or by someone who broke into the server, can be
brought back for 30 days. That is how long you have to notice.

**Check:** the bucket's **Permissions** tab says public access is blocked, and
**Properties** says versioning is enabled.

### Make a user that can use only that bucket

Under **IAM → Users → Create user**, without console access. Give it this inline
policy and nothing else, with your bucket's name in both places:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": "arn:aws:s3:::<bucket>"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::<bucket>/*"
    }
  ]
}
```

Don't add `s3:DeleteObjectVersion` or anything about versioning or lifecycle:
without them, the server can't destroy the 30 days of history. Then, under
**Security credentials**, create an access key for an application running outside
AWS.

### Put the keys in the password manager, first

**Do this before the first backup.** If the server dies, these four values are the
only way back to the data. Save them as one entry:

| Name | Value |
| --- | --- |
| `RESTIC_REPOSITORY` | `s3:s3.<region>.amazonaws.com/<bucket>` |
| `RESTIC_PASSWORD` | a new one from the password manager: 40 letters and digits |
| `AWS_ACCESS_KEY_ID` | from the last step |
| `AWS_SECRET_ACCESS_KEY` | from the last step |

Nobody can recover `RESTIC_PASSWORD`. Without it the backups can't be read.

Then copy them **from the password manager** to the server:

```bash
sudo install -m 0600 .env.backup.example /etc/taban-studio/backup.env
sudo nano /etc/taban-studio/backup.env
```

### Take the first backup

```bash
sudo make server-backup-init
sudo make server-backup
```

**Check:** `sudo make server-backups` lists one backup, and the last line of
`sudo make server-status` gives its age.

## 7. Prove it restores

A backup counts once it has been restored. Do both tests, before any real client
goes in.

### On the server

```bash
sudo make server-restore-test
```

It backs up, restores into a second, separate copy with its own passwords, signs
in there as you, compares every client, site and version with the real ones, and
deletes the copy.

**Check:** it ends with `The restore works`.

### On the Mac, from the password manager alone

This stands for the day the server is gone. Copy no file from the server, and
open only the password manager. With Docker Desktop running, in this repository on
the Mac:

```bash
make stack-restore-from-s3
```

It asks for the four values, then for your Taban Studio address and password.

**Check:** it says the backup is restored and names your clients. Then it deletes
the copy and the keys from the Mac.

If it fails, the entry in the password manager is wrong or incomplete. Fix it and
run the test again: until it passes, there is no backup.

## 8. Back up every night, and hear about it when it stops

1. On healthchecks.io, add a check: period **1 day**, grace time **2 hours**.
   Under **Integrations**, make sure it emails you. It is only told that a backup
   worked or failed, never what is in it.
2. Copy its ping URL into `HEALTHCHECK_URL` in the server's settings:
   `sudo nano /etc/taban-studio/server.env`.
3. Install the timers:

    ```bash
    sudo make server-timers
    ```

    Backups run at about 03:30 every night. On Sundays at about 05:00 old ones are
    thinned out, to 14 daily, 8 weekly and 12 monthly, and the rest are checked.

**Check:**

1. `systemctl list-timers 'taban-studio-*'` shows two timers with a next time.
2. Run tonight's backup now, exactly as the timer will:

    ```bash
    sudo systemctl start taban-studio-backup.service
    journalctl -u taban-studio-backup.service -n 20
    ```

    The journal ends with `Backed up`, and the check on healthchecks.io turns
    green.
3. Prove the alarm reaches you. From the laptop:
   `curl https://hc-ping.com/<your check>/fail`. An email arrives within a few
   minutes. Then run the backup service again, and the check is green again.

## 9. Restart the server

Do it once on purpose, so a power cut holds no surprise. Tell whoever uses your
other project first.

```bash
sudo reboot
```

Wait three minutes, and touch nothing on the server itself.

**Check:** from the laptop, `ssh <server>` works, the team app opens and signs you
in, and on the server `sudo make server-status`, in `/opt/taban-studio`, shows all
five services healthy.

## Update it

When a new version is merged:

```bash
cd /opt/taban-studio
sudo make server-update REF=main
```

`REF` can also be a tag or a commit. It backs up, switches to that version, builds
it, changes the database if needed, starts everything and waits until all of it is
healthy. If the backup fails, nothing is changed.

**Check:** it ends with `Every service is healthy`, and you can sign in.

Each update leaves its images behind. Now and then, list them and remove all but
the current and the previous version's:

```bash
sudo docker image ls 'taban-studio-*'
sudo docker image rm taban-studio-api:<old tag> taban-studio-studio:<old tag>
```

### Hear about security fixes

On GitHub, once: **Settings → Advanced Security → Dependabot alerts → Enable**. A
security release of Next.js should be on the server within days. The images from
other projects are refreshed about once a month, on the Mac: `make stack-digests`,
then `make stack-check`, a pull request, and `server-update` once it is merged.

## If an update breaks something

```bash
sudo make server-rollback
```

This goes back to the version before the update. What was saved since stays.

If it says the version before doesn't start, the update had changed the database,
and that can't be undone. The message then gives the command that puts back the
backup taken just before the update. **Everything saved after that backup is
lost**, so first ask whether fixing the new version is quicker.

**Check:** `sudo make server-status`, and sign in.

## Put back a backup

```bash
sudo make server-backups
sudo make server-restore SNAPSHOT=<id>
```

Without `SNAPSHOT` it takes the newest. It asks you to type `replace`, and backs up
what is there now before it replaces it, so you can change your mind.

If the database is so broken that it can't be backed up, add `WITHOUT_BACKUP=1`.
What is there now is then gone for good.

**Check:** sign in. Everyone keeps their password, but may have to sign in again.

## If the server is gone

On the new server:

1. If the old server was stolen, or might start again, shut it out: remove it from
   the tailnet, and in IAM deactivate its access key and make a new one. Save the
   new one in the password manager.
2. Do parts 1 to 4.
3. Fill in `/etc/taban-studio/backup.env` from the password manager, as in part 6.
   Don't make a new bucket or a new password.
4. Instead of part 5:

    ```bash
    sudo make server-secrets
    sudo make server-restore
    ```

    The secrets are new. The restore gives the database the new passwords.
5. Run the `tailscale serve` command from part 5, then parts 8 and 9.

**Check:** sign in with the password you had. Everyone has to sign in again once.

## Other things you may need

| To | Run |
| --- | --- |
| Give someone a new password, and sign them out everywhere within the hour | `sudo make server-user-password EMAIL=<address>` |
| See what a service logged | `sudo docker logs --tail 100 taban-studio-<service>-1` |
| Stop everything, and keep the data | `sudo make server-down` |
| Start it again | `sudo make server-up` |
| Take it off the tailnet | `sudo tailscale serve --https=443 off` |

Nothing emails a password reset: an admin sets a new password with the first
command.
