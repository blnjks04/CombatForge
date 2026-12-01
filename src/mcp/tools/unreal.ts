/**
 * Unreal tools (Phase 5, worker C): export files for any engine, write the compiled UE data (`combatforge.ue.v1`),
 * install / update the CombatForge plugin in a UE project, and run a scenario headlessly through the plugin's
 * commandlet (never opens a window; killed after a timeout; the log tail comes back on failure).
 *
 * The AI loop these tools serve: change numbers → ue_write_data (the running editor hot-reloads it) →
 * ue_run_scenario → trace_compare.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { EXPORT_TARGETS, generateExport } from '../../features/exporters/exporters';
import { UE_PLUGIN_DIR } from '../../features/exporters/exportUE5Compiled';
import { UE_PLUGIN_FILES } from '../../features/exporters/uePluginBundle';
import { UE_DATA_FILENAME, compileUEData, computeExportId, generateUEDataFile } from '../../features/exporters/ueData';
import { compareEngineTrace, parseEngineTrace, validateScenario, scenarioFromRoute, type TraceScenario } from '../../lib/engineTrace';
import { ToolError, defineTool, type ToolContext, type ToolModule } from '../toolkit';

export const DEFAULT_UE_ROOT = 'C:/Program Files/Epic Games/UE_5.7';
const LOG_TAIL_LINES = 40;

// ------------------------------------------------------------------------------------------------ helpers

async function writeTextFile(abs: string, text: string): Promise<void> {
  try {
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, text, 'utf8');
  } catch (e) {
    throw new ToolError('io_error', `Cannot write ${abs}: ${(e as Error).message}.`);
  }
}

async function readIfExists(abs: string): Promise<string | null> {
  try {
    return await readFile(abs, 'utf8');
  } catch {
    return null;
  }
}

/** Keeps `rel` inside `root` (export filenames are relative and use '/'). */
function inside(root: string, rel: string): string {
  const abs = path.resolve(root, rel);
  const r = path.relative(root, abs);
  if (r.startsWith('..') || path.isAbsolute(r)) throw new ToolError('invalid_argument', `refusing to write outside ${root}: ${rel}`);
  return abs;
}

/** `.uproject` path from a project file or folder. */
async function resolveUProject(ctx: ToolContext, projectPath: string): Promise<{ uproject: string; dir: string; name: string }> {
  const abs = ctx.resolvePath(projectPath);
  let uproject = abs;
  try {
    if ((await stat(abs)).isDirectory()) {
      const found = (await readdir(abs)).filter((f) => f.toLowerCase().endsWith('.uproject'));
      if (found.length !== 1) throw new ToolError('invalid_argument', `${abs} holds ${found.length} .uproject files; pass the .uproject file itself.`);
      uproject = path.join(abs, found[0]);
    }
  } catch (e) {
    if (e instanceof ToolError) throw e;
    throw new ToolError('not_found', `UE project not found: ${abs}. Pass the .uproject file or its folder.`);
  }
  if (!uproject.toLowerCase().endsWith('.uproject') || !existsSync(uproject)) {
    throw new ToolError('not_found', `UE project not found: ${uproject}. Pass the .uproject file or its folder.`);
  }
  return { uproject, dir: path.dirname(uproject), name: path.basename(uproject, '.uproject') };
}

function editorCmdPath(engineRoot: string): string {
  const win = path.join(engineRoot, 'Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe');
  if (process.platform === 'win32' || existsSync(win)) return win;
  const mac = path.join(engineRoot, 'Engine', 'Binaries', 'Mac', 'UnrealEditor-Cmd');
  if (process.platform === 'darwin') return mac;
  return path.join(engineRoot, 'Engine', 'Binaries', 'Linux', 'UnrealEditor-Cmd');
}

interface ProcResult {
  code: number | null;
  timedOut: boolean;
  output: string;
  ms: number;
}

