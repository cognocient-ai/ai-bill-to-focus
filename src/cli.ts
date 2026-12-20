// ai-bill-to-focus: AI provider bills -> FOCUS 1.4 or 1.5 CSV, and a FOCUS checker,
// on the command line. The checker and converters are the same code the web
// tool at cognocient.com/tools/focus-checker runs in the browser.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { aiCriteria, checkFocus, criteriaFor, VERSIONS, type ConverterId, type FocusVersion, type Report } from './lib/engine'
import { asFocus15, fetchPrices, parsePrices, type Account, type ConvertResult, type PriceTable } from './lib/convert-common'
import { convertAnthropic } from './lib/convert-anthropic'
import { convertOpenAI } from './lib/convert-openai'
import { convertTogether } from './lib/convert-together'
import { detectExport } from './lib/detect'
import { shareableReport } from './lib/report'

declare const __VERSION__: string

const LABEL: Record<ConverterId, string> = { anthropic: 'Anthropic', openai: 'OpenAI', together: 'Together AI' }
const UNVERIFIED: Partial<Record<ConverterId, string>> = {
  openai: 'built from OpenAI\'s documentation, not yet tested on a real export',
  together: 'built from Together AI\'s documentation, not yet tested on a real export',
}
const DEFAULT_ACCOUNT: Record<ConverterId, Account> = {
  anthropic: { id: 'anthropic-organization', name: 'My Anthropic organization' },
  openai: { id: 'openai-organization', name: 'My OpenAI organization' },
  together: { id: 'together-organization', name: 'My Together AI organization' },
}

const HELP = `ai-bill-to-focus ${__VERSION__}
Convert AI provider bills to FinOps FOCUS 1.4 or 1.5 CSV and check CSVs against FOCUS.
Files are read locally and never uploaded.

Usage
  ai-bill-to-focus convert <export.csv>... [options]
  ai-bill-to-focus check <file.csv> [options]
  ai-bill-to-focus detect <file.csv>...
  ai-bill-to-focus report <export.csv>... [convert options]

convert
  Give the provider's cost export, plus its usage export for token quantities.
  The provider and file roles are detected from the header rows.
    Anthropic   Console Cost export (+ Usage export)        tested on real exports
    OpenAI      Usage -> Export -> Cost data (+ Completions) from documentation
    Together AI Cost analytics -> Download CSV               from documentation

  -o, --output <file>      Write the FOCUS CSV here (default: stdout)
      --account-id <id>    BillingAccountId: the organization the provider invoices
                           (default: from the file, or a placeholder). Anthropic:
                           the organization UUID in Claude Console -> Settings ->
                           Organization (or GET /v1/organizations/me). OpenAI: org-...
      --account-name <s>   BillingAccountName: the organization's name
      --prices <file>      Price list JSON (format of api.cognocient.com/api/estimate/models)
      --offline            Don't fetch the public price list (Anthropic rows keep
                           the export's rounded dollars; OpenAI skips its price sanity check)
  -v, --focus-version <v>  1.4 (default) or 1.5. 1.5 names the model and token
                           properties in SkuPriceDetails the way FOCUS 1.5 defines them
      --check              Check the output against that FOCUS version afterwards

report
  Converts in memory and prints a report that is safe to paste into a public
  issue: column names, row counts, dates, public model names, how each line
  item was read, the reconciliation gap as a percentage and the FOCUS check
  counts. No dollar amounts, account, project, workspace or key names.

check
  -v, --focus-version <v>  1.4 (default), 1.5, 1.3 or 1.2. The 1.5 rules come from
                           the official 1.5 rule model in the FOCUS spec repo
  -c, --criteria <list>    Applicability criteria: "ai" (default), "all", "none",
                           or comma-separated names, e.g. TAGGING_SUPPORTED
                           (1.5 calls them conditions, e.g. IncludesTags)
      --list-criteria      Print the criteria for the version and exit
      --json               Print the full report as JSON
      --strict             Exit non-zero on warnings too

Exit codes: 0 ok, 1 FOCUS errors found (or conversion failed, or rows were
unreadable), 2 bad usage. Set AI_BILL_TO_FOCUS_NO_TIPS=1 to hide the one-line tip.
In the browser: https://www.cognocient.com/tools/focus-checker
Live AI spend tracking and budget caps: https://www.cognocient.com
`

class UsageError extends Error {}
/** A file that couldn't be read: the message says what to do, so no --help hint. */
class FileError extends UsageError {}

// The names in the README and help examples, which people run as written.
const EXAMPLE_NAMES = ['cost.csv', 'usage.csv', 'bill.csv', 'export.csv', 'focus.csv', 'file.csv']

