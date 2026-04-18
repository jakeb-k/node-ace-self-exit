/*
|--------------------------------------------------------------------------
| Ace entry point
|--------------------------------------------------------------------------
|
| The "console.ts" file is the entrypoint for booting the AdonisJS
| command-line framework and executing commands.
|
| Commands do not boot the application, unless the currently running command
| has "options.startApp" flag set to true.
|
*/

import 'reflect-metadata'
import { Ignitor, prettyPrintError } from '@adonisjs/core'

/**
 * URL to the application root. AdonisJS need it to resolve
 * paths to file and directories for scaffolding commands
 */
const APP_ROOT = new URL('../', import.meta.url)

/**
 * The importer is used to import files in context of the
 * application.
 */
const IMPORTER = (filePath: string) => {
  if (filePath.startsWith('./') || filePath.startsWith('../')) {
    return import(new URL(filePath, APP_ROOT).href)
  }
  return import(filePath)
}

function parseBooleanToggle(value: string): boolean | undefined {
  const normalized = value.toLowerCase()

  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true
  }

  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false
  }

  return undefined
}

function resolveForceExit(argv: string[]): { argv: string[]; forceExit: boolean } {
  let flagValue: boolean | undefined
  const commandArgv: string[] = []

  for (const value of argv) {
    if (value === '--force-exit') {
      flagValue = true
      continue
    }

    if (value === '--no-force-exit') {
      flagValue = false
      continue
    }

    if (value.startsWith('--force-exit=')) {
      flagValue = parseBooleanToggle(value.slice('--force-exit='.length))
      continue
    }

    commandArgv.push(value)
  }

  if (flagValue !== undefined) {
    return { argv: commandArgv, forceExit: flagValue }
  }

  const envValue = process.env.ADONIS_ACE_FORCE_EXIT
  return {
    argv: commandArgv,
    forceExit: envValue ? parseBooleanToggle(envValue) ?? true : false,
  }
}

async function flushAndExit(code: number): Promise<never> {
  await Promise.allSettled([
    new Promise<void>((resolve) => process.stdout.write('', () => resolve())),
    new Promise<void>((resolve) => process.stderr.write('', () => resolve())),
  ])

  process.exit(code)
}

const { argv, forceExit } = resolveForceExit(process.argv.splice(2))

try {
  await new Ignitor(APP_ROOT, { importer: IMPORTER })
    .tap((app) => {
      app.booting(async () => {
        await import('#start/env')
      })
      app.listen('SIGTERM', () => app.terminate())
      app.listenIf(app.managedByPm2, 'SIGINT', () => app.terminate())
    })
    .ace()
    .handle(argv)
} catch (error) {
    process.exitCode = 1
    prettyPrintError(error)
} finally {
  if (forceExit) {
    await flushAndExit(process.exitCode ?? 0)
  }
}