/** Runs a process without a window, kills it (tree) after `timeoutMs`. */
function runProcess(exe: string, args: string[], cwd: string, timeoutMs: number): Promise<ProcResult> {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    let output = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      reject(new ToolError('io_error', `Cannot start ${exe}: ${(e as Error).message}`));
      return;
    }
    const keep = (d: Buffer) => {
      output += d.toString('utf8');
      if (output.length > 4_000_000) output = output.slice(-2_000_000);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGKILL');
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new ToolError('io_error', `Cannot start ${exe}: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut, output, ms: Date.now() - t0 });
    });
  });
}

const tail = (text: string, n = LOG_TAIL_LINES) =>
  text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .slice(-n);

/** The commandlet's `CF_RESULT {...}` line. */
function parseCfResult(output: string): Record<string, unknown> | null {
  const lines = output.split(/\r?\n/).filter((l) => l.includes('CF_RESULT {'));
  const last = lines.at(-1);
  if (!last) return null;
  try {
    return JSON.parse(last.slice(last.indexOf('CF_RESULT {') + 'CF_RESULT '.length)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Sets `Key=Value` in `[Section]` of an ini text (adds the section / key when missing). */
export function setIniValue(text: string, section: string, key: string, value: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const header = `[${section}]`;
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) {
    const body = text.trim() === '' ? [] : [...lines.slice(0, lines.at(-1) === '' ? -1 : undefined), ''];
    return [...body, header, `${key}=${value}`, ''].join('\n');
  }
  let end = lines.findIndex((l, i) => i > start && /^\s*\[.*\]\s*$/.test(l));
  if (end < 0) end = lines.length;
  const at = lines.findIndex((l, i) => i > start && i < end && l.split('=')[0].trim() === key);
  if (at >= 0) lines[at] = `${key}=${value}`;
  else {
    let insert = end;
    while (insert - 1 > start && lines[insert - 1].trim() === '') insert--;
    lines.splice(insert, 0, `${key}=${value}`);
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------ tools

const exportFilesTool = defineTool({
  name: 'ue_export_files',
  title: 'Export engine files to a folder',
  description:
    'Writes the export of the session project for one engine into a folder, exactly the files of the web Export tab (generateExport). ' +
    'target "ue5": the pre-v3 DataTable / notify / GAS files, then CombatForgeData.cfue (compiled data for the CombatForge plugin), Scenarios/*.cfscenario.json (one per playable combo route) and Plugins/CombatForge/** (the plugin source). ' +
    '"unity" / "godot": their files. weaponIds restricts the export to those weapons. Existing files with the same name are overwritten; other files are left alone. ' +
    'Returns {dir, files: [{filename, bytes}], exportId (ue5 only: the data version every trace header must carry)}.',
  input: {
    target: z.enum(['ue5', 'unity', 'godot']).describe('Engine: ue5, unity or godot.'),
    dir: z.string().describe('Output folder (created). Relative paths resolve against the server cwd.'),
    weaponIds: z.array(z.string()).optional().describe('Only these weapons (default: all).'),
  },
  async handler(args, ctx) {
    const p = ctx.session.project;
    const opts = args.weaponIds ? { weaponIds: args.weaponIds } : undefined;
    if (args.weaponIds) {
      const missing = args.weaponIds.filter((id) => !p.weapons.some((w) => w.id === id));
      if (missing.length) throw new ToolError('not_found', `unknown weapon ids: ${missing.join(', ')}`);
    }
    const dir = ctx.resolvePath(args.dir);
    const files = generateExport(args.target, p, opts);
    const written: { filename: string; bytes: number }[] = [];
    for (const f of files) {
      await writeTextFile(inside(dir, f.filename), f.content);
      written.push({ filename: f.filename, bytes: Buffer.byteLength(f.content, 'utf8') });
    }
    return {
      dir,
      target: EXPORT_TARGETS.find((t) => t.id === args.target)!.label,
      files: written,
      exportId: args.target === 'ue5' ? computeExportId(p, opts) : null,
      revision: ctx.session.revision,
    };
  },
});

const writeDataTool = defineTool({
  name: 'ue_write_data',
  title: 'Write the compiled UE data file',
  description:
    'Writes CombatForgeData.cfue (format combatforge.ue.v1) for the session project: every number the Unreal plugin needs, already resolved by the studio (hitstop ticks, hit reactions, link windows per hit state, cue firing frames and delays, root motion, montage time per frame; distances in cm, time in 60 Hz ticks). ' +
    'When the path is the file the plugin watches (Project Settings > Plugins > CombatForge > Data File Path, see ue_install_plugin), a running editor / game reloads it between moves. ' +
    'Returns {path, exportId, moves, bytes, unchanged (the file already held this exportId)}.',
  input: {
    path: z.string().describe(`A .cfue file path, or a folder (writes ${UE_DATA_FILENAME} in it). Relative paths resolve against the server cwd.`),
    weaponIds: z.array(z.string()).optional().describe('Only these weapons (default: all). Changes the exportId.'),
  },
  async handler(args, ctx) {
    let abs = ctx.resolvePath(args.path);
    if (!abs.toLowerCase().endsWith('.cfue')) abs = path.join(abs, UE_DATA_FILENAME);
    const opts = args.weaponIds ? { weaponIds: args.weaponIds } : undefined;
    const text = generateUEDataFile(ctx.session.project, opts);
    const doc = compileUEData(ctx.session.project, opts);
    const previous = await readIfExists(abs);
    const unchanged = previous === text;
    if (!unchanged) await writeTextFile(abs, text);
    return { path: abs, exportId: doc.exportId, moves: doc.moves.length, bytes: Buffer.byteLength(text, 'utf8'), unchanged, revision: ctx.session.revision };
  },
});

const installPluginTool = defineTool({
  name: 'ue_install_plugin',
  title: 'Install / update the CombatForge plugin in a UE project',
  description:
    'Copies the CombatForge plugin source (runtime + editor module, GAS, UE 5.3+) into <project>/Plugins/CombatForge, adding / updating only files that differ and deleting plugin source files that no longer exist in this version (Binaries / Intermediate are left alone; Unreal rebuilds them). ' +
    'enable (default true): adds CombatForge and GameplayAbilities to the .uproject Plugins list when missing. ' +
    'writeData (default true): also writes the session project\'s compiled data to <project>/CombatForge/CombatForgeData.cfue and points Project Settings > Plugins > CombatForge > Data File Path at it (Config/DefaultGame.ini), so the editor hot-reloads every ue_write_data to that file. ' +
    'The project must be rebuilt afterwards (it needs a C++ toolchain; for a C++ project: Build.bat <Name>Editor Win64 Development -Project=<uproject>, or open it in the editor and accept the rebuild). ' +
    'Returns {pluginDir, added, updated, removed, unchanged, uprojectChanged, dataPath, exportId}.',
  input: {
    project: z.string().describe('The .uproject file or its folder.'),
    enable: z.boolean().optional().describe('Enable CombatForge + GameplayAbilities in the .uproject (default true).'),
    writeData: z.boolean().optional().describe('Write the compiled data and set the plugin\'s Data File Path (default true).'),
  },
  async handler(args, ctx) {
    const { uproject, dir } = await resolveUProject(ctx, args.project);
    const pluginDir = path.join(dir, 'Plugins', 'CombatForge');
    const added: string[] = [];
    const updated: string[] = [];
    let unchanged = 0;
    for (const f of UE_PLUGIN_FILES) {
      const abs = inside(pluginDir, f.path);
      const cur = await readIfExists(abs);
      if (cur !== null && cur.replace(/\r\n/g, '\n') === f.content) {
        unchanged++;
        continue;
      }
      await writeTextFile(abs, f.content);
      (cur === null ? added : updated).push(f.path);
    }
    // remove source files of an older plugin version (only Source/ and Content/Python/, only plugin file types)
    const removed: string[] = [];
    const keep = new Set(UE_PLUGIN_FILES.map((f) => f.path));
    const walk = async (rel: string): Promise<void> => {
      const abs = path.join(pluginDir, rel);
      if (!existsSync(abs)) return;
      for (const name of await readdir(abs)) {
        const r = rel ? `${rel}/${name}` : name;
        if ((await stat(path.join(pluginDir, r))).isDirectory()) await walk(r);
        else if (/\.(h|cpp|cs|py)$/.test(name) && !keep.has(r)) {
          await unlink(path.join(pluginDir, r));
          removed.push(r);
        }
      }
    };
    await walk('Source');
    await walk('Content/Python');

    let uprojectChanged = false;
    if (args.enable ?? true) {
      const text = await readFile(uproject, 'utf8');
      let json: { Plugins?: { Name: string; Enabled: boolean }[] };
      try {
        json = JSON.parse(text.replace(/^\uFEFF/, ''));
      } catch (e) {
        throw new ToolError('invalid_argument', `${uproject} is not valid JSON: ${(e as Error).message}`);
      }
      json.Plugins ??= [];
      for (const name of ['GameplayAbilities', 'CombatForge']) {
        const entry = json.Plugins.find((x) => x.Name === name);
        if (!entry) {
          json.Plugins.push({ Name: name, Enabled: true });
          uprojectChanged = true;
        } else if (!entry.Enabled) {
          entry.Enabled = true;
          uprojectChanged = true;
        }
      }
      if (uprojectChanged) await writeTextFile(uproject, `${JSON.stringify(json, null, '\t')}\n`);
    }

    let dataPath: string | null = null;
    let exportId: string | null = null;
    if (args.writeData ?? true) {
      dataPath = path.join(dir, 'CombatForge', UE_DATA_FILENAME);
      await writeTextFile(dataPath, generateUEDataFile(ctx.session.project));
      exportId = computeExportId(ctx.session.project);
      const ini = path.join(dir, 'Config', 'DefaultGame.ini');
      const cur = (await readIfExists(ini)) ?? '';
      const next = setIniValue(cur, '/Script/CombatForge.CombatForgeSettings', 'DataFilePath', `CombatForge/${UE_DATA_FILENAME}`);
      if (next !== cur) await writeTextFile(ini, next);
    }
    return { pluginDir, uproject, added, updated, removed, unchanged, uprojectChanged, dataPath, exportId, plugin: UE_PLUGIN_DIR };
  },
});

const runScenarioTool = defineTool({
  name: 'ue_run_scenario',
  title: 'Run a scenario in Unreal (headless)',
  description:
    'Runs a combatforge.scenario.v1 through the CombatForge plugin\'s commandlet (UnrealEditor-Cmd -run=CombatForgeScenario -unattended -nullrhi: no window, no GPU) and returns the trace it recorded (Saved/CombatForge/Traces/*.cftrace.jsonl unless outPath) compared with the studio (same check as trace_compare). ' +
    'The project needs the plugin installed AND built (ue_install_plugin, then a build). The data is the session project compiled now (written to a temp .cfue) unless dataPath is given. ' +
    'Scenario: scenarioPath, scenario (object), or routeId (a combo route, forced contacts, hit dummy). inWorld (default false) also replays it through the game path (transient world, GAS ability, world subsystem) and reports whether the events match. ' +
    'The process is killed after timeoutSec (default 300; the first run of a fresh project may compile shaders / DDC for a while). ' +
    'Returns {ok (the engine ran), trace (path), exportId (of the data it ran), seconds, result (the commandlet\'s CF_RESULT: ticks, executions, contacts, cues, events, exportId, inWorld; for contacts "geometry" also contactMode, hurtboxes ("default" or the enemy id) and unattached [{moveId, hitboxId, bone}]: bone/socket hitboxes the runner tested in root space, so their placement is not checked), comparison {ok (the engine matches the studio), rulesOk, contactsOk, checks, failedChecks, exportId, worst (worst failed checks), text}} or, on failure, {ok:false, error, exitCode, timedOut, logTail (last lines of the UE log)}; a geometry run whose link needed a hit that did not land fails with chainBroken:true, the error naming the link, and trace (the events up to the break). ok:true with comparison.ok false = the engine ran but disagrees: report it, do not tune data to hide it.',
  input: {
    project: z.string().describe('The .uproject (with the CombatForge plugin built) or its folder.'),
    engineRoot: z.string().optional().describe(`UE install folder (default: env CF_UE_ROOT, else ${DEFAULT_UE_ROOT}).`),
    scenarioPath: z.string().optional().describe('A .cfscenario.json file.'),
    scenario: z.record(z.string(), z.unknown()).optional().describe('The scenario object instead of a file.'),
    routeId: z.string().optional().describe('Build the scenario from this combo route (forced contacts, hit dummy).'),
    dataPath: z.string().optional().describe('A .cfue to run on instead of the session project compiled now.'),
    outPath: z.string().optional().describe('Where to write the trace (default: <project>/Saved/CombatForge/Traces/<name>_<time>.cftrace.jsonl).'),
    inWorld: z.boolean().optional().describe('Also replay through the game path (default false).'),
    verbose: z.boolean().optional().describe('Write a frame event per tick into the trace (default false).'),
    timeoutSec: z.number().min(10).max(3600).optional().describe('Kill Unreal after this many seconds (default 300).'),
  },
  async handler(args, ctx) {
    const { uproject, dir } = await resolveUProject(ctx, args.project);
    const engineRoot = ctx.resolvePath(args.engineRoot ?? process.env.CF_UE_ROOT ?? DEFAULT_UE_ROOT);
    const exe = editorCmdPath(engineRoot);
    if (!existsSync(exe)) throw new ToolError('not_found', `UnrealEditor-Cmd not found at ${exe}. Pass engineRoot (the UE install folder, e.g. ${DEFAULT_UE_ROOT}) or set CF_UE_ROOT.`);
    const binaries = path.join(dir, 'Plugins', 'CombatForge', 'Binaries');
    if (!existsSync(path.join(dir, 'Plugins', 'CombatForge', 'CombatForge.uplugin'))) {
      throw new ToolError('not_found', `${dir} has no Plugins/CombatForge. Run ue_install_plugin first, then build the project.`);
    }

    const p = ctx.session.project;
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'cf-ue-'));
    let dataPath: string;
    let exportId: string;
    if (args.dataPath) {
      dataPath = ctx.resolvePath(args.dataPath);
      const text = await readIfExists(dataPath);
      if (text === null) throw new ToolError('not_found', `data file not found: ${dataPath}`);
      try {
        exportId = String((JSON.parse(text) as { exportId?: string }).exportId ?? '');
      } catch {
        throw new ToolError('invalid_argument', `${dataPath} is not a combatforge.ue.v1 JSON file`);
      }
    } else {
      dataPath = path.join(tmp, UE_DATA_FILENAME);
      await writeTextFile(dataPath, generateUEDataFile(p));
      exportId = computeExportId(p);
    }

    let scenario: TraceScenario;
    let scenarioPath: string;
    if (args.scenarioPath) {
      scenarioPath = ctx.resolvePath(args.scenarioPath);
      const text = await readIfExists(scenarioPath);
      if (text === null) throw new ToolError('not_found', `scenario not found: ${scenarioPath}`);
      try {
        scenario = JSON.parse(text) as TraceScenario;
      } catch (e) {
        throw new ToolError('invalid_argument', `${scenarioPath} is not JSON: ${(e as Error).message}`);
      }
    } else {
      if (args.scenario) scenario = args.scenario as unknown as TraceScenario;
      else if (args.routeId) {
        try {
          scenario = scenarioFromRoute(p, { routeId: args.routeId, exportId });
        } catch (e) {
          throw new ToolError('invalid_argument', (e as Error).message);
        }
      } else throw new ToolError('invalid_argument', 'Pass scenarioPath, scenario or routeId.');
      scenarioPath = path.join(tmp, 'scenario.cfscenario.json');
      await writeTextFile(scenarioPath, `${JSON.stringify(scenario, null, 2)}\n`);
    }
    const check = validateScenario(scenario, p);
    if (!check.ok) {
      throw new ToolError('invalid_argument', `the scenario does not fit the session project: ${check.problems.filter((x) => x.severity === 'error').map((x) => x.message).join('; ')}`, check.problems);
    }

    const cmdArgs = [uproject, '-run=CombatForgeScenario', `-Data=${dataPath}`, `-Scenario=${scenarioPath}`];
    if (args.outPath) cmdArgs.push(`-Out=${ctx.resolvePath(args.outPath)}`);
    if (args.inWorld) cmdArgs.push('-InWorld');
    if (args.verbose) cmdArgs.push('-Verbose');
    cmdArgs.push('-unattended', '-nullrhi', '-nosplash', '-nopause', '-nosound', '-NoLogTimes', '-stdout', '-FullStdOutLogOutput');

    const timeoutMs = Math.round((args.timeoutSec ?? 300) * 1000);
    const r = await runProcess(exe, cmdArgs, dir, timeoutMs);
    const result = parseCfResult(r.output);
    const failed = r.timedOut || r.code !== 0 || !result || result.ok !== true;
    if (failed) {
      const pluginBuilt = existsSync(binaries);
      const chainBroken = !r.timedOut && result?.error === 'chain_broken';
      return {
        ok: false,
        ...(chainBroken ? { chainBroken: true, trace: typeof result.trace === 'string' ? path.resolve(result.trace) : null } : {}),
        error: r.timedOut
          ? `Unreal did not finish within ${args.timeoutSec ?? 300} s and was killed`
          : result && typeof result.message === 'string'
            ? result.message
            : !pluginBuilt
              ? 'Unreal failed; Plugins/CombatForge/Binaries does not exist: the plugin is probably not built yet'
              : `Unreal exited with code ${r.code}`,
        exitCode: r.code,
        timedOut: r.timedOut,
        seconds: Math.round(r.ms / 100) / 10,
        command: [exe, ...cmdArgs].join(' '),
        logTail: tail(r.output),
      };
    }
    const tracePath = path.resolve(String(result.trace));
    const traceText = await readIfExists(tracePath);
    let comparison: unknown = null;
    if (traceText !== null) {
      const parsed = parseEngineTrace(traceText);
      if (parsed.trace) {
        const report = compareEngineTrace(p, parsed.trace, { scenario: check.scenario, expectedExportId: computeExportId(p), lines: parsed.lines, parseProblems: parsed.problems });
        comparison = {
          ok: report.ok,
          rulesOk: report.summary.rulesOk,
          contactsOk: report.summary.contactsOk,
          checks: report.summary.checks,
          failedChecks: report.summary.failedChecks,
          exportId: report.summary.exportId,
          worst: report.summary.worst,
          text: report.text,
        };
      }
    }
    return {
      ok: true,
      trace: tracePath,
      dataPath: args.dataPath ? dataPath : null,
      exportId,
      seconds: Math.round(r.ms / 100) / 10,
      result,
      comparison,
      revision: ctx.session.revision,
    };
  },
});

export const tools: ToolModule = [exportFilesTool, writeDataTool, installPluginTool, runScenarioTool];
