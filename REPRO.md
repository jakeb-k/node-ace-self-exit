# Ace process does not exit when `node_modules` is bind-mounted from Windows into a Linux container

## Environment

- Host: WSL2 on Linux `5.15.167.4-microsoft-standard-WSL2`
- Host Node.js: `v20.20.0`
- Docker Desktop: `4.40.0 (187762)`
- Docker Engine: `28.0.4`
- Container image: `node:22-bookworm-slim`
- Container Node.js: `v22.22.2`

## Package versions

```text
@adonisjs/core@6.18.0
@adonisjs/ace@13.3.0
@adonisjs/lucid@21.6.1
ts-node-maintained@10.9.5
```

## Relevant starter entrypoint

`ace.js` imports the ts-node ESM hook before loading `bin/console.js`:

```js
import 'ts-node-maintained/register/esm'
await import('./bin/console.js')
```

`node_modules/ts-node-maintained/register/esm.mjs` then calls Node's module loader registration API:

```js
import { register } from 'node:module';
process.versions.tsNodeMaintained = '10.9.4';
register('../esm.mjs', import.meta.url);
```

## Docker setup

`Dockerfile`

```dockerfile
FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

CMD ["sleep", "infinity"]
```

`docker-compose.yml`

```yaml
services:
  backend:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: adonis_ace_repro_backend
    working_dir: /app
    stdin_open: true
    tty: true
    volumes:
      - ./:/app
      - repro_node_modules:/app/node_modules
    command: sleep infinity

volumes:
  repro_node_modules:
```

## Reproduction

Start the compose service once so the Linux `node_modules` volume is available:

```sh
docker compose up -d --build
```

### Passing case

When `/app/node_modules` comes from the Docker volume, Ace exits normally.

```sh
docker compose exec -T backend timeout 5s node ace list
echo $?
```

Observed exit code: `0`

```sh
docker run --rm \
  -v 'C:\Users\jk_we\Desktop\apps\adonis-ace-docker-repro:/app' \
  -v adonis-ace-docker-repro_repro_node_modules:/app/node_modules \
  -w /app \
  node:22-bookworm-slim \
  timeout 5s node ace list
echo $?
```

Observed exit code: `0`

### Failing case

When the container uses the host bind-mounted `node_modules` from the Windows working tree, `node ace list` prints the command output but does not terminate by itself. `timeout` eventually kills it.

```sh
docker run --rm \
  -v 'C:\Users\jk_we\Desktop\apps\adonis-ace-docker-repro:/app' \
  -w /app \
  node:22-bookworm-slim \
  timeout 5s node ace list
echo $?
```

Observed exit code: `124`

The same happens with `node ace test`:

```sh
docker run --rm \
  -e APP_KEY=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa \
  -e HOST=0.0.0.0 \
  -e LOG_LEVEL=info \
  -e PORT=3333 \
  -v 'C:\Users\jk_we\Desktop\apps\adonis-ace-docker-repro:/app' \
  -w /app \
  node:22-bookworm-slim \
  timeout 10s node ace test
echo $?
```

Observed exit code: `124`

## Narrowed trigger

The non-exit reproduces before Adonis app code runs. Importing the ts-node ESM hook alone hangs when `node_modules` comes from the host bind mount:

```sh
timeout 5s node --input-type=module -e "import('ts-node-maintained/register/esm')"
echo $?
```

Observed exit code on the host working tree: `124`

The same import exits normally inside the compose container that uses the Docker `node_modules` volume:

```sh
docker compose exec -T backend timeout 5s node --input-type=module -e "import('ts-node-maintained/register/esm')"
echo $?
```

Observed exit code: `0`

## Active handle diff

This command forces `ace.js list`, waits 3 seconds, then dumps active handles:

```sh
node --input-type=module -e "process.argv.splice(0, process.argv.length, process.execPath, 'ace.js', 'list'); import('./ace.js').catch((error) => { console.error(error); process.exitCode = 1 }); setTimeout(() => { console.log(JSON.stringify({ resources: process.getActiveResourcesInfo?.(), handles: (process._getActiveHandles?.() || []).map((handle) => ({ name: handle?.constructor?.name, hasRef: typeof handle?.hasRef === 'function' ? handle.hasRef() : null })) }, null, 2)); process.exit(process.exitCode ?? 0) }, 3000)"
```

With host bind-mounted `node_modules`, a ref'd `MessagePort` remains:

```json
{
  "resources": [
    "PipeWrap",
    "PipeWrap",
    "MessagePort",
    "Timeout"
  ],
  "handles": [
    {
      "name": "Socket",
      "hasRef": null
    },
    {
      "name": "Socket",
      "hasRef": null
    },
    {
      "name": "MessagePort",
      "hasRef": true
    }
  ]
}
```

With Docker-volume `node_modules`, that `MessagePort` is absent and the command exits:

```json
{
  "resources": [
    "PipeWrap",
    "PipeWrap",
    "Timeout"
  ],
  "handles": [
    {
      "name": "Socket",
      "hasRef": null
    },
    {
      "name": "Socket",
      "hasRef": null
    }
  ]
}
```

## Current read

This looks like a Node loader / `ts-node-maintained/register/esm` interaction with Windows bind-mounted `node_modules` into a Linux container. Because the Adonis starter's `ace.js` always imports that hook, `node ace ...` can stay alive forever in that environment even after the command itself has finished, which blocks Claude/Codex agent workflows that wait for process exit.

At minimum, an opt-in force-exit path after non-`staysAlive` Ace commands would make these workflows reliable even when a loader handle leaks.

## Toggleable workaround demo

This repro's `bin/console.ts` has been patched to support a local opt-in exit toggle:

- `--force-exit`
- `--no-force-exit`
- `ADONIS_ACE_FORCE_EXIT=true`

The toggle is intentionally off by default so the same repo can demonstrate before/after behavior.

### Off

```sh
docker run --rm \
  -e APP_KEY=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa \
  -e HOST=0.0.0.0 \
  -e LOG_LEVEL=info \
  -e PORT=3333 \
  -v 'C:\Users\jk_we\Desktop\apps\adonis-ace-docker-repro:/app' \
  -w /app \
  node:22-bookworm-slim \
  timeout 60s node ace test
echo $?
```

Observed output:

```text
[ info ] booting application to run tests...

 NO TESTS EXECUTED
```

Observed exit code: `124`

### On

```sh
docker run --rm \
  -e APP_KEY=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa \
  -e HOST=0.0.0.0 \
  -e LOG_LEVEL=info \
  -e PORT=3333 \
  -v 'C:\Users\jk_we\Desktop\apps\adonis-ace-docker-repro:/app' \
  -w /app \
  node:22-bookworm-slim \
  timeout 60s node ace test --force-exit
echo $?
```

Observed output:

```text
[ info ] booting application to run tests...
```

Observed exit code: `0`

You can also enable it from the environment and override it back off per command:

```sh
ADONIS_ACE_FORCE_EXIT=true node ace test
ADONIS_ACE_FORCE_EXIT=true node ace test --no-force-exit
```
