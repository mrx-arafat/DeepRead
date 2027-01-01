# Host DeepRead on your own server

This guide puts DeepRead on a Linux server at its own web address, such as `https://read.example.com`.
When it is done, the people you read with open that address in any browser, tap their profile, and type their code.
Nobody installs anything, and there is no key link to pass around.

It is written for a plain Linux server (a VPS or a computer at home) that you reach over SSH.
Any hosting panel that can run a Node.js app behind a reverse proxy works too: the settings and the pitfalls are the same.

If DeepRead only needs to reach your own phone now and then, you do not need a server: see [Read on your phone](../README.md#read-on-your-phone).

## Contents

1. [What you need](#what-you-need)
2. [How the pieces fit](#how-the-pieces-fit)
3. [Install Node.js and get DeepRead](#1-install-nodejs-and-get-deepread)
4. [Install and build](#2-install-and-build)
5. [Write the settings](#3-write-the-settings)
6. [Run it as a service](#4-run-it-as-a-service)
7. [Put it on the web with HTTPS](#5-put-it-on-the-web-with-https)
8. [Cloudflare in front (recommended)](#6-cloudflare-in-front-recommended)
9. [Sign in and invite people](#7-sign-in-and-invite-people)
10. [AI helpers on a server](#8-ai-helpers-on-a-server)
    - [A voice box for the natural voice](#a-voice-box-for-the-natural-voice)
    - [A hearing box for speaking](#a-hearing-box-for-speaking)
11. [Backups](#9-backups)
12. [Updating](#10-updating)
13. [Troubleshooting](#troubleshooting)
14. [What is public, and what is not](#what-is-public-and-what-is-not)

## What you need

| Thing | Why |
| --- | --- |
| A Linux server with SSH access and `sudo` | Ubuntu 22.04 or 24.04 and Debian 12 are what these steps use. Other distributions work with their own package commands. |
| 1 GB of memory or more, plus swap | DeepRead itself uses about 100 to 200 MB. Building it takes more for a minute; on 1 GB, add swap (see [Troubleshooting](#the-build-is-killed-or-runs-out-of-memory)). |
| Disk space for the books | Each book keeps its PDF, its text and its cover. Plan for about twice the size of the PDFs, or keep the books in [Cloudflare R2](../README.md#keep-your-books-in-cloudflare-r2) instead. |
| A domain name | A name such as `read.example.com`, with a DNS `A` record pointing to the server's IP address. HTTPS needs a name; a bare IP address will not do. |
| Node.js 24 or newer, and git | Node.js 24 is what DeepRead is built and tested on. 22.18 also starts; anything older fails at once. |
| Ports 80 and 443 open | For HTTPS. DeepRead's own port (8787) stays closed: it only listens on the server itself. |

## How the pieces fit

```text
Browser ──https──▶ (Cloudflare, optional) ──▶ Caddy or nginx on :443 ──http──▶ DeepRead on 127.0.0.1:8787
                                                                                 │
                                                                                 ├─ data/  (books, unless kept in R2)
                                                                                 └─ .env   (your settings)
```

DeepRead never faces the internet directly.
A reverse proxy (Caddy or nginx) takes the HTTPS connection and passes it on.
DeepRead checks that each request is for the address you configured and comes from its own pages, then asks for the profile's code.

## 1. Install Node.js and get DeepRead

Connect to the server over SSH, then install Node.js 24 and git.
On Ubuntu or Debian, the NodeSource packages are the simplest way:

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs git
node -v
```

`node -v` should print `v24` or newer.

Make a user of its own for DeepRead, so it cannot touch anything else on the server, and download DeepRead into its folder:

```bash
sudo useradd --system --create-home --home-dir /srv/deepread --shell /usr/sbin/nologin deepread
sudo -u deepread git clone https://github.com/mrx-arafat/DeepRead.git /srv/deepread/app
```

Every later command that touches DeepRead's files runs as that user, with `sudo -u deepread`.
If you run them as yourself or as root instead, the service cannot write its own files later.

## 2. Install and build

```bash
cd /srv/deepread/app
sudo -u deepread -H npx --yes pnpm@11 install --frozen-lockfile --prod
sudo -u deepread -H npx --yes pnpm@11 build
```

- `npx --yes pnpm@11` runs the package manager DeepRead uses without installing it for the whole server.
  If pnpm 11 is already installed, plain `pnpm` works the same.
- `--frozen-lockfile` installs exactly the versions DeepRead was tested with.
- `--prod` leaves out the tools only developers need, which saves several hundred megabytes.
- The build writes the web app into `dist/`.
  It ends with a line like `✓ built in 3.21s`.

## 3. Write the settings

DeepRead reads its settings from a file named `.env` in its folder.
Create it, readable only by the DeepRead user, because it holds your passkey and any API keys:

```bash
sudo -u deepread touch /srv/deepread/app/.env
sudo chmod 600 /srv/deepread/app/.env
sudo -u deepread nano /srv/deepread/app/.env
```

Start with this, putting your own values in place of the `<...>` parts:

```bash
NODE_ENV=production
DEEPREAD_PUBLIC_URL=https://read.example.com
DEEPREAD_API_PORT=8787

ADMIN_PASSKEY=<a long passphrase, 12 characters or more>
ADMIN_NAME=<your name>

DEEPREAD_STORAGE=local
DEEPREAD_STORAGE_LIMIT=8GB
```

| Setting | What it does |
| --- | --- |
| `NODE_ENV=production` | Serves the built web app from `dist/`. Without it, the server answers only `/api`, and the address shows `404 Not Found`. |
| `DEEPREAD_PUBLIC_URL` | The address people type, with `https://` and nothing after the name. DeepRead answers browsers only at this exact address. Change it if you move DeepRead to another name. |
| `DEEPREAD_API_PORT` | The port DeepRead listens on, on the server itself only. 8787 if not set. Your proxy must point to the same number. |
| `ADMIN_PASSKEY` | Turns profiles on, and is the admin's own code. It opens every profile, so with `DEEPREAD_PUBLIC_URL` set DeepRead refuses to start unless it is at least 12 characters long. Several unrelated words make a good one. Changing it later signs everyone out. |
| `ADMIN_NAME` | The admin profile's name the first time DeepRead starts. You can rename it later. |
| `DEEPREAD_STORAGE` | `local` keeps the books in `data/` next to DeepRead. `r2` keeps them in a Cloudflare R2 bucket; see [.env.example](../.env.example) for the R2 lines. |
| `DEEPREAD_STORAGE_LIMIT` | The most space all the books together may take. Uploads past it are refused. Leave it empty for no limit. |
| `DEEPREAD_DATA_DIR` | Optional. Where the `data` folder is. `./data` inside DeepRead's folder if not set. |
| `DEEPREAD_ENCRYPTION_KEY` | Optional. Encrypts the books and notes at rest. Read its warning in [.env.example](../.env.example) first: losing the key loses the books. At the first start with the key, DeepRead encrypts `profiles.json` and writes `profiles-encrypted` to the data folder; from then on it refuses to start on an unencrypted `profiles.json`. If you put back an unencrypted copy yourself, delete that file and start again. |
| `DEEPREAD_REMOTE_KEY` | Optional. The key that lets a device in through a tunnel such as `pnpm phone` (which makes one for you). It must be at least 24 characters or DeepRead will not start; 5 wrong keys in a row lock a device out for 5 minutes, doubling each time. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OPENROUTER_DAILY_LIMIT`, `OPENROUTER_BASE_URL` | Optional. The AI helper for readers, on OpenRouter or any OpenAI-compatible API; see [AI helpers on a server](#8-ai-helpers-on-a-server). |

[.env.example](../.env.example) explains every setting in more detail.

## 4. Run it as a service

A service starts DeepRead when the server boots, and restarts it if it ever stops.
Create the file `/etc/systemd/system/deepread.service`:

```bash
sudo nano /etc/systemd/system/deepread.service
```

```ini
[Unit]
Description=DeepRead
After=network-online.target
Wants=network-online.target

[Service]
User=deepread
Group=deepread
WorkingDirectory=/srv/deepread/app
ExecStart=/usr/bin/node server/index.ts
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

`/usr/bin/node` is where the NodeSource package puts Node.js.
If you installed it another way, use what `command -v node` prints instead.

Start it, and make it start at every boot:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now deepread
sudo journalctl -u deepread -n 20 --no-pager
```

The log should end with lines like these:

```text
DeepRead API listening on http://127.0.0.1:8787 (data: /srv/deepread/app/data)
Settings from .env.
Published at https://read.example.com: anyone can open it there, and each profile's code guards its books.
Books are kept in the data folder, up to 8 GB.
Profiles are on: 1 profile.
```

If it says `DeepRead could not start.` instead, the rest of that line names the setting to fix.

Check that it answers on the server itself:

```bash
curl http://127.0.0.1:8787/api/health
```

It should print `{"ok":true}`.

<details>
<summary><b>Using PM2 instead of systemd</b></summary>

If your server already runs Node.js apps with PM2, run DeepRead the same way, as the `deepread` user:

```bash
cd /srv/deepread/app
sudo -u deepread -H pm2 start server/index.ts --name deepread --interpreter node
sudo -u deepread -H pm2 save
sudo env PATH=$PATH pm2 startup systemd -u deepread --hp /srv/deepread
```

DeepRead loads `.env` itself, so PM2 needs no extra settings.

</details>

## 5. Put it on the web with HTTPS

Pick one proxy.
Caddy is the shorter path because it gets and renews the HTTPS certificate on its own.
nginx is the usual choice when the server already runs it.

Both must do three things, or DeepRead misbehaves in ways that are hard to trace:

- **Keep the `Host` the browser sent.** DeepRead compares it with `DEEPREAD_PUBLIC_URL` and refuses any other.
- **Not hold back streamed answers.** Explanations arrive word by word; a proxy that buffers them shows nothing until the end, or cuts them off.
- **Accept large uploads.** A PDF may be up to 300 MB.

### Option A: Caddy

Install Caddy by following [its instructions for your system](https://caddyserver.com/docs/install), then replace `/etc/caddy/Caddyfile` with:

```caddyfile
read.example.com {
	request_body {
		max_size 310MB
	}
	reverse_proxy 127.0.0.1:8787 {
		flush_interval -1
	}
}
```

```bash
sudo systemctl reload caddy
```

Caddy keeps the `Host` by default, and gets a certificate the first time someone opens the address.

### Option B: nginx with Let's Encrypt

```bash
sudo apt-get install -y nginx certbot python3-certbot-nginx
sudo nano /etc/nginx/sites-available/deepread
```

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name read.example.com;

    # A PDF may be up to 300 MB; nginx refuses anything over 1 MB unless told otherwise.
    client_max_body_size 310m;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        # DeepRead checks this against DEEPREAD_PUBLIC_URL.
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        # Explanations are streamed: pass every word on as it comes.
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}
```

Turn it on, then let certbot add HTTPS and the redirect from `http://`:

```bash
sudo ln -s /etc/nginx/sites-available/deepread /etc/nginx/sites-enabled/deepread
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d read.example.com --redirect
```

certbot renews the certificate on its own.

### Firewall

Open only SSH and the web ports.
Never open DeepRead's own port: it listens on the server only, and must stay behind the proxy.

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80,443/tcp
sudo ufw enable
```

Open `https://read.example.com`.
You should see **Who's reading?** with the admin's profile.

## 6. Cloudflare in front (recommended)

DeepRead slows down guessing a profile's code with two counts:

- **Per visitor:** after 5 wrong codes in a row, that profile is locked for that visitor for 5 minutes, doubling with each further lock up to a day.
  DeepRead tells visitors apart by the address in the `cf-connecting-ip` header, which Cloudflare's edge sets.
- **Per profile, all visitors together:** after 10 wrong codes from any visitors, the profile is closed to every visitor for 1 minute, doubling with each further lock up to an hour.
  The right code clears this count.
  Requests that arrive with no `cf-connecting-ip` (the server computer itself, or everyone behind a proxy that does not set it) are left out of this count; their own per-visitor count still applies to them.

What that means for you:

- **With Cloudflare in front**, each visitor has their own count, so a stranger guessing codes locks out only themselves, until they have sent 10 wrong codes.
  After that, a stranger who keeps guessing can keep your profile closed to everyone, you included, for up to an hour at a time.
  Readers who are already signed in stay signed in, and you can always sign in on the server computer itself.
- **Without Cloudflare**, any visitor can put any address they like in `cf-connecting-ip`, so per-visitor counts cannot be trusted.
  The per-profile count still holds: whatever addresses they claim, a guesser gets at most 10 tries per lock, so after a few locks no more than about 10 an hour.
  Visitors who send no such header share one per-visitor count, so a stranger typing wrong codes for your profile can lock you out too, for a while.
- At 10 guesses an hour, a 6-digit code holds for months, not forever: a guesser who keeps going for 6 weeks has about a 1 in 100 chance.
  If DeepRead is open to the internet, give profiles longer codes, or a mix of letters and digits.

To put Cloudflare in front:

1. Add your domain to Cloudflare and point the name to the server's IP with the proxy on (the orange cloud).
2. In **SSL/TLS**, choose **Full (strict)**.
   The Let's Encrypt certificate from step 5 works for it, or use a Cloudflare origin certificate.
3. **Let only Cloudflare reach the server.**
   Otherwise someone can skip Cloudflare, connect to the server's IP directly, and pretend to be a new visitor with every guess.
   For nginx, write Cloudflare's address list into a file and include it in the `server` block that listens on 443:

   ```bash
   { for ip in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do echo "allow $ip;"; done; echo "deny all;"; } \
     | sudo tee /etc/nginx/snippets/cloudflare-only.conf
   ```

   ```nginx
   server {
       listen 443 ssl;
       server_name read.example.com;
       include snippets/cloudflare-only.conf;
       # ... the rest as before
   }
   ```

   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

   Cloudflare's list changes rarely; run the first command again every few months.
   With Caddy, a firewall rule that accepts ports 80 and 443 only from those addresses does the same.
4. Cloudflare's free plan accepts uploads up to 100 MB each.
   A larger PDF fails with `413` before it reaches DeepRead; see [Troubleshooting](#uploads-fail-or-stop-at-a-certain-size).

## 7. Sign in and invite people

1. Open `https://read.example.com`, choose the admin's profile, and type your `ADMIN_PASSKEY`.
2. Open **Admin** from the profile menu (or go to `/admin`).
3. Add a profile for each person, with a name and a code of at least 6 characters.
   You can also choose which AI helper each of them may use.
4. Send each person two things: the address, and their own code.

They open the address, tap their profile, and type their code.
Their sign-in lasts 30 days on that device.
[Read together](../README.md#read-together-profiles-and-sharing) explains profiles and sharing books in full.

## 8. AI helpers on a server

DeepRead explains words and passages with an AI helper, and on a server one choice stands out.

- **An OpenRouter API key** (recommended on a server).
  Make a key at [openrouter.ai/keys](https://openrouter.ai/keys), pick a model, and set `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` in `.env`, or on the admin page.
  `OPENROUTER_DAILY_LIMIT` caps how many requests each reader may make in a day (100 if not set), so a shared server cannot run up your bill; the admin page can give one reader a limit of their own.
  It does not have to be OpenRouter: set `OPENROUTER_BASE_URL` to any OpenAI-compatible API, such as OpenAI, DeepSeek or Groq, or add it with **Add a service** under **AI services** on the admin page.
  The admin page can hold several services and models at once, and a reader can put one question to more than one of them; the daily limit counts them together (see [More services and models](../README.md#more-services-and-models)).
- **A free model on a computer of your own**, through [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai).
  Add it with **Add a service** (`http://127.0.0.1:11434/v1` for Ollama on the DeepRead server itself), add its model, and no key or bill is involved.
  A small server will be slow with a large model; a translation model such as TranslateGemma 4B wants about 3 GB of free memory.
- **Claude Code or Codex.**
  These run on the server under the `deepread` user's own sign-in, and every reader you give them to uses that one account.
  Install one as that user and sign in once, for example `sudo -u deepread -H claude`, and check that the account's terms allow sharing it.

Reading, listening and notes work without any helper.
So does **chapter translation** (each paragraph shown in the reader's language under it): without AI it uses Microsoft Translator or Google Translate's free public services, which need no key, and it keeps every translated paragraph with the book.
A reader the admin allows AI translation gets a better one, from the AI the admin chose for it (the usual helper until they choose): it reads the book around each paragraph, so it knows who is speaking to whom, and a chapter takes up to a few minutes, and the first paragraphs show after ten to twenty seconds (about half a minute for the first chapter of a book, which also makes the book's notes) while the rest follow.
With a model of an API service, each question to it counts as one request against the reader's daily limit.
A batch of paragraphs (about 4,000 characters, or about 1,500 for the first batch of a chapter) is one, and a second question for paragraphs that failed the checks is another.
The first chapter translated in a book also makes the book's translator's notes, one or two more requests, once.
The admin turns it on or off for readers on the admin page, under **Chapter translation**, and chooses whether AI, the free services, or AI with the services behind it (Automatic, the default) translate, which AI does it, and for which readers.
AI translation is off for every reader until the admin turns it on for them.
Kept translations count towards the books' storage limit, in the book owner's space also when a reader the book is shared with asks for them; when the books are full, the reader still sees the translation, but it is not kept and is made again next time.

### A voice box for the natural voice

Without one, the **Natural** read-aloud voice runs on each reader's own device: it downloads a 326 MB model once per browser and needs a recent computer.
With a voice box, the voice runs on a machine you choose, every reader gets it at once on any device, and their phone only plays small MP3s, about 0.4 MB a minute.
DeepRead keeps each sentence it gets with the book, so a sentence is made once and every reader after that is sent the kept one.

The voice box is [`server/voice-box.ts`](../server/voice-box.ts), run from [`voice-box/Dockerfile`](../voice-box/Dockerfile).
Give it a machine of its own with several free cores: it uses about 1.5 GB of memory.
It works with 8 threads, or with as many as the machine has cores when that is fewer, and makes one sentence at a time.
How fast it is depends on how many cores are free when it reads.
On 24 cores shared with other work (30 Dec 2026), a sentence of 100 letters (5.6 s of speech) took 2.5 to 3.4 s and one of 300 letters (17.8 s) took 6 to 10 s at a load average of 22 to 42, and 4 to 5 s and 8 to 12 s at a load average of 45 to 75, when no core was free.
The MP3 is about 0.1 s of that.
On 2 cores it is too slow for more than one listener.
More threads than free cores make it slower, not faster, which is why it does not take a thread for every core, as the model's runtime does when left to itself.
`VOICE_THREADS` in the `env` file below changes the number of threads.
While it makes a sentence the box does nothing else: a second sentence, and even `/health`, wait until that one is done.
It tells DeepRead in every answer how many sentences it makes at once (`x-voice-places: 1`), so that DeepRead sends it no more than that and keeps the others in a line of its own.
In that line a sentence a reader is waiting for goes first, and the sentences made ahead for several readers take turns.
Sentences made ahead take all but one of the box's places, or the only one when it has one, as it has now; a sentence a reader is waiting for is then behind the one being made, but ahead of every sentence made ahead that has not begun.
A sentence DeepRead stops waiting for before the box has begun it is not made; one the box has begun is finished.
Since the box is two to three times as fast as speech at best, and hardly faster when no core is free, the reader's page sends DeepRead a list of up to 40 sentences that are coming, and DeepRead has them made ahead, so a long sentence after a short one is ready when its turn comes.
DeepRead keeps them with the book and holds up to 16 MB of them in memory.

1. On the voice box, copy the three files it needs and build the image:

   ```bash
   mkdir -p ~/deepread-voice/server ~/deepread-voice/shared ~/deepread-voice/tls && cd ~/deepread-voice
   # from your DeepRead folder: voice-box/Dockerfile, server/voice-box.ts, shared/speech-audio.ts, into the same places
   docker build -t deepread-voice .
   ```

2. Make its certificate (the book's text travels to it, so only over HTTPS) and its token. Replace `203.0.113.7` with the voice box's address:

   ```bash
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -days 3650 -nodes \
     -keyout tls/key.pem -out tls/cert.pem -subj "/CN=deepread-voice" -addext "subjectAltName=IP:203.0.113.7"
   printf "VOICE_TOKEN=%s\nVOICE_TLS_KEY=/tls/key.pem\nVOICE_TLS_CERT=/tls/cert.pem\n" "$(openssl rand -hex 32)" > env
   chmod 600 env tls/key.pem
   ```

3. Start it, as your own user so it can read the key, on the host's network so the firewall below applies to it:

   ```bash
   docker run -d --name deepread-voice --restart unless-stopped --network host --user "$(id -u):$(id -g)" \
     --cpu-shares 256 --memory 4g --memory-swap 4g --env-file env -v "$PWD/tls:/tls:ro" deepread-voice
   docker logs deepread-voice   # The voice box reads on port 8443, one sentence at a time on 8 threads.
   ```

   `--cpu-shares 256` gives the machine's other containers the cores first when both want them.
   It does nothing about work that runs outside Docker: against that, the box gets what the machine's own settings give Docker.
   `--memory-swap 4g`, the same as `--memory`, keeps the voice out of swap: on a machine short of memory an idle box is otherwise written to disk, and the next sentence waits until it is read back.

4. Let only your DeepRead server reach it. With `ufw`, replace `198.51.100.4` with the DeepRead server's address:

   ```bash
   sudo ufw allow proto tcp from 198.51.100.4 to any port 8443
   ```

5. On the DeepRead server, copy the voice box's `tls/cert.pem` (the certificate, not the key) next to DeepRead, add these to `.env`, and restart DeepRead:

   ```bash
   DEEPREAD_VOICE_URL=https://203.0.113.7:8443
   DEEPREAD_VOICE_TOKEN=the VOICE_TOKEN from the voice box's env file
   DEEPREAD_VOICE_CERT=/srv/deepread/app/voice-box-cert.pem
   ```

   The log says `The natural voice is read by the voice box at https://203.0.113.7:8443.`
   DeepRead refuses to start when the address is not `https://`, the token is shorter than 32 characters, or the certificate file cannot be read.

When the voice box is busy or cannot be reached, readers hear their device's built-in voice for that sentence, and the page asks for the natural voice again every 4 s.
DeepRead notices within 3 s that the box takes no connection, and gives up a sentence the box has not answered after 15 s plus 0.1 s for each of its letters.
A sentence a reader is waiting for is answered after 50 s at the latest, with the voice or without it, so a reverse proxy that waits 60 s for an answer, which is nginx's default, is enough for the voice.
To update, do the voice box first and DeepRead right after: copy `server/voice-box.ts` and `shared/speech-audio.ts` to the voice box again, rebuild the image and start a new container the same way, then update DeepRead.
While the two differ in how they make a clip sound, sentences are still read but not kept, and none are made ahead.
The kept sentences count towards the books' storage limit and go when the book does.
The voice box reads only the book's own text: a sentence that is not in the book is refused, so a reader cannot use it for anything else.
Each reader can ask for at most 60 new sentences a minute and 1,200 an hour to be read now (sentences already kept do not count); past that, their device's voice reads for a minute.
The sentences made ahead from a reader's list are counted apart from those, against the same two numbers again.
A shared book's sentences are kept in its owner's space, so these limits also bound how fast a reader it is shared with can fill it.

### A hearing box for speaking

With a hearing box, readers can say what they would type: they press the microphone beside a writing box, speak, and each phrase they say appears there as words.
Without one, DeepRead shows no microphone and readers type.
The sound of a reader's voice goes from their browser to DeepRead, and from DeepRead to the hearing box, which turns it into words with a speech engine of its own, so no other company hears it.
Neither DeepRead nor the box keeps what was said: the sound and the words are not written to disk or to a log, and an error names what went wrong without repeating anything the reader said.

The hearing box is [`server/hear-box.ts`](../server/hear-box.ts) with its engine thread [`server/hear-engine.ts`](../server/hear-engine.ts), run from [`hear-box/Dockerfile`](../hear-box/Dockerfile).
It can share a machine with the voice box: it is a container and a port of its own, so a reader who speaks never waits behind a sentence the voice is reading.
The speech engine is [tinyasr](https://github.com/dkaraush/tinyasr), under the Apache License 2.0.
[`hear-box/fetch-files.mjs`](../hear-box/fetch-files.mjs) fetches it into the image from one pinned commit and keeps a file only when its checksum is that commit's, and [`hear-box/NOTICE`](../hear-box/NOTICE) says whose work it is.
Each language needs a model file of 30 to 34 MB, and the box understands exactly the languages whose file is in the image.
The image has English (`en-ru-uk`) and Bangla (`bn`) unless you ask for more when you build it: `hi-mr-ur` for Hindi and Urdu, `ar` for Arabic, `en-es-it-pt` for Spanish, `fr-de` for French, `id-ms` for Indonesian and `tr-az` for Turkish.
DeepRead offers readers the microphone for those languages only.

The box hears one phrase on each of its threads, and each thread keeps one core busy while it works.
It has two threads unless `HEAR_THREADS` in the `env` file below says otherwise.
Every thread loads every model when the box starts, so the first phrase is as fast as any other, and the box's memory is known from the start instead of growing with each language that is first spoken.
It uses about 0.4 GB with two model files on two threads, and about 50 MB more for each further file on each thread.
That makes about 1 GB for all eight files on two threads, and about 1.8 GB on four threads, which is too close to the 2 GB the container gets below: give it more memory before you give it more threads.
These were measured on a laptop on 1 Jan 2027, with copies of the Bangla file standing in for the six files that were not fetched.
On that laptop an English phrase of 2.5 to 4 s took 0.1 to 0.4 s and a Bangla one of 2.5 to 5 s took 0.3 to 0.6 s.
Eight Bangla phrases sent at the same moment were all answered within 2 to 2.2 s in four runs, and within 5.4 s in a fifth.
For phrases like these, a busy server was two to two and a half times slower when the engine was first tried on one.
A phrase is at most 15 s long, and a short one in which the engine finds no words is the slowest, because it then listens a second time, in a way that takes Bangla a little longer than the phrase itself.
Only a phrase of 4 s or less is heard a second time, so that nobody waits long for a phrase with no words in it.
So 4 s of Bangla with no words in it is the slowest phrase there is: it took 4.2 to 5.3 s on the laptop, and 14 s with no words took 0.9 s in Bangla and 1.7 s in English.
A server half as fast takes about 10 s for that slowest phrase, which was not measured.
The second listening is what hears a quiet voice under noise: of ten such Bangla phrases for each length from 2 to 6 s, the first listening missed 4 or 5 at every length, and the second found words in all but one of those.
So a quiet, noisy phrase longer than 4 s may come back empty, and the reader says it again.
Past 20 s the reader is told that it took too long, while the thread works on until it is done, so a phrase waiting behind it is late too.
Three phrases for each thread may wait in a line; past that the box says it is busy, and DeepRead tells the reader's page to try again in 2 s.
A phrase whose reader has gone before its turn is not begun.
A thread that fails is started again, and only the phrase it was working on is lost.

1. On the hearing box, copy the six files it needs and build the image:

   ```bash
   mkdir -p ~/deepread-hear/hear-box ~/deepread-hear/server ~/deepread-hear/shared ~/deepread-hear/tls && cd ~/deepread-hear
   # from your DeepRead folder, into the same places: hear-box/Dockerfile, hear-box/fetch-files.mjs, hear-box/NOTICE,
   # server/hear-box.ts, server/hear-engine.ts, shared/hear.ts
   docker build -f hear-box/Dockerfile -t deepread-hear .
   ```

   The build downloads the engine and the two model files, about 70 MB.
   For more languages, name every file you want, for example `--build-arg HEAR_MODELS="en-ru-uk bn hi-mr-ur ar"`.

2. Make its certificate (a reader's voice travels to it, so only over HTTPS) and its token. Replace `203.0.113.7` with the hearing box's address:

   ```bash
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -days 3650 -nodes \
     -keyout tls/key.pem -out tls/cert.pem -subj "/CN=deepread-hear" -addext "subjectAltName=IP:203.0.113.7"
   printf "HEAR_TOKEN=%s\nHEAR_TLS_KEY=/tls/key.pem\nHEAR_TLS_CERT=/tls/cert.pem\n" "$(openssl rand -hex 32)" > env
   chmod 600 env tls/key.pem
   ```

   On a machine that also has the voice box, the hearing box still gets a certificate and a token of its own.

3. Start it, as your own user so it can read the key, on the host's network so the firewall below applies to it:

   ```bash
   docker run -d --name deepread-hear --restart unless-stopped --network host --user "$(id -u):$(id -g)" \
     --memory 2g --memory-swap 2g --read-only --cap-drop ALL --security-opt no-new-privileges \
     --env-file env -v "$PWD/tls:/tls:ro" deepread-hear
   docker logs deepread-hear   # The hearing box listens on port 8444 and understands en, bn, 2 phrases at a time (...).
   ```

   `--memory-swap 2g`, the same as `--memory`, keeps the models out of swap, so a phrase never waits for them to be read back from disk.
   The box writes no file, which is why it can run with `--read-only`, and it needs none of the rights `--cap-drop ALL` takes away.
   It needs no limit on cores: it never keeps more of them busy than it has threads.

4. Let only your DeepRead server reach it. With `ufw`, replace `198.51.100.4` with the DeepRead server's address:

   ```bash
   sudo ufw allow proto tcp from 198.51.100.4 to any port 8444
   ```

5. On the DeepRead server, copy the hearing box's `tls/cert.pem` (the certificate, not the key) next to DeepRead, add these to `.env`, and restart DeepRead:

   ```bash
   DEEPREAD_HEAR_URL=https://203.0.113.7:8444
   DEEPREAD_HEAR_TOKEN=the HEAR_TOKEN from the hearing box's env file
   DEEPREAD_HEAR_CERT=/srv/deepread/app/hear-box-cert.pem
   ```

   The log says `What readers say is turned into words by the hearing box at https://203.0.113.7:8444.` and then `The hearing box at https://203.0.113.7:8444 understands en, bn.`
   DeepRead refuses to start when the address is not `https://`, the token is shorter than 32 characters, or the certificate file cannot be read.

The box's `env` file takes these settings.

| Setting | What it is | Without it |
|---|---|---|
| `HEAR_TOKEN` | What DeepRead must send with every phrase, 32 characters or more | The box does not start |
| `HEAR_TLS_KEY`, `HEAR_TLS_CERT` | The files of its key and its certificate | The box does not start |
| `HEAR_PORT` | The port it listens on | 8444 |
| `HEAR_THREADS` | How many phrases it hears at the same time, one core each | 2 |
| `HEAR_HOST` | The address it listens on: `127.0.0.1` when DeepRead runs on the same machine | Every address of the machine |
| `HEAR_FILES` | The folder with the engine and the model files | The image's own folder |

DeepRead asks the box every 5 s which languages it understands, and offers readers what it last answered.
So the box may be started after DeepRead, stopped and started again, or given another language, and readers are offered the change within 5 s, without a restart of DeepRead.
The log says it once each time: `The hearing box at https://203.0.113.7:8444 gives no answer: it could not be reached (ECONNREFUSED). Readers are not offered to speak until it does.`
A box that refuses the token is named the same way: `it refuses DEEPREAD_HEAR_TOKEN, which must be the box's HEAR_TOKEN`.
No page waits for the box: what is offered is answered from what DeepRead already knows.
Where DeepRead has profiles, only a signed-in reader is offered the microphone or heard.
Each reader can send at most 40 phrases a minute and 600 an hour, about twice what a fast speaker says.
A phrase is answered or given up within 20 s, and it is at most 480 kB, so the 60 s and the 1 MB that nginx allows by default are enough.
When the reader closes the page or cancels, DeepRead stops waiting at once, and the box does not begin that phrase if it still waited in the line.

A browser gives a page the microphone only over HTTPS, which a DeepRead server has, and only when no `Permissions-Policy` header forbids it.
DeepRead sends no such header.
If your reverse proxy or Cloudflare adds one, it must not contain `microphone=()`.

To add a language later, build the image again with its file named in `HEAR_MODELS` and start a new container the same way: DeepRead offers the language within 5 s, and nothing changes on the DeepRead server.
To update, do the hearing box first and DeepRead right after: copy the six files to the hearing box again, rebuild the image, remove the old container with `docker rm -f deepread-hear`, and start a new one the same way.

## 9. Backups

| What | Where | Why it matters |
| --- | --- | --- |
| `.env` | `/srv/deepread/app/.env` | Your passkey, keys and settings. If you set `DEEPREAD_ENCRYPTION_KEY`, the books cannot be opened without it. |
| `data/` | `/srv/deepread/app/data` | With `DEEPREAD_STORAGE=local`: every book, note and profile. With R2: only small things (the sign-in secret, wrong-code locks, the admin's OpenRouter settings, saved word translations). |
| Your R2 bucket | Cloudflare | With `DEEPREAD_STORAGE=r2`: the books, notes and profiles. |

A nightly copy of the folder is enough for most people:

```bash
sudo tar -czf /root/deepread-$(date +%F).tar.gz -C /srv/deepread/app .env data
```

Copy the file somewhere off the server.
To restore, stop DeepRead, unpack it into the same folder, give the files back to the `deepread` user (`sudo chown -R deepread:deepread /srv/deepread/app`), and start DeepRead again.

## 10. Updating

```bash
cd /srv/deepread/app
sudo -u deepread git pull --ff-only
sudo -u deepread -H npx --yes pnpm@11 install --frozen-lockfile --prod
sudo -u deepread -H npx --yes pnpm@11 build
sudo systemctl restart deepread
```

Your settings and books are not in Git, so updating never touches them.
If `git pull` refuses because of local changes, someone edited DeepRead's own files on the server: `sudo -u deepread git status` shows which.

## Troubleshooting

Start with the log, which almost always names the problem:

```bash
sudo journalctl -u deepread -n 50 --no-pager
```

<details>
<summary><b>The page opens, but everything says "Open DeepRead on the computer it runs on, or ask whoever set it up for a link."</b></summary>

DeepRead did not recognise the address the request was for.

- `DEEPREAD_PUBLIC_URL` is not set, or DeepRead was not restarted after you set it.
  The log must say `Published at https://...` when DeepRead starts.
- The address in the browser differs from `DEEPREAD_PUBLIC_URL`, for example `www.read.example.com` against `read.example.com`, or an extra port.
  Make the proxy redirect every other name to the one you set.
- The proxy replaces the `Host` header.
  nginx needs `proxy_set_header Host $host;` (step 5).
  Some panels and tunnels send `localhost` or the server's IP instead; set them to pass the original host.

</details>

<details>
<summary><b>Actions fail with "Open DeepRead at its own address to use it."</b></summary>

The page was loaded from another address than the one in `DEEPREAD_PUBLIC_URL`, or another website tried to use DeepRead from your browser.
Open DeepRead at exactly the address in `DEEPREAD_PUBLIC_URL`.
If you changed the address, update the setting and restart.

</details>

<details>
<summary><b>DeepRead stops at once with "DeepRead could not start."</b></summary>

The rest of the line says why:

- `ADMIN_PASSKEY ... must be at least 12 characters long`: choose a longer passkey.
- `DEEPREAD_PUBLIC_URL lets anyone reach DeepRead, so it needs profiles`: set `ADMIN_PASSKEY`.
- `DEEPREAD_PUBLIC_URL must start with https://`: HTTPS is required, because the sign-in cookie only travels over it.
- `DEEPREAD_PUBLIC_URL must be the site's own address`: DeepRead cannot live in a folder such as `https://example.com/deepread`.
  Give it a name of its own, such as `read.example.com`.
- `could not open the place your books are kept`: the storage settings are wrong (often an R2 value still showing the example from `.env.example`), or the `data` folder belongs to another user.
  `sudo chown -R deepread:deepread /srv/deepread/app` fixes the second.

</details>

<details>
<summary><b>It fails with "Unknown file extension .ts" or a syntax error</b></summary>

Node.js is too old to run DeepRead's server code.
`node -v` must show 24 or newer (22.18 is the oldest that works).
If the service uses a different Node.js than your shell, check the path in `ExecStart`.

</details>

<details>
<summary><b>502 Bad Gateway</b></summary>

The proxy cannot reach DeepRead.
Either DeepRead is not running (`sudo systemctl status deepread`), or the port in the proxy differs from `DEEPREAD_API_PORT`.
`curl http://127.0.0.1:8787/api/health` on the server tells you which.

</details>

<details>
<summary><b>"address already in use" (EADDRINUSE)</b></summary>

Another program already uses port 8787.
Set `DEEPREAD_API_PORT` to a free port, use the same number in the proxy, and restart both.
`sudo ss -ltnp | grep 8787` shows what holds the port.

</details>

<details>
<summary><b>Uploads fail or stop at a certain size</b></summary>

Each layer has its own size limit, and the smallest one wins:

| Layer | Limit | Error you see |
| --- | --- | --- |
| nginx | 1 MB unless `client_max_body_size` is set | `413 Request Entity Too Large` |
| Caddy | none unless `request_body` sets one | |
| Cloudflare free plan | 100 MB per upload | `413` from Cloudflare |
| DeepRead | 300 MB per PDF | "This PDF is larger than 300 MB." |
| `DEEPREAD_STORAGE_LIMIT` | what you set | DeepRead says the library is full |

DeepRead also takes in one upload at a time, for every reader together: each one holds its PDF in memory and starts a parser of its own (whose memory is capped at 1 GB; a 1,400-page book needs under 100 MB), so several at once could run a small server out of memory.
Up to four more wait their turn, each for up to two minutes; past that, an upload is answered "DeepRead is busy reading other books just now. Try again in a minute."

</details>

<details>
<summary><b>Explanations appear all at once at the end, or stop halfway</b></summary>

The proxy is holding the streamed answer back.
In nginx, `proxy_buffering off;` in the DeepRead `location` fixes it; with Caddy, `flush_interval -1`.
An answer that fails after a minute in which nothing arrived means `proxy_read_timeout` is too short (nginx's default is 60 seconds).

</details>

<details>
<summary><b>The build is killed or runs out of memory</b></summary>

On a server with 1 GB or less, the build can run out of memory and die with `Killed` or `JavaScript heap out of memory`.
Add 2 GB of swap once, then build again:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

</details>

<details>
<summary><b>pnpm fails during install</b></summary>

- `ERR_PNPM_OUTDATED_LOCKFILE` or `ERR_PNPM_FROZEN_LOCKFILE`: DeepRead's folder has local changes to `package.json`.
  `git status` shows them; `git checkout package.json pnpm-lock.yaml` puts them back.
- A message about workspace settings or `minimumReleaseAge`: an older pnpm is being used.
  Use `npx --yes pnpm@11` as written above.
- Network errors: the server cannot reach the npm registry.
  Try again, or check the server's DNS and outgoing firewall.

</details>

<details>
<summary><b>A profile is locked after wrong codes</b></summary>

After 5 wrong codes in a row DeepRead locks that profile for that visitor, for 5 minutes at first.
After 10 wrong codes from all visitors together, it closes the profile to every visitor, for 1 minute at first and never longer than an hour.
Wait, then type the right code, or sign in on the server computer itself, which the per-profile count leaves out.
If everyone is locked out at once, someone has been guessing, or DeepRead cannot tell visitors apart: see [Cloudflare in front](#6-cloudflare-in-front-recommended).
The admin can give a profile a new code on the admin page.

</details>

<details>
<summary><b>Everyone was signed out</b></summary>

`ADMIN_PASSKEY` changed, or the `data` folder was lost (it holds the sign-in secret).
Everyone signs in again with their code; no books or notes are lost.

</details>

<details>
<summary><b>Running a second copy against the same R2 bucket</b></summary>

Do not run two DeepReads on one bucket and prefix at the same time, for example the server and your own computer.
Both keep the list of profiles in the bucket and write it back whole, so a change made on one can undo a change made on the other.
Give each copy its own `DEEPREAD_R2_PREFIX`, or stop one before starting the other.

</details>

## What is public, and what is not

Anyone who opens the address can see:

- the **Who's reading?** page, with each profile's name, picture and badge;
- the empty page shell of the app.

Everything else needs a profile's code: books, notes, reading places, AI answers and the admin page.
Codes are stored only as salted scrypt hashes, and wrong ones are locked out as described above.
The admin passkey opens every profile, which is why it must be long, and it lives only in `.env` on the server.