/** Provider exports in a folder, found by header row. Other CSVs aren't named: the error may get pasted. */
function exportsIn(dir: string): string[] {
  let names: string[] = []
  try { names = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.csv')).slice(0, 200) } catch { return [] }
  return names.filter((f) => {
    try {
      const kind = detectExport(readFileSync(join(dir, f), 'utf8').slice(0, 8192))
      return !!kind && kind !== 'openai-empty'
    } catch { return false }
  })
}

const read = (file: string) => {
  try { return readFileSync(file, 'utf8') } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'EISDIR') throw new FileError(`${file} is a folder. Give the path to a CSV file in it.`)
    if (code !== 'ENOENT') throw new FileError(`Can't read ${file}: ${(e as Error).message}`)
    const lines = [`File not found: ${file} (looked in ${resolve(dirname(file))}).`]
    if (EXAMPLE_NAMES.includes(basename(file).toLowerCase())) {
      lines.push(`  "${basename(file)}" in the examples stands for your own export, such as claude_api_cost_2026_10_01_to_2026_10_30.csv`)
      lines.push('  from platform.claude.com/cost, or the cost CSV from OpenAI\'s Usage page.')
    }
    const found = exportsIn(dirname(file))
    if (found.length) lines.push(`  Provider exports in that folder: ${found.slice(0, 6).join(', ')}${found.length > 6 ? `, and ${found.length - 6} more` : ''}`)
    lines.push('  Give the full path to the file, in quotes if it contains spaces.')
    throw new FileError(lines.join('\n'))
  }
}
const err = (s = '') => process.stderr.write(s + '\n')
// One line after a successful run, only for a person at a terminal: never in CI,
// pipes, --json or report output. AI_BILL_TO_FOCUS_NO_TIPS=1 turns it off.
const TIP = 'Tip: a bill shows spend after the fact. Cognocient AI tracks it per request, by team and feature,\n' +
  '  with budget caps that stop runaway agents. Free plan: https://www.cognocient.com/?utm_source=ai-bill-to-focus&utm_medium=cli'
function tip() {
  if (!process.stderr.isTTY || process.env.CI || process.env.AI_BILL_TO_FOCUS_NO_TIPS) return
  err(); err(TIP)
}
const usd = (n: number) => `$${n.toFixed(n !== 0 && Math.abs(n) < 0.01 ? 6 : 2)}`

async function loadPrices(file: string | undefined, offline: boolean): Promise<PriceTable | null> {
  if (file) {
    try { return parsePrices(JSON.parse(read(file))) } catch (e) { throw e instanceof UsageError ? e : new UsageError(`${file} is not a price list JSON: ${(e as Error).message}`) }
  }
  if (offline) return null
  try { return await fetchPrices() } catch (e) {
    err(`warning: couldn't fetch the public price list (${(e as Error).message}); continuing without it. Use --offline to skip.`)
    return null
  }
}

type Opts = Record<string, string | boolean | undefined>

/** Detect each file's provider and role, then convert them in memory. */
async function runConversion(files: string[], opts: Opts, command = 'convert') {
  if (!files.length) throw new UsageError(`${command} needs at least one export file.`)
  const slots: Partial<Record<'cost' | 'usage', { file: string; text: string }>> = {}
  let provider: ConverterId | null = null
  for (const file of files) {
    const text = read(file)
    const kind = detectExport(text)
    if (kind === 'openai-empty') throw new UsageError(`${file}: OpenAI export with no usage in its date range (only time columns). Export a range with usage.`)
    if (!kind) throw new UsageError(`${file}: not a recognised Anthropic, OpenAI or Together AI export. Run "ai-bill-to-focus detect ${basename(file)}" for details.`)
    if (provider && kind.provider !== provider) throw new UsageError(`Mixed providers: ${LABEL[provider]} and ${LABEL[kind.provider]}. Convert one provider at a time.`)
    if (slots[kind.slot]) throw new UsageError(`Two ${LABEL[kind.provider]} ${kind.slot} exports given (${slots[kind.slot]!.file}, ${file}).`)
    provider = kind.provider
    slots[kind.slot] = { file, text }
  }
  const p = provider!
  if (!slots.cost) throw new UsageError(`Only the ${LABEL[p]} usage export was given. The cost export is required; the usage export adds token quantities.`)

  const account: Account = {
    id: (opts['account-id'] as string | undefined)?.trim() || DEFAULT_ACCOUNT[p].id,
    name: (opts['account-name'] as string | undefined)?.trim() || DEFAULT_ACCOUNT[p].name,
  }
  const prices = p === 'together' ? null : await loadPrices(opts.prices as string | undefined, !!opts.offline)
  const usage = slots.usage?.text ?? null
  const converted: ConvertResult =
    p === 'anthropic' ? convertAnthropic(slots.cost.text, usage, prices, account)
      : p === 'openai' ? convertOpenAI(slots.cost.text, usage, prices, account)
        : convertTogether(slots.cost.text, account)
  const version = outputVersion(opts)
  const result = version === '1.5' ? { ...converted, csv: asFocus15(converted.csv) } : converted
  return { p, prices, result, version, inputs: [slots.cost, ...(slots.usage ? [slots.usage] : [])] }
}

