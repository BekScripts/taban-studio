---
type: how-to
title: Run Taban Studio on the home server
---

# Run Taban Studio on the home server

Set up the server from nothing, back it up, prove the backup restores, and keep
it up to date. Why it is built this way is in
[ADR 0023](../adr/0023-home-server-hosting.md) and, for its own machine on the
tailnet, [ADR 0024](../adr/0024-own-tailnet-machine.md); what each
`make server-…` command does is in
[Commands](../reference/commands.md#on-the-home-server).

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

### See what is already in use

Your other project's app, the *other app* below, is reached over Tailscale on port
8080, and nothing here may disturb it. Taban Studio takes no port on the server:
it joins the tailnet as a machine of its own, `taban`, and answers there, so it
shares no cookies with anything on the server. **Nothing in it listens on 8080 on
the server.** The 8080 in `deploy/compose.yaml` belongs to the auth gateway,
inside a private Docker network of its own.

```bash
sudo ss -tlnp
sudo tailscale serve status
```

Save what these print: you compare with it later, to see that nothing changed.

**Never run `tailscale serve reset` or `tailscale funnel reset` on the server.**
Each removes every Serve and Funnel setting on it, the other app's too. Taban
Studio uses none of the server's own Tailscale settings: no step here runs a
`tailscale serve` command on the server at all.

### See whether the server routes for others

A server can pass traffic on for the rest of the tailnet: as a *subnet router*,
to devices at home without Tailscale, or as an *exit node*, to the internet.
Docker can stop that. When it turns forwarding on itself, it also makes the
firewall drop whatever else is forwarded.

```bash
sudo tailscale debug prefs | grep -A 6 '"AdvertiseRoutes"'
```

- `null` or `[]`: it routes nothing. Go on to part 2.
- `0.0.0.0/0` and `::/0`: it offers itself as an exit node.
- Any other address, such as `192.168.1.0/24`: it is a subnet router.

If it routes anything, do both of these now. Docker starts the moment it is
installed, so the setting must be there first.

1. Save the firewall's policy, to compare with later:

    ```bash
    sudo iptables -S FORWARD | head -1
    sudo ip6tables -S FORWARD | head -1
    ```

2. Tell Docker to leave that policy alone. The setting needs Docker 28 or newer,
   which part 3 installs.

    ```bash
    sudo install -d -m 0755 /etc/docker
    sudo cat /etc/docker/daemon.json
    ```

    It should say `No such file or directory`. If it shows a file, add the setting
    to that one by hand. Otherwise:

    ```bash
    sudo tee /etc/docker/daemon.json <<'EOF'
    {
      "ip-forward-no-drop": true
    }
    EOF
    ```

**Check:** `python3 -m json.tool /etc/docker/daemon.json` prints the setting, not
an error. Docker doesn't start with a broken file.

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

### Limit who reaches Taban Studio

Taban Studio's machine, `taban`, carries a *tag*, `tag:taban`. A tag belongs to
the tailnet rather than to a person, so the access rules name it, and the
server's own rules, the other app's included, stay as they are.

1. Find the server's Tailscale address, on the server: `tailscale ip -4`.
2. In the admin console, open **Access controls**, copy the whole policy, and
   save the copy somewhere outside this repository.
3. Add these to the policy. If a section exists already, add the lines to it:

    ```json
    "tagOwners": {
      "tag:taban": ["<your Tailscale login>"]
    },
    "hosts": {
      "taban-server": "<the server's Tailscale address>"
    },
    "grants": [
      // Taban Studio: its own machine, on 443 only
      {
        "src": ["<your Tailscale login>"],
        "dst": ["tag:taban"],
        "ip": ["tcp:443"]
      },
      // SSH to the server
      {
        "src": ["<your Tailscale login>"],
        "dst": ["taban-server"],
        "ip": ["tcp:22"]
      }
    ],
    "tests": [
      {
        "src": "<your Tailscale login>",
        "accept": ["tag:taban:443", "taban-server:22"]
      }
    ]
    ```

    Add each person on the team to the first grant's `src`, with a test of their
    own.

4. Save. Tailscale runs the tests, and refuses the policy if one fails.

No grant has `tag:taban` as its source, so once the allow-all rule below is gone,
Taban Studio's machine can reach nothing on the tailnet.

**What the allow-all rule means.** A new tailnet has a rule that lets everything
reach everything: a grant or an ACL whose source and destination are both `*`.
**While that rule stays, every device in the tailnet can reach the server, on
every port that listens, and the grant above limits nothing.** `ufw` doesn't
help: Tailscale lets tailnet traffic in ahead of it. What protects the team app
then is its sign-in, and what protects SSH is your key.

Removing the rule is your decision, because your other project may rely on it.
When you're ready:

1. Add a grant for the other app, named in a comment, and a test that keeps it
   reachable. Do this while the allow-all rule is still there. With port 8080 as
   the example:

    ```json
    "grants": [
      // <The other app's name>
      {
        "src": ["<who uses it: a Tailscale login>"],
        "dst": ["taban-server"],
        "ip": ["tcp:8080"]
      }
    ],
    "tests": [
      // <The other app's name> must stay reachable
      {
        "src": "<the same login>",
        "accept": ["taban-server:8080"]
      }
    ]
    ```

    Add a login to `src`, and a test, for each person who uses it.
2. Add a grant for anything else that relies on the tailnet: another port of the
   other app, or a device that the server itself connects to. If the server routes
   (part 1), its routes need one too, with `"ip": ["*"]`: `"dst"` is the address
   range for a subnet router, and `"autogroup:internet"` for an exit node.
3. Delete the allow-all rule and save. If the grant for 8080 is missing or wrong,
   the test fails and Tailscale refuses the policy, so the other app stays
   reachable.
4. Add `"deny": ["tag:taban:80", "taban-server:631"]` to Taban Studio's test
   above, and a test that its machine reaches nothing:
   `{"src": "tag:taban", "deny": ["taban-server:22", "taban-server:8080"]}`. They
   can only pass once the rule is gone, so they also tell you if it comes back.
5. Open the other app from each device that uses it. If something is missing, put
   back the policy you saved.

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

The first prints a greeting, the second `enabled`. Then open your other app on
port 8080 from the laptop: Docker adds its own firewall rules.

**If the server routes for others** (part 1), check that it still does:

1. The policies are the ones you saved in part 1:

    ```bash
    sudo iptables -S FORWARD | head -1
    sudo ip6tables -S FORWARD | head -1
    ```

2. Use the route from a phone with Tailscale on and Wi-Fi off. For a subnet
   router, open a device at home by its home address, such as the internet router's
   own page. For an exit node, choose the server as the exit node and open any web
   page.

If a route stopped working, read `/etc/docker/daemon.json` again. If the setting
is there, a restart of Docker doesn't undo a policy that is already set: put back
the one you saved, for example `sudo iptables -P FORWARD ACCEPT`.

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

1. Taban Studio's machine's name, `taban`, and your tailnet's name become
   **public**, in the certificate logs anyone can search. If `taban` says more than
   you want, choose another name now and use it for `TAILSCALE_HOSTNAME` below.
2. In the admin console open **DNS**. Turn on **MagicDNS** if it is off, then
   **HTTPS Certificates → Enable HTTPS**.
3. On the same page, note the **Tailnet DNS name**: `<tailnet>.ts.net`.

### Make the key that joins the tailnet

Taban Studio's machine joins the tailnet once, with an *auth key*. After that it
signs itself in, after a reboot too.

1. In the admin console open **Settings → Keys → Generate auth key**.
2. Set: a description, `taban`; **Reusable** off; **Expiration** 1 day;
   **Ephemeral** off; **Tags** on, with `tag:taban`; and **Pre-approved** on, if it
   is offered.
3. Generate, and copy the key. Don't save it anywhere: part 5 asks for it, and it
   is no use after that. If a day passes first, make another.

### Write the settings

```bash
sudo install -d -m 0700 /etc/taban-studio
cd /opt/taban-studio
sudo install -m 0600 .env.server.example /etc/taban-studio/server.env
sudo nano /etc/taban-studio/server.env
```

Set `STUDIO_ORIGIN=https://taban.<tailnet>.ts.net`, with no slash at the end. If
you chose another name in part 4, put it in place of `taban` there and in
`TAILSCALE_HOSTNAME`. Leave `HEALTHCHECK_URL` empty for now.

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

The first asks for the auth key from part 4: paste it. The last asks for a new
password of at least 12 characters. Make it in the password manager and keep it
there.

**Check:** `sudo make server-status` shows six services, each `running` and
`healthy`. The `tailnet` line says `taban.<tailnet>.ts.net, serving the team app
on 443, Funnel off`. The last line says the backups are `not set up`.

### Check it on the tailnet

`make stack-check` can't join a tailnet, so this is where the way in is proven.

1. In the admin console, **Machines** shows `taban`, with the tag `tag:taban`
   and **Expiry disabled**. If it is called `taban-1`, an old machine has the
   name: remove that one, then rename this one `taban` from its `⋯` menu.
2. On the laptop, open `https://taban.<tailnet>.ts.net` and sign in. The first
   visit can take a few seconds, while the certificate is made.
3. On your phone, with Tailscale off, the same address must not open.
4. `sudo make server-status` passes. Its `tailnet` line reads the machine's own
   Tailscale Serve settings: it fails unless they pass everything to the team app,
   on 443 only, with Funnel off.
5. On the server, `sudo ss -ltnp | grep docker` prints nothing: no container
   publishes a port. `sudo tailscale serve status` prints just what you saved in
   part 1.
6. Your other app still opens on port 8080, from the laptop.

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
in, and on the server `sudo make server-status`, in `/opt/taban-studio`, passes:
all six services healthy, and the `tailnet` line as in part 5. Your other app opens on port 8080. If the server routes for
others, do that check from part 3 again: Docker and Tailscale have now both started
afresh.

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

The updates that add publishing and preview links are two of these: their
database changes (`0004` and `0005`) can't be undone, so going back past either
always needs that backup.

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

1. In the admin console, remove the old `taban` machine, so the new one can
   have its name. If the old server was stolen, or might start again, shut it
   out: remove the server from the tailnet too, and in IAM deactivate its access
   key and make a new one. Save the new one in the password manager.
2. Do parts 1 to 4. Part 4 makes a new auth key.
3. Fill in `/etc/taban-studio/backup.env` from the password manager, as in part 6.
   Don't make a new bucket or a new password.
4. Instead of part 5:

    ```bash
    sudo make server-secrets
    sudo make server-restore
    ```

    The secrets are new, and `server-secrets` asks for the auth key. The
    restore gives the database the new passwords.
5. Do the checks in part 5, under *Check it on the tailnet*, then parts 8 and 9.

**Check:** sign in with the password you had. Everyone has to sign in again once.

## Other things you may need

| To | Run |
| --- | --- |
| Give someone a new password, and sign them out everywhere within the hour | `sudo make server-user-password EMAIL=<address>` |
| See what a service logged | `sudo docker logs --tail 100 taban-studio-<service>-1` |
| Stop everything, and keep the data | `sudo make server-down` |
| Start it again | `sudo make server-up` |
| Take it off the tailnet | `sudo make server-down`, or remove the `taban` machine in the admin console. Never a `tailscale` command on the server |
| Join the tailnet again, after its machine was removed | Make an auth key as in part 4, `sudo make server-tailnet-key`, then `sudo rm -r /var/lib/taban-studio/tailscale` and `sudo make server-up` |

Nothing emails a password reset: an admin sets a new password with the first
command.