/** convert / report output version: 1.4 unless -v 1.5. */
function outputVersion(opts: Opts): '1.4' | '1.5' {
  const v = (opts['focus-version'] as string | undefined) ?? '1.4'
  if (v !== '1.4' && v !== '1.5') throw new UsageError('convert writes FOCUS 1.4 or 1.5: use --focus-version 1.4 or 1.5.')
  return v
}

async function convert(files: string[], opts: Opts): Promise<number> {
  const { p, prices, result, version } = await runConversion(files, opts)
  if (opts.output) writeFileSync(opts.output as string, result.csv)
  else process.stdout.write(result.csv)

  err(`${LABEL[p]} -> FOCUS ${version}: ${result.rows} rows${opts.output ? ` written to ${opts.output}` : ''}${UNVERIFIED[p] ? ` (converter ${UNVERIFIED[p]})` : ''}`)
  err(`  provider total ${usd(result.providerTotal)}, FOCUS BilledCost total ${usd(result.focusTotal)}`)
  // Anthropic rows are priced at its public rates when they reconcile, otherwise from its rounded cents.
  const how = p === 'anthropic'
    ? ` (${result.exactRows} at Anthropic's public prices, ${result.quantityRows - result.exactRows} from its rounded cents${prices ? '' : ': no price list'})`
    : result.quantityRows ? " (unit prices from the provider's dollars)" : ''
  err(`  ${result.quantityRows} rows with quantities and unit prices${how}, ${result.rows - result.quantityRows} with the provider's dollars only, ${result.skippedZeroRows} zero rows skipped`)
  for (const w of result.warnings) err(`  note: ${w}`)
  if (p !== 'openai' && !(opts['account-id'] as string | undefined)?.trim()) {
    err(`  note: BillingAccountId is the placeholder "${DEFAULT_ACCOUNT[p].id}". Pass --account-id with your ${LABEL[p]} organization ID${p === 'anthropic' ? ' (Claude Console -> Settings -> Organization)' : ''} so the rows reconcile against the invoice.`)
  }
  if (UNVERIFIED[p] || result.warnings.length) err(`  To report a problem without sharing the file: ai-bill-to-focus report ${files.map((f) => basename(f)).join(' ')}`)

  let code = result.unreadableRows ? 1 : 0
  if (opts.check) {
    err()
    const report = checkFocus(result.csv, version, aiCriteria(version))
    code = Math.max(code, printReport(report, `${opts.output ?? 'output'} (FOCUS ${version})`, false))
  }
  if (!result.unreadableRows) tip()
  return code
}

async function report(files: string[], opts: Opts): Promise<number> {
  const tool = `ai-bill-to-focus ${__VERSION__}`
  const all = files.map((file) => ({ name: file, text: read(file) }))
  try {
    const { result, version } = await runConversion(files, opts, 'report')
    process.stdout.write(shareableReport({ tool, files: all, result, check: checkFocus(result.csv, version, aiCriteria(version)) }))
    return result.unreadableRows ? 1 : 0
  } catch (e) {
    if (!(e instanceof UsageError) || !all.length) throw e
    // Still describe the files, so an unrecognised export can be reported too.
    // File names can name a customer: refer to them by position.
    const error = all.reduce((m, f, i) => m.split(f.name).join(`file ${i + 1}`).split(basename(f.name)).join(`file ${i + 1}`), e.message)
    process.stdout.write(shareableReport({ tool, files: all, error }))
    return 1
  }
}

function criteriaList(spec: string | undefined, version: FocusVersion): string[] {
  const all = Object.keys(criteriaFor(version))
  if (!spec || spec === 'ai') return aiCriteria(version)
  if (spec === 'all') return all
  if (spec === 'none') return []
  // Case-insensitive: 1.2-1.4 names are UPPER_SNAKE, 1.5 names are PascalCase.
  const byLower = new Map(all.map((c) => [c.toLowerCase(), c]))
  const given = spec.split(',').map((s) => s.trim()).filter(Boolean)
  const unknown = given.filter((c) => !byLower.has(c.toLowerCase()))
  if (unknown.length) throw new UsageError(`Unknown criteria for FOCUS ${version}: ${unknown.join(', ')}. See --list-criteria.`)
  return given.map((c) => byLower.get(c.toLowerCase())!)
}

function printReport(r: Report, name: string, strict: boolean): number {
  const out = (s = '') => process.stdout.write(s + '\n')
  const errors = r.missing.filter((m) => m.severity === 'error').length + r.findings.filter((f) => f.severity === 'error').length
  const warnings = r.missing.filter((m) => m.severity === 'warning').length + r.findings.filter((f) => f.severity === 'warning').length

  out(`${name}: ${r.totalRows} rows, ${r.header.length} columns, checked against FOCUS ${r.version} (${r.model})`)
  if (r.checkedRows < r.totalRows) out(`  only the first ${r.checkedRows} rows were checked`)
  if (r.detected) {
    out(`\nDetected: ${r.detected.name}`)
    out(`  ${r.detected.note}`)
    if (r.detected.converter) out(`  Convert it: ai-bill-to-focus convert <files> -o focus.csv`)
  }
  if (r.missing.length) {
    out(`\nMissing columns`)
    for (const m of r.missing) out(`  ${m.severity === 'error' ? 'ERROR' : 'warn '} ${m.column}: ${m.text}`)
  }
  if (r.findings.length) {
    out(`\nRule failures`)
    for (const f of r.findings) {
      out(`  ${f.severity === 'error' ? 'ERROR' : 'warn '} ${f.id} ${f.column}: ${f.text} (${f.violations} row${f.violations === 1 ? '' : 's'})`)
      for (const s of f.samples) out(`        row ${s.row}: ${JSON.stringify(s.value)}`)
    }
  }
  if (r.suggestions.length) {
    out(`\nColumns that aren't FOCUS`)
    for (const s of r.suggestions) out(`  ${s.column} -> ${s.focus} (${s.reason})`)
  }
  out(`\n${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}; ${r.rulesPassed} rules passed, ${r.rulesNotApplicable} not applicable, ${r.rulesNotPortable} of ${r.rulesInFullSet} not checked here (need the full validator)`)
  return errors > 0 || (strict && warnings > 0) ? 1 : 0
}

function check(files: string[], opts: Opts): number {
  const version = (opts['focus-version'] as string | undefined ?? '1.4') as FocusVersion
  if (!VERSIONS.includes(version)) throw new UsageError(`FOCUS version must be one of ${VERSIONS.join(', ')}.`)
  if (opts['list-criteria']) {
    for (const [k, v] of Object.entries(criteriaFor(version))) process.stdout.write(`${k}${aiCriteria(version).includes(k) ? ' (ai)' : ''}\n  ${v}\n`)
    return 0
  }
  if (files.length !== 1) throw new UsageError('check takes exactly one file.')
  const report = checkFocus(read(files[0]), version, criteriaList(opts.criteria as string | undefined, version))
  if (opts.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    const errors = report.missing.some((m) => m.severity === 'error') || report.findings.some((f) => f.severity === 'error')
    const warnings = report.missing.some((m) => m.severity === 'warning') || report.findings.some((f) => f.severity === 'warning')
    return errors || (opts.strict && warnings) ? 1 : 0
  }
  const code = printReport(report, basename(files[0]), !!opts.strict)
  if (process.stdout.isTTY) tip()
  return code
}

function detect(files: string[]): number {
  if (!files.length) throw new UsageError('detect needs a file.')
  for (const file of files) {
    const kind = detectExport(read(file))
    const report = checkFocus(read(file), '1.4', aiCriteria('1.4'))
    const what = kind === 'openai-empty' ? 'OpenAI export with no usage (only time columns)'
      : kind ? `${LABEL[kind.provider]} ${kind.slot} export${UNVERIFIED[kind.provider] ? ` (converter ${UNVERIFIED[kind.provider]})` : ''}`
        : report.present.length >= 10 ? `FOCUS-style file (${report.present.length} FOCUS columns); run "check" on it`
          : 'not recognised'
    process.stdout.write(`${file}: ${what}\n`)
  }
  return 0
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' },
      'account-id': { type: 'string' },
      'account-name': { type: 'string' },
      prices: { type: 'string' },
      offline: { type: 'boolean' },
      check: { type: 'boolean' },
      'focus-version': { type: 'string', short: 'v' },
      criteria: { type: 'string', short: 'c' },
      'list-criteria': { type: 'boolean' },
      json: { type: 'boolean' },
      strict: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean' },
    },
  })
  if (values.version) { process.stdout.write(__VERSION__ + '\n'); return 0 }
  const [command, ...files] = positionals
  if (values.help || !command) { process.stdout.write(HELP); return command || values.help ? 0 : 2 }
  if (command === 'convert') return convert(files, values)
  if (command === 'check') return check(files, values)
  if (command === 'detect') return detect(files)
  if (command === 'report') return report(files, values)
  throw new UsageError(`Unknown command "${command}". Commands: convert, check, detect, report.`)
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code },
  (e) => {
    const usage = e instanceof UsageError || (e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')
    err(`error: ${(e as Error).message}`)
    if (usage && !(e instanceof FileError)) err('Run "ai-bill-to-focus --help" for usage.')
    process.exitCode = usage ? 2 : 1
  },
)
